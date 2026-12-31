'use strict';
const fs=require('node:fs'),path=require('node:path');
const modulePath=process.env.CREDIT_PRINT_PGLITE_MODULE;
jest.mock('../services/access/featureRegistry',()=>({resolveAccess:jest.fn(),isLevelOn:()=>true}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn()}));
const {sendNotification}=require('../services/notificationService');
const access=require('../services/access/featureRegistry');
const {enqueueMerchantNotice,drainMerchantNotices}=require('../services/creditPrint/merchantNotices');
const testDb=modulePath?test:test.skip;
const u=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
const owner=u(1),cashier=u(2),participant=u(3),sale=u(4),purchase=u(5),refund=u(6),card=u(7),edition=u(8);
async function fixture(){
 const {PGlite}=require(modulePath);const pg=new PGlite();
 const query=async(sql,params=[])=>{const r=await pg.query(sql,params);return {...r,rowCount:r.affectedRows??r.rows.length};};
 const db={query,connect:async()=>({query,release(){}})};
 await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,preferred_language text DEFAULT 'en',is_active boolean DEFAULT true,deleted_at timestamptz,is_banned boolean DEFAULT false,is_restricted boolean DEFAULT false,is_suspended boolean DEFAULT false);
 CREATE TABLE verify_identities(id uuid PRIMARY KEY);CREATE TABLE credit_stations(id uuid PRIMARY KEY);
 CREATE TABLE businesses(id bigint PRIMARY KEY,user_id uuid,is_active boolean DEFAULT true,deleted_at timestamptz);
 CREATE TABLE business_members(business_id bigint,member_id uuid,status text,access_valid_until timestamptz);
 CREATE TABLE user_restrictions(user_id uuid,is_active boolean,restriction_type text,expires_at timestamptz);
 CREATE TABLE credit_participants(id uuid PRIMARY KEY,partner_id bigint,business_id bigint,user_id uuid,participant_type text,status text);
 CREATE TABLE oxsteed_credit_cards(id uuid PRIMARY KEY,customer_id uuid,account_id bigint);
 CREATE TABLE oxsteed_credit_transactions(id uuid PRIMARY KEY,transaction_type text,status text,reference_type text,reference_id text,amount_cents bigint,currency_code text,debit_account_id bigint,credit_account_id bigint,partner_id bigint);
 `);
 for(const file of ['20261231184527_credit_print_edition.sql','20261231190500_credit_print_terminals.sql','20261231191500_credit_print_merchant_notices.sql']){const location=path.join(__dirname,'../migrations',file);if(file.includes('190500')&&!fs.existsSync(location))continue;await pg.exec(fs.readFileSync(location,'utf8'));}
 await query('INSERT INTO users(id) VALUES($1),($2)',[owner,cashier]);
 await query('INSERT INTO verify_identities VALUES($1)',[u(9)]);await query('INSERT INTO credit_stations VALUES($1)',[u(10)]);
 await query("INSERT INTO credit_participants VALUES($1,19,NULL,$2,'qr_merchant','active')",[participant,cashier]);
 await query('INSERT INTO oxsteed_credit_cards VALUES($1,$2,12)',[card,owner]);
 await query("INSERT INTO credit_print_editions(id,card_id,identity_id,station_id,version,state,profile_cipher,station_print,expires_at) VALUES($1,$2,$3,$4,1,'review','fixture',true,NOW()+interval '1 hour')",[edition,card,u(9),u(10)]);
 await query("INSERT INTO oxsteed_credit_transactions VALUES($1,'purchase','posted','credit_print_sale',$2,1000,'HTG',12,13,19)",[purchase,sale]);
 await query("INSERT INTO credit_print_sales(id,edition_id,participant_id,cashier_id,terminal_id,merchant_name,amount_minor,currency_code,state,matched_at,paid_at,approval_method,purchase_id) VALUES($1,$2,$3,$4,'fixture','Terminal',1000,'HTG','paid',NOW(),NOW(),'holder',$5)",[sale,edition,participant,cashier,purchase]);
 access.resolveAccess.mockResolvedValue({allowed:true});sendNotification.mockReset().mockResolvedValue({success:true});
 const prior=process.env.OXSTEED_PRINT_TERMINALS,priorPrint=process.env.OXSTEED_PRINT_CREDIT_ENABLED,priorQr=process.env.QR_CREDIT_ENABLED;process.env.OXSTEED_PRINT_CREDIT_ENABLED='true';process.env.QR_CREDIT_ENABLED='true';process.env.OXSTEED_PRINT_TERMINALS=JSON.stringify([{id:'fixture',name:'Terminal',participantId:participant,cashierId:cashier}]);
 return {db,close:async()=>{if(prior===undefined)delete process.env.OXSTEED_PRINT_TERMINALS;else process.env.OXSTEED_PRINT_TERMINALS=prior;for(const [key,val] of [['OXSTEED_PRINT_CREDIT_ENABLED',priorPrint],['QR_CREDIT_ENABLED',priorQr]])if(val===undefined)delete process.env[key];else process.env[key]=val;await pg.close();}};
}
testDb('committed paid/returned merchant notice is idempotent, scoped and in-app only',async()=>{
 const {db,close}=await fixture();try{
 await enqueueMerchantNotice(db,sale,'paid');await enqueueMerchantNotice(db,sale,'paid');
 expect((await db.query('SELECT count(*)::int AS n FROM credit_print_merchant_notices')).rows[0].n).toBe(1);
 expect(await drainMerchantNotices({db})).toMatchObject({completed:1});
 expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({userId:cashier,type:'oxsteed_credit_transaction',data:{eventType:'printed_merchant_paid'},pushChannel:false,emailChannel:false}));
 expect(JSON.stringify(sendNotification.mock.calls)).not.toContain(owner);
 expect((await drainMerchantNotices({db})).claimed).toBe(0);
 await db.query("INSERT INTO oxsteed_credit_transactions VALUES($1,'refund','posted','oxsteed_credit_purchase',$2,1000,'HTG',13,12,19)",[refund,purchase]);
 await db.query("UPDATE credit_print_sales SET state='refunded',refund_id=$2,refunded_at=NOW() WHERE id=$1",[sale,refund]);
 await enqueueMerchantNotice(db,sale,'refunded');
 expect(await drainMerchantNotices({db})).toMatchObject({completed:1});
 expect(sendNotification.mock.calls[1][0].data).toEqual({eventType:'printed_merchant_refunded'});
 expect(sendNotification.mock.calls[0][0].idempotencyKey).not.toBe(sendNotification.mock.calls[1][0].idempotencyKey);
 }finally{await close();}
});
testDb('failed notice retries with same key; revoked cashier never receives historical notification',async()=>{
 const {db,close}=await fixture();try{
 await enqueueMerchantNotice(db,sale,'paid');
 sendNotification.mockResolvedValueOnce({success:false});
 expect(await drainMerchantNotices({db})).toMatchObject({retry:1,completed:0});
 expect((await db.query('SELECT state FROM credit_print_merchant_notices')).rows[0].state).toBe('pending');
 await db.query('UPDATE credit_print_merchant_notices SET next_attempt_at=NOW()');
 expect(await drainMerchantNotices({db})).toMatchObject({completed:1});
 expect(sendNotification.mock.calls[0][0].idempotencyKey).toBe(sendNotification.mock.calls[1][0].idempotencyKey);
 // A separate event loses authority after it is durably queued.
 await db.query("INSERT INTO oxsteed_credit_transactions VALUES($1,'refund','posted','oxsteed_credit_purchase',$2,1000,'HTG',13,12,19)",[refund,purchase]);
 await db.query("UPDATE credit_print_sales SET state='refunded',refund_id=$2,refunded_at=NOW() WHERE id=$1",[sale,refund]);
 await enqueueMerchantNotice(db,sale,'refunded');
 process.env.OXSTEED_PRINT_TERMINALS='[]';
 expect(await drainMerchantNotices({db})).toMatchObject({cancelled:1});
 expect(sendNotification).toHaveBeenCalledTimes(2);
 }finally{await close();}
});
testDb('noncanonical source cannot enqueue a merchant event',async()=>{
 const {db,close}=await fixture();try{
 await db.query("UPDATE oxsteed_credit_transactions SET amount_cents=1 WHERE id=$1",[purchase]);
 await expect(enqueueMerchantNotice(db,sale,'paid')).rejects.toMatchObject({code:'credit_print_notice'});
 expect((await db.query('SELECT count(*)::int AS n FROM credit_print_merchant_notices')).rows[0].n).toBe(0);
 }finally{await close();}
});

testDb('managed DB-only terminal receives a notice and durable revocation stops the next one',async()=>{
 const {db,close}=await fixture();try{
 process.env.OXSTEED_PRINT_TERMINALS='[]';
 await db.query("INSERT INTO credit_print_terminals(id,cashier_id,participant_id,merchant_name,created_by) VALUES('fixture',$1,$2,'Terminal',$1)",[cashier,participant]);
 await enqueueMerchantNotice(db,sale,'paid');
 expect(await drainMerchantNotices({db})).toMatchObject({completed:1});
 await db.query("INSERT INTO oxsteed_credit_transactions VALUES($1,'refund','posted','oxsteed_credit_purchase',$2,1000,'HTG',13,12,19)",[refund,purchase]);
 await db.query("UPDATE credit_print_sales SET state='refunded',refund_id=$2,refunded_at=NOW() WHERE id=$1",[sale,refund]);
 await enqueueMerchantNotice(db,sale,'refunded');
 await db.query("UPDATE credit_print_terminals SET state='revoked',revoked_at=NOW() WHERE id='fixture'");
 expect(await drainMerchantNotices({db})).toMatchObject({cancelled:1});
 expect(sendNotification).toHaveBeenCalledTimes(1);
 }finally{await close();}
});

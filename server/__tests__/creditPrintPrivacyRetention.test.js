'use strict';
const fs=require('node:fs'),path=require('node:path');
const modulePath=process.env.CREDIT_PRINT_PGLITE_MODULE;
const testDb=modulePath?test:test.skip;
const {sweepExpiredPrintEditions,retireExpiredForCard}=require('../services/creditPrint/retention');
const {enrichReceipt,closeoutAdjustments}=require('../services/creditPrint/receipts');
const uid=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
const seedSchema=`CREATE TABLE users(id uuid PRIMARY KEY);
 CREATE TABLE verify_identities(id uuid PRIMARY KEY);
 CREATE TABLE credit_stations(id uuid PRIMARY KEY);
 CREATE TABLE credit_participants(id uuid PRIMARY KEY,partner_id bigint);
 CREATE TABLE oxsteed_credit_cards(id uuid PRIMARY KEY,customer_id uuid,account_id bigint,status text,expires_at timestamptz);
 CREATE TABLE oxsteed_credit_accounts(id bigint PRIMARY KEY,account_type text,customer_id uuid,partner_id bigint,currency_code text);
 CREATE TABLE oxsteed_credit_transactions(id uuid PRIMARY KEY,transaction_type text,status text,reference_type text,reference_id text,amount_cents bigint,currency_code text,debit_account_id bigint,credit_account_id bigint,partner_id bigint,created_at timestamptz DEFAULT now());
 CREATE TABLE oxsteed_credit_disputes(id uuid PRIMARY KEY,transaction_id uuid,customer_id uuid,status text,updated_at timestamptz DEFAULT now());`;
async function fixture(){
 const {PGlite}=require(modulePath);const pg=new PGlite();
 await pg.exec(seedSchema);
 await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261231184527_credit_print_edition.sql'),'utf8'));
 const query=async(sql,p=[])=>{const r=await pg.query(sql,p);return {...r,rowCount:r.affectedRows??r.rows.length};};
 const db={query,connect:async()=>({query,release(){}})};
 for(const n of [1,2,3,4])await query('INSERT INTO users VALUES($1)',[uid(n)]);
 await query('INSERT INTO verify_identities VALUES($1)',[uid(11)]);
 await query('INSERT INTO credit_stations VALUES($1)',[uid(12)]);
 await query('INSERT INTO credit_participants VALUES($1,9)',[uid(13)]);
 return {pg,db};
}
async function card(db,n,status,expiry=null){
 await db.query('INSERT INTO oxsteed_credit_cards VALUES($1,$2,12,$3,$4)',[uid(n),uid(1),status,expiry]);
}
async function edition(db,n,cardN,state,expires){
 await db.query(`INSERT INTO credit_print_editions(id,card_id,identity_id,station_id,version,state,profile_cipher,pin_hash,pin_failures,station_print,reviewed_by,reviewed_at,printed_at,activated_at,expires_at)
  VALUES($1,$2,$3,$4,1,$5,'v2.fixture','hash',3,true,$6,NOW(),NOW(),NOW(),$7)`,[uid(n),uid(cardN),uid(11),uid(12),state,uid(2),expires]);
}
testDb('bounded expiry cleanup retires expired/terminal copies, leaves frozen unexpired, and preserves history',async()=>{
 const {pg,db}=await fixture();try{
 const past=new Date(Date.now()-3600000),future=new Date(Date.now()+3600000);
 await card(db,20,'active');await edition(db,21,20,'review',past);
 await card(db,30,'revoked');await edition(db,31,30,'active',future);
 await card(db,40,'frozen');await edition(db,41,40,'active',future);
 await card(db,50,'active');await edition(db,51,50,'active',future);
 const first=await sweepExpiredPrintEditions({db,limit:1});expect(first.retired).toBe(1);
 const next=await sweepExpiredPrintEditions({db,limit:100});expect(next.retired).toBe(1);
 const {rows}=await db.query('SELECT id,state,profile_cipher,pin_hash,pin_failures FROM credit_print_editions ORDER BY id');
 expect(rows.slice(0,2)).toEqual([21,31].map(n=>({id:uid(n),state:'retired',profile_cipher:null,pin_hash:null,pin_failures:0})));
 expect(rows.slice(2).map(r=>r.state)).toEqual(['active','active']);
 expect((await db.query("SELECT count(*)::int AS n FROM credit_print_events WHERE event='retention_retired'")).rows[0].n).toBe(2);
 expect((await sweepExpiredPrintEditions({db})).retired).toBe(0);
 // Replacement is possible without deleting audit or edition history.
 await db.query("INSERT INTO credit_print_editions(id,card_id,identity_id,station_id,version,state,profile_cipher,station_print,expires_at) VALUES($1,$2,$3,$4,2,'review','v2.fixture',true,$5)",[uid(22),uid(20),uid(11),uid(12),future]);
 expect((await db.query('SELECT count(*)::int AS n FROM credit_print_editions WHERE card_id=$1',[uid(20)])).rows[0].n).toBe(2);
 }finally{await pg.close();}
});
testDb('canonical receipt and closeout reconcile external refunds and platform dispute awards without counting them as merchant returns',async()=>{
 const {pg,db}=await fixture();try{
 const future=new Date(Date.now()+3600000);
 await card(db,20,'active');await edition(db,21,20,'active',future);
 await db.query("INSERT INTO oxsteed_credit_accounts VALUES(12,'customer_wallet',$1,NULL,'HTG'),(13,'partner_payable',NULL,9,'HTG'),(14,'platform_treasury',NULL,NULL,'HTG'),(15,'partner_payable',NULL,10,'HTG')",[uid(1)]);
 await db.query(`INSERT INTO credit_print_sales(id,edition_id,participant_id,cashier_id,terminal_id,merchant_name,amount_minor,currency_code,state,matched_at,paid_at,refunded_at,approval_method,purchase_id,refund_id)
 VALUES($1,$2,$3,$4,'counter','Fixture',1500,'HTG','paid',NOW(),NOW(),NULL,'holder',$5,NULL)`,[uid(22),uid(21),uid(13),uid(3),uid(23)]);
 async function movement(n,kind,refType,refId,amount,debit,credit,partner=9){
  await db.query("INSERT INTO oxsteed_credit_transactions VALUES($1,$2,'posted',$3,$4,$5,'HTG',$6,$7,$8,NOW())",[uid(n),kind,refType,uid(refId),amount,debit,credit,partner]);
 }
 await movement(23,'purchase','credit_print_sale',22,1500,12,13);
 await movement(24,'refund','oxsteed_credit_purchase',23,500,13,12);
 await movement(25,'refund','oxsteed_credit_purchase',23,250,13,12);
 await movement(26,'refund','oxsteed_credit_purchase',23,900,15,12,10); // wrong partner/accounts not counted
 await db.query("INSERT INTO oxsteed_credit_disputes VALUES($1,$2,$3,'in_review',NOW())",[uid(27),uid(23),uid(1)]);
 await movement(28,'adjustment','oxsteed_credit_dispute',27,100,14,12,null);
 const sale=(await db.query('SELECT * FROM credit_print_sales WHERE id=$1',[uid(22)])).rows[0];
 const r=await enrichReceipt(db,sale,{id:sale.id,state:'paid'});
 expect(r).toMatchObject({state:'partially_refunded',totalRefundMinor:750,externalRefundMinor:750,disputeCreditMinor:100,disputeStatus:'in_review',adjustmentCount:3,merchantNetMinor:750,reconciliationRequired:false});
 const report=await closeoutAdjustments(db,{terminalId:'counter',cashierId:uid(3),participantId:uid(13),from:new Date(Date.now()-3600000),to:new Date(Date.now()+3600000)});
 const row=report.totals[0];
 expect([row.gross,row.refunds,row.externalRefunds,row.disputeCredits,row.net].map(Number)).toEqual([1500,750,750,100,750]);
 expect(report.reconciliationRequiredCount).toBe(0);
 await movement(29,'refund','oxsteed_credit_purchase',23,750,13,12);
 await db.query("UPDATE credit_print_sales SET state='refunded',refund_id=$2,refunded_at=NOW() WHERE id=$1",[uid(22),uid(29)]);
 const full=(await db.query('SELECT * FROM credit_print_sales WHERE id=$1',[uid(22)])).rows[0];
 expect(await enrichReceipt(db,full,{state:'refunded'})).toMatchObject({state:'refunded',totalRefundMinor:1500,externalRefundMinor:750,merchantNetMinor:0,reconciliationRequired:false});
 const range={terminalId:'counter',cashierId:uid(3),participantId:uid(13),from:new Date(Date.now()-3600000),to:new Date(Date.now()+3600000)};
 await db.query("UPDATE credit_print_sales SET refund_id=$2 WHERE id=$1",[uid(22),uid(26)]); // wrong-account refund link
 expect((await closeoutAdjustments(db,range)).reconciliationRequiredCount).toBe(1);
 await db.query("UPDATE credit_print_sales SET refund_id=$2 WHERE id=$1",[uid(22),uid(29)]);
 await movement(32,'refund','oxsteed_credit_purchase',23,1,13,12); // impossible normal journal, corrupt fixture
 expect((await closeoutAdjustments(db,range)).reconciliationRequiredCount).toBe(1);


 expect((await closeoutAdjustments(db,{terminalId:'other',cashierId:uid(3),participantId:uid(13),from:new Date(Date.now()-3600000),to:new Date(Date.now()+3600000)})).totals).toEqual([]);
 await db.query("UPDATE oxsteed_credit_transactions SET status='voided' WHERE id=$1",[uid(23)]);
 expect(await enrichReceipt(db,sale,{state:'paid'})).toMatchObject({state:'reconciliation_required',reconciliationRequired:true});
 expect((await closeoutAdjustments(db,{terminalId:'counter',cashierId:uid(3),participantId:uid(13),from:new Date(Date.now()-3600000),to:new Date(Date.now()+3600000)})).reconciliationRequiredCount).toBe(1);
 }finally{await pg.close();}
});

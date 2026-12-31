'use strict';
jest.unmock('pg');jest.unmock('../utils/transaction');
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
const crypto=require('crypto'),{Pool}=require('pg'),db=require('../db');
const svc=require('../services/creditPrint/terminalRegistry');
const url=process.env.CREDIT_PRINT_TERMINAL_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(process.env.NODE_ENV!=='test'||u.search||u.hash||!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/credit_print_terminal_test')throw Error('Disposable local credit_print_terminal_test required');}
else if(process.env.CREDIT_PRINT_REQUIRE_DB_TESTS==='true')throw Error('Printed Credit terminal isolated database URL is required');
(url?describe:describe.skip)('Native printed terminal registry fencing',()=>{
 let pool,admin,cashier,other,participant,previous;
 const request=(action,id,revision,extras={},actor=admin)=>svc.manage({actor,input:{action,id,revision,...extras}});
 const digest=t=>crypto.createHash('sha256').update(t).digest('hex');
 beforeAll(async()=>{
   pool=new Pool({connectionString:url,max:8});
   expect((await pool.query('SELECT current_database() AS name')).rows[0].name).toBe('credit_print_terminal_test');
   db.query.mockImplementation((...args)=>pool.query(...args));db.connect.mockImplementation(()=>pool.connect());
   previous=process.env.OXSTEED_PRINT_TERMINALS;process.env.OXSTEED_PRINT_TERMINALS='[]';
   admin=crypto.randomUUID();cashier=crypto.randomUUID();other=crypto.randomUUID();
   for(const [id,role] of [[admin,'super_admin'],[cashier,'customer'],[other,'customer']])await pool.query(
    "INSERT INTO users(id,email,password_hash,first_name,last_name,role,country,preferred_language,totp_enabled) VALUES($1,$2,'synthetic-unusable','Test','Terminal',$3,'HT','en',$4)",[id,id+'@example.test',role,role==='super_admin']);
   const {rows:[partner]}=await pool.query("INSERT INTO oxsteed_credit_partners(status,settlement_currency_code,created_by) VALUES('active','HTG',$1) RETURNING id",[admin]);
   await pool.query("INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,allowed_order_types,allowed_categories,created_by,approved_by) VALUES($1,1,'active',NOW()-INTERVAL '1 day','{qr}','{}',$2,$2)",[partner.id,admin]);
   ({rows:[{id:participant}]}=await pool.query("INSERT INTO credit_participants(partner_id,participant_type,user_id,status,didit_verified,didit_verified_at,allowed_surfaces) VALUES($1,'qr_merchant',$2,'active',TRUE,NOW(),'{qr}') RETURNING id",[partner.id,cashier]));
 },30000);
 afterAll(async()=>{if(previous===undefined)delete process.env.OXSTEED_PRINT_TERMINALS;else process.env.OXSTEED_PRINT_TERMINALS=previous;if(pool)await pool.end();});
 test('registry authorization, paired digest uniqueness, transaction fencing and permanent revoke',async()=>{
   const id='native-'+crypto.randomUUID().slice(0,12);
   const initial={cashierId:cashier,participantId:participant,name:'Native synthetic merchant',refund:false};
   await expect(request('register',id,0,initial,other)).rejects.toMatchObject({code:'credit_print_terminal_admin'});
   await expect(request('register',id,0,{...initial,cashierId:other})).rejects.toMatchObject({code:'credit_print_terminal_binding'});
   const registered=await request('register',id,0,initial);expect(registered.terminal).toMatchObject({state:'active',revision:1,paired:false});
   const token=crypto.randomBytes(32).toString('base64url'),hash=digest(token);
   const paired=await request('pair',id,1,{padHash:hash});
   expect(paired.terminal.paired).toBe(true);expect(JSON.stringify(paired)).not.toContain(hash);
   const client=await pool.connect();let revoking;
   try{
     await client.query('BEGIN');
     expect((await svc.padFor(client,token)).id).toBe(id);
     // A live terminal operation holds the registry read fence until commit.
     // Revocation must wait, not let a new operation pass after it commits.
     revoking=request('revoke',id,2);
     let waiting=false;
     for(let i=0;i<100;i++){
       const {rows:[r]}=await pool.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())) AS waiting");
       if(r.waiting){waiting=true;break;}await new Promise(r=>setTimeout(r,10));
     }
     expect(waiting).toBe(true);
     await client.query('COMMIT');
   }finally{await client.query('ROLLBACK').catch(()=>{});client.release();}
   expect((await revoking).terminal).toMatchObject({state:'revoked',revision:3,paired:false});
   await expect(svc.padFor(pool,token,{withLock:false})).rejects.toMatchObject({code:'credit_print_terminal'});
   process.env.OXSTEED_PRINT_TERMINALS=JSON.stringify([{...initial,id,padHash:hash}]);
   await expect(svc.padFor(pool,token,{withLock:false})).rejects.toMatchObject({code:'credit_print_terminal'});
   const recorded=(await pool.query('SELECT state,pad_hash FROM credit_print_terminals WHERE id=$1',[id])).rows[0];expect(recorded).toEqual({state:'revoked',pad_hash:null});
   const audit=(await pool.query("SELECT action_type,before_state,after_state,metadata FROM oxsteed_credit_audit_events WHERE resource_type='credit_print_terminal' AND resource_id=$1",[id])).rows;
   expect(audit.map(r=>r.action_type)).toEqual(expect.arrayContaining(['credit.print_terminal.register','credit.print_terminal.pair','credit.print_terminal.revoke']));
   expect(JSON.stringify(audit)).not.toContain(hash);expect(JSON.stringify(audit)).not.toContain(token);
 },30000);
});

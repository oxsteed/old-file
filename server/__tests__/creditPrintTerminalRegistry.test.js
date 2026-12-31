'use strict';
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.unmock('../utils/transaction');
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const pool=require('../db');
const svc=require('../services/creditPrint/terminalRegistry');
const mod=process.env.CREDIT_PRINT_PGLITE_MODULE;
const uid=n=>'99999999-9999-4999-8999-'+String(n).padStart(12,'0');
const auth=uid(1),cashier=uid(2),other=uid(3),part=uid(4),scoped=uid(5);
const digest=t=>crypto.createHash('sha256').update(t).digest('hex');
const token=()=>crypto.randomBytes(32).toString('base64url');
const command=(action,id,revision,extra={},actor=auth)=>svc.manage({actor,input:{action,id,revision,...extra}});
test('invalid configuration, bad digests and DB failures fail closed',async()=>{
 const previous=process.env.OXSTEED_PRINT_TERMINALS;
 try{
  process.env.OXSTEED_PRINT_TERMINALS='not-json';expect(()=>svc.parseEnv()).toThrow();
  process.env.OXSTEED_PRINT_TERMINALS='[]';await expect(svc.terminals({query:async()=>{throw Error('unavailable')}})).rejects.toThrow('unavailable');
  expect(()=>svc.caps({HTG:{ticket:10,day:9}})).toThrow();
 }finally{if(previous==null)delete process.env.OXSTEED_PRINT_TERMINALS;else process.env.OXSTEED_PRINT_TERMINALS=previous;}
});
(mod?test:test.skip)('real SQL terminal registry enforces binding, digest rotation, legacy tombstones, and safe audit projection',async()=>{
 const {PGlite}=require(mod);const db=new PGlite();
 const previous=process.env.OXSTEED_PRINT_TERMINALS;
 const old=token(),next=token(),third=token();
 try{
  await db.exec(`
   CREATE TABLE users(id uuid PRIMARY KEY,role text DEFAULT 'customer',is_active bool DEFAULT true,
    totp_enabled bool DEFAULT false,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,
    is_banned bool,is_restricted bool,is_suspended bool);
   CREATE TABLE businesses(id int PRIMARY KEY,user_id uuid,is_active bool DEFAULT true,deleted_at timestamptz);
   CREATE TABLE business_members(id int PRIMARY KEY,business_id int,member_id uuid,status text,access_valid_until timestamptz);
   CREATE TABLE user_restrictions(user_id uuid,is_active bool,restriction_type text,expires_at timestamptz);
   CREATE TABLE admin_permission_grants(id int PRIMARY KEY,grantee_id uuid,permissions jsonb,region_id int,revoked_at timestamptz,expires_at timestamptz);
   CREATE TABLE oxsteed_credit_partners(id bigint PRIMARY KEY,status text,settlement_currency_code text);
   CREATE TABLE oxsteed_credit_partner_agreements(id bigint PRIMARY KEY,partner_id bigint,status text,version int,starts_at timestamptz,ends_at timestamptz,max_transaction_cents bigint,daily_customer_limit_cents bigint,lifetime_customer_limit_cents bigint,allowed_order_types text[]);
   CREATE TABLE credit_participants(id uuid PRIMARY KEY,participant_type text,partner_id bigint,business_id int,user_id uuid,status text,didit_verified bool,didit_verified_at timestamptz,allowed_surfaces text[],created_at timestamptz DEFAULT NOW());
   CREATE TABLE credit_print_sales(terminal_id text,hold_id text,state text,expires_at timestamptz);
   CREATE TABLE oxsteed_credit_audit_events(action_type text,actor_user_id uuid,customer_id uuid,partner_id bigint,resource_type text,resource_id text,reason text,correlation_id text,request_ip inet,before_state jsonb,after_state jsonb,metadata jsonb);
   INSERT INTO users(id,role,totp_enabled) VALUES ('${auth}','super_admin',TRUE),('${cashier}','customer',FALSE),('${other}','customer',FALSE),('${scoped}','admin',TRUE);
   INSERT INTO admin_permission_grants VALUES(1,'${scoped}','["manage_financials"]',10,NULL,NOW()+INTERVAL '1 day');
   INSERT INTO oxsteed_credit_partners VALUES(1,'active','HTG');
   INSERT INTO oxsteed_credit_partner_agreements VALUES(1,1,'active',1,NOW()-INTERVAL '1 day',NULL,50000,50000,100000,ARRAY['qr']);
   INSERT INTO credit_participants(id,participant_type,partner_id,user_id,status,didit_verified,didit_verified_at,allowed_surfaces) VALUES('${part}','qr_merchant',1,'${cashier}','active',TRUE,NOW(),ARRAY['qr']);
  `);
  await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261231190500_credit_print_terminals.sql'),'utf8'));
  pool.query.mockImplementation((...args)=>db.query(...args));
  pool.connect.mockImplementation(async()=>({query:(...args)=>db.query(...args),release:()=>{}}));
  process.env.OXSTEED_PRINT_TERMINALS=JSON.stringify([{id:'legacy',cashierId:cashier,participantId:part,name:'Legacy',padHash:digest(old)}]);
  expect((await svc.padFor(db,old)).id).toBe('legacy');
  await expect(command('adopt','legacy',0,{},scoped)).rejects.toMatchObject({code:'credit_print_terminal_admin'});
  await expect(command('register','bad',0,{cashierId:other,participantId:part,name:'Bad',refund:false})).rejects.toMatchObject({code:'credit_print_terminal_binding'});
  const adopted=await command('adopt','legacy',0);expect(adopted.terminal).toMatchObject({source:'database',paired:true,revision:1});
  expect(adopted.terminal.padHash).toBeUndefined();
  await expect(command('pair','legacy',0,{padHash:digest(next)})).rejects.toMatchObject({code:'credit_print_terminal_conflict'});
  await command('pair','legacy',1,{padHash:digest(next)});
  await expect(svc.padFor(db,old)).rejects.toMatchObject({code:'credit_print_terminal'});
  expect((await svc.padFor(db,next)).id).toBe('legacy');
  await expect(command('pair','legacy',2,{padHash:digest(old)})).rejects.toMatchObject({code:'credit_print_terminal_hash_used'});
  await command('unpair','legacy',2);
  await expect(svc.padFor(db,next)).rejects.toMatchObject({code:'credit_print_terminal'});
  await command('pair','legacy',3,{padHash:digest(third)});
  await command('revoke','legacy',4);
  await expect(svc.padFor(db,third)).rejects.toMatchObject({code:'credit_print_terminal'});
  await expect(svc.terminalFor(db,'legacy',cashier)).rejects.toMatchObject({code:'credit_print_terminal'});
  await expect(command('register','legacy',0,{cashierId:cashier,participantId:part,name:'Legacy',refund:false})).rejects.toMatchObject({code:'credit_print_terminal_conflict'});
  const registered=await command('register','new',0,{cashierId:cashier,participantId:part,name:'New',refund:false,reserve:{HTG:{ticket:100,day:200}}});
  expect(registered.terminal).toMatchObject({source:'database',paired:false,state:'active',revision:1});
  await db.query("INSERT INTO credit_print_sales VALUES('legacy','hold','confirm',NOW()+INTERVAL '1 hour')");
  const listed=await svc.list({actor:auth});expect(listed.terminals.find(t=>t.id==='legacy')).toMatchObject({state:'revoked',paired:false,pendingReservations:1});
  const audits=(await db.query('SELECT * FROM oxsteed_credit_audit_events')).rows;expect(audits.length).toBeGreaterThan(5);
  const serialized=JSON.stringify([audits,listed,registered,adopted]);for(const secret of [old,next,third,digest(old),digest(next),digest(third)])expect(serialized).not.toContain(secret);
  expect((await db.query('SELECT COUNT(*)::int AS n FROM credit_print_terminal_pad_digests')).rows[0].n).toBe(3);
  // A new environment terminal cannot resurrect a digest retired by a DB record.
  process.env.OXSTEED_PRINT_TERMINALS=JSON.stringify([{id:'other',cashierId:cashier,participantId:part,name:'Other',padHash:digest(old)}]);
  await expect(svc.padFor(db,old)).rejects.toMatchObject({code:'credit_print_configuration'});
 }finally{if(previous==null)delete process.env.OXSTEED_PRINT_TERMINALS;else process.env.OXSTEED_PRINT_TERMINALS=previous;await db.close();}
},60000);

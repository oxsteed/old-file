'use strict';
const fs=require('node:fs'),path=require('node:path');
const {mockQuery,resetMocks}=require('./setup'),mockConnect=require('pg').Pool.mockConnect;
jest.unmock('../utils/transaction');
const agreement=require('../services/lender/agreement');
const current=agreement.currentAgreement(),owner='00000000-0000-4000-8000-000000000111';
const read=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
const socket=process.env.LENDER_SIGNATURE_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-lender-signature-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw Error('Private synthetic fixture socket required');
test('canonical profile SQL pins native varchar and bpchar parameter inference; no eligibility logic change',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../services/lender/agreement.js'),'utf8');
 const sql=source.match(/`UPDATE lender_profiles[\s\S]*?RETURNING \*`/)[0];
 expect(sql).toContain('agreement_version = $2::varchar');
 expect(sql).toContain('agreement_document_hash = $3::bpchar');
 expect(sql).toContain("status = CASE WHEN bank_account_linked_at IS NOT NULL THEN 'active' ELSE status END");
});
(native?test:test.skip)('native original inference 42P08 and actual typed canonical first/replay/stale authorization contract',async()=>{
 resetMocks();const {Pool}=jest.requireActual('pg'),pool=new Pool({host:socket,port:55516,user:'fixture',database:'lender_signature_fixture',max:4,statement_timeout:5000});
 const q=(s,p)=>pool.query(s,p);
 try{
  await q('DROP TABLE IF EXISTS lender_signature_ip_private,lender_agreement_signatures,lender_audit_events,lender_profiles,users,lender_invitations CASCADE; CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE lender_invitations(id uuid PRIMARY KEY)');
  await q(read('20261202150000_lender_sector.sql').match(/CREATE TABLE IF NOT EXISTS lender_profiles \([\s\S]*?\n\);/)[0]);await q(read('20261202150000_lender_sector.sql').match(/CREATE TABLE IF NOT EXISTS lender_audit_events \([\s\S]*?\n\);/)[0]);
  const base=read('20261207160000_lender_lending_safety.sql');await q(base.match(/ALTER TABLE lender_profiles[\s\S]*?;/)[0]);await q(base.match(/CREATE TABLE IF NOT EXISTS lender_agreement_signatures \([\s\S]*?\n\);/)[0]);
  await q('INSERT INTO users(id) VALUES($1)',[owner]);await q('INSERT INTO lender_profiles(user_id,bank_account_linked_at) VALUES($1,NOW())',[owner]);
  const source=fs.readFileSync(path.join(__dirname,'../services/lender/agreement.js'),'utf8');
  const typed=source.match(/`UPDATE lender_profiles[\s\S]*?RETURNING \*`/)[0].slice(1,-1);
  const original=typed.replace(/\$2::varchar/g,'$2').replace(/\$3::bpchar/g,'$3');
  await expect(q(original,[owner,current.version,current.documentHash,'192.0.2.1','fixture'])).rejects.toMatchObject({code:'42P08'});
  expect((await q('SELECT agreement_signed_at FROM lender_profiles')).rows[0].agreement_signed_at).toBeNull();
  mockQuery.mockImplementation(q);mockConnect.mockImplementation(()=>pool.connect());
  const first=await agreement.signAgreement({userId:owner,agreementVersion:current.version,documentHash:current.documentHash,ip:'192.0.2.1',userAgent:'fixture'});expect(first).toMatchObject({replayed:false,profile:{status:'active',agreement_ip:'192.0.2.1',agreement_user_agent:'fixture'}});
  const replay=await agreement.signAgreement({userId:owner,agreementVersion:current.version,documentHash:current.documentHash,ip:'192.0.2.2',userAgent:'changed'});expect(replay).toMatchObject({replayed:true,profile:{status:'active',agreement_ip:'192.0.2.1',agreement_user_agent:'fixture',agreement_signed_at:first.profile.agreement_signed_at}});
  await expect(agreement.signAgreement({userId:owner,agreementVersion:'old',documentHash:current.documentHash})).rejects.toMatchObject({status:409});
  expect((await q('SELECT count(*) FROM lender_agreement_signatures')).rows[0].count).toBe('1');expect((await q('SELECT count(*) FROM lender_audit_events')).rows[0].count).toBe('1');
 }finally{await pool.end();}
},30000);

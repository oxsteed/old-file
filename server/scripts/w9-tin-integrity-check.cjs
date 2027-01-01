'use strict';
// Synthetic fixture; runs the actual saveW9 transaction/controller and
// coordinator, replacing only unrelated external services and DB adapter.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{test}=require('node:test');
const root=path.join(__dirname,'..'),ring=require('../utils/encryptionKeyring'),family=require('../security/w9TinIntegrity');
const uid='10000000-0000-4000-8000-000000000001',foreign='10000000-0000-4000-8000-000000000002',tin='000123456';
const env={OXSTEED_KEK:'67'.repeat(32),ENCRYPTION_KEY:'68'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'fixturetax'}));
const ctx=id=>({purpose:'tax',table:'w9_records',column:'tin_encrypted',rowId:id});
function moduleFixture(name,requests,transform=x=>x){
 const m={exports:{}};new Function('require','module','exports',transform(fs.readFileSync(path.join(root,name),'utf8')))(r=>requests[r]||{},m,m.exports);return m.exports;
}
function enabled(){
 return moduleFixture('security/w9TinIntegrity.js',{'../utils/encryptionKeyring':ring},source=>{
  assert.equal(source.split('const ACTIVE=false;').length,2);return source.replace('const ACTIVE=false;','const ACTIVE=true;');
 });
}
const logger={debug(){},info(){},error(){}};
function fixture({active=true,drift=null,wrongCipher=false}={}){
 const state={row:null,user:{w9_completed:false,w9_on_file:false,tax_id_last4:null},xid:'123',queries:[],committed:false,rolledBack:false};
 const prior={...state.user};
 const client={release(){},async query(sql,params=[]){
  state.queries.push(sql);assert(!JSON.stringify(params).includes(tin));
  if(sql==='BEGIN')return {};
  if(sql==='COMMIT'){state.committed=true;return {};}
  if(sql==='ROLLBACK'){state.rolledBack=true;state.row=null;state.user={...prior};return {};}
  if(sql.includes('FROM public.users')&&sql.includes('FOR UPDATE')){assert.deepEqual(params,[uid]);return {rowCount:1,rows:[{id:uid,transaction_id:state.xid}]};}
  if(sql.includes('INSERT INTO w9_records')){
   state.row={id:'42',user_id:params[0],ssn_last4:params[4],tin_encrypted:params[5]};
   const returned={id:'42',user_id:params[0]};
   if(drift==='afterInsert')state.row.tin_encrypted=ring.encryptValue('000123455',ctx(uid),env);
   if(drift==='owner')state.row.user_id=foreign;
   if(drift==='xid')state.xid='124';
   if(active)assert.match(sql,/RETURNING id::text AS id, user_id::text AS user_id/);
   else assert(!sql.includes('RETURNING'));
   return {rowCount:1,rows:active?[returned]:[]};
  }
  if(sql.includes('FROM public.w9_records')){assert.deepEqual(params,['42',uid]);return {rowCount:1,rows:[{...state.row,transaction_id:state.xid}]};}
  if(sql.includes('UPDATE users')){assert.deepEqual(params,[tin.slice(-4),uid]);state.user={w9_completed:true,w9_on_file:true,tax_id_last4:params[0]};
   if(drift==='afterCompletion')state.row.tin_encrypted=ring.encryptValue('000123455',ctx(uid),env);
   if(drift==='userCompletion')state.user.w9_on_file=false;
   return {rowCount:1,rows:[]};}
  if(sql.includes('FROM public.users')){assert.deepEqual(params,[uid]);return {rowCount:1,rows:[{id:uid,...state.user,transaction_id:state.xid}]};}
  throw Error('Unexpected synthetic SQL');
 }};
 const trans=moduleFixture('utils/transaction.js',{'./logger':logger});
 const coordinator=moduleFixture('security/w9PrivateFields.js',{
  './w9AddressActivation':{dualWrite:false},'./w9IpAuditActivation':{dualWrite:false},'./privateRecords':{filing:{begin(){return null;}}}
 });
 const src=active?enabled():family;
 const controller=moduleFixture('controllers/helperRegistrationController.js',{
  crypto:require('node:crypto'),'../db':{connect:async()=>client},'../utils/transaction':trans,'../utils/logger':logger,
  '../utils/encryption':{encrypt:(v,c)=>ring.encryptValue(v,wrongCipher?ctx(foreign):c,env),maskTIN:v=>'***-**-'+v.slice(-4),hashIP:()=> 'synthetic-hash'},
  '../security/phase2IdentityFields':{encryptSignature:()=> 'synthetic-encrypted-signature'},
  '../security/w9PrivateFields':coordinator,'../security/w9TinIntegrity':{beginIfStaged:(db,o)=>src.beginIfStaged(db,{...o,env})}
 });
 const request={user:{id:uid},body:{legalName:'Synthetic owner',businessName:null,taxClassification:'individual',tin,address:'Synthetic address',signatureData:'Synthetic signature',certify:true},ip:'127.0.0.1',headers:{}};
 const response={statusCode:200,status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;}};
 return {state,async run(){await controller.saveW9(request,response);return response;}};
}
test('literal OFF preserves original W9 insert/update and no new DB reads',async()=>{
 assert.equal(family.ACTIVE,false);
 assert.equal(await family.beginIfStaged({query(){throw Error('OFF queried')}},{userId:uid,tin,cipher:null}),null);
 const f=fixture({active:false});assert.equal((await f.run()).statusCode,200);assert(f.state.committed);
 assert.equal(f.state.queries.length,4);
});
test('actual mounted current-key TIN proof, independent persisted checks, current owner and completion',async()=>{
 const f=fixture();assert.equal((await f.run()).statusCode,200);assert(f.state.committed);
 assert.equal(ring.decryptValue(f.state.row.tin_encrypted,ctx(uid),env),tin);
 const q=f.state.queries;
 assert.equal(q.filter(s=>s.includes('FROM public.w9_records')).length,2);
 assert(q.findIndex(s=>s.includes('FROM public.w9_records'))<q.findIndex(s=>s.includes('UPDATE users')));
});
test('owner/XID/AFTER and later completion drift refuse and roll back',async()=>{
 for(const drift of ['afterInsert','owner','xid','afterCompletion','userCompletion']){
  const f=fixture({drift});assert.equal((await f.run()).statusCode,500);assert(f.state.rolledBack);assert(!f.state.committed);assert.equal(f.state.row,null);assert.equal(f.state.user.w9_completed,false);
  if(['afterInsert','owner','xid'].includes(drift))assert(!f.state.queries.some(s=>s.includes('UPDATE users')));
 }
 const f=fixture({wrongCipher:true});assert.equal((await f.run()).statusCode,500);assert(f.state.rolledBack);assert(!f.state.queries.some(s=>s.includes('INSERT INTO w9_records')));
});
module.exports={enabled,env,uid,foreign,tin,ctx};

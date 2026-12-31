'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto'),{Readable}=require('node:stream');
const prior=process.env.NODE_ENV;process.env.NODE_ENV='test';const api=require('./bytes.cjs');if(prior===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prior;
const s=api.testOnly,{generateExplicitKeyring}=require('../../utils/encryptionKeyring');
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',C='33333333-3333-4333-8333-333333333333',D='44444444-4444-4444-8444-444444444444';
const mkKeys=version=>{const env={OXSTEED_KEK:crypto.randomBytes(32).toString('hex')};env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version}));return s.keys(env);};
const k=mkKeys('fixture1'),shadow='private/encrypted-consulting-deliverable-documents/'+ 'c'.repeat(64)+'.enc';
const blob=Buffer.concat([Buffer.from('%PDF-1.4 synthetic private bytes\n'),Buffer.from([0,255,128,7])]);
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
function current(){
 const row={id:D,session_id:'11',deliverable_id:'22',uploaded_by:A,storage_key:'consulting-deliverables/private/22/'+ 'a'.repeat(32)+'.pdf',size_bytes:String(blob.length),sha256:hash(blob),content_type:'application/pdf',original_name:'fixture.pdf',visibility:'shared',deleted_at:null,expires_at:'2030-01-02T00:00:00.000Z'};
 const reservation={storage_key:row.storage_key,document_id:row.id,session_id:row.session_id,deliverable_id:row.deliverable_id,actor_id:A,expected_size:row.size_bytes,expected_sha256:row.sha256,state:'committed'};
 return {row,reservation,actor:{id:A,role:'customer',is_active:true,deleted_at:null},session:{id:'11',user_id:A,consultant_assigned_id:B,status:'active'},participant:null,share:null,databaseNow:'2030-01-01T00:00:00.000Z'};
}
function providerFor(x){
 const values=new Map([[x.row.storage_key,Buffer.from(blob)]]),writes=[],reads=[];
 const provider={async getObjectStream(key){reads.push(key);if(!values.has(key))throw Error('missing fixture key');const v=values.get(key);return Readable.from([v.subarray(0,3),v.subarray(3)]);},
 async putObjectIfAbsent(key,bytes,options){writes.push({key,bytes:Buffer.from(bytes),contentType:options.contentType});if(values.has(key))return {stored:false};values.set(key,Buffer.from(bytes));return {stored:true};}};
 return {values,writes,reads,provider};
}
const reject=p=>a.rejects(p,{code:'consulting_private_bytes_unavailable'});
async function stage(x,p){x.receipt=await s.stageObject({...x,shadow,provider:p.provider,k});return x.receipt;}
async function take(x,p,key=k,loader=async()=>structuredClone(x),timeoutMs=5000){
 return s.readContent({actorId:x.actor.id,documentId:x.row.id,loadCurrent:loader,provider:p.provider,k:key,timeoutMs});
}
async function collect(body){const chunks=[];for await(const x of body)chunks.push(x);return Buffer.concat(chunks);}
test('source hard-off, no provider or delete authority from runtime calls',()=>{
 a(Object.values(api.gate).every(v=>v===false));let n=0;for(const f of ['stageObject','readContent','deleteProviderObject'])a.throws(()=>api[f]({approved:true,callback:()=>n++}),{code:'consulting_private_bytes_unavailable'});a.equal(n,0);
});
test('real v2 encrypted provider bytes, independently fetched exact readback, authorized binary response',async()=>{
 const x=current(),p=providerFor(x);const result=await stage(x,p);
 a.equal(result.activationReady,false);a.equal(result.retirementAuthorized,false);a.equal(p.writes.length,1);a.equal(p.writes[0].key,shadow);a.equal(p.writes[0].contentType,'application/octet-stream');a(p.writes[0].bytes.toString().startsWith('v2.'));a(!p.writes[0].bytes.includes(blob));a.deepEqual(p.reads,[x.row.storage_key,shadow]);
 a.deepEqual(p.values.get(x.row.storage_key),blob);
 const read=await take(x,p);a.equal(read.cacheControl,'private, no-store');a.equal(read.contentLength,blob.length);a.equal(read.contentType,'application/pdf');a.equal(read.filename,'fixture.pdf');a.deepEqual(await collect(read.body),blob);
 a.deepEqual(p.reads,[x.row.storage_key,shadow,shadow]);a(!Object.hasOwn(read,'url'));a.equal(p.writes.length,1);
});
test('mismatched/tombstoned/uncommitted source, provider collision, corrupt or lost put acknowledgement never generate pointer or delete bytes',async()=>{
 for(const alter of [x=>x.reservation.state='reserved',x=>x.reservation.document_id=A,x=>x.row.sha256='b'.repeat(64),x=>x.row.deleted_at='2030-01-01',x=>x.row.original_name='../bad.pdf',x=>x.row.storage_key='https://example.invalid/private']){
  const x=current();alter(x);const p=providerFor(x);await reject(stage(x,p));a.equal(p.writes.length,0);
 }
 for(const mode of ['collision','corrupt','ack','wrongSource']){
  const x=current(),p=providerFor(x);
  if(mode==='collision')p.values.set(shadow,Buffer.from('prior-object'));
  if(mode==='wrongSource')p.values.set(x.row.storage_key,Buffer.alloc(blob.length));
  if(mode==='corrupt'||mode==='ack'){const put=p.provider.putObjectIfAbsent;p.provider.putObjectIfAbsent=async(...args)=>{const r=await put(...args);if(mode==='ack')throw Error('synthetic lost ACK');p.values.set(shadow,Buffer.from('corrupt'));return r;};}
  await reject(stage(x,p));a.equal(x.receipt,undefined);a(p.values.has(x.row.storage_key));if(mode!=='wrongSource')a(p.values.has(shadow));if(mode==='collision')a.equal(p.values.get(shadow).toString(),'prior-object');
 }
});
test('wrong ciphertext/context/key, receipt mutation and missing shadow fail closed without source fallback',async()=>{
 const x=current(),p=providerFor(x);await stage(x,p);
 const old=p.values.get(shadow);p.values.set(shadow,Buffer.from('v2.invalid'));await reject(take(x,p));
 p.values.set(shadow,old);await reject(take(x,p,mkKeys('fixture2')));
 const altered=structuredClone(x);altered.row.id=A;altered.reservation.document_id=A;altered.receipt.documentId=A;await reject(take(altered,p));
 p.values.delete(shadow);const n=p.reads.length;await reject(take(x,p));a.deepEqual(p.reads.slice(n),[shadow]);
});
test('current party, named participant, DB-clock expiry and post-read revocation; denied cannot release bytes',async()=>{
 const x=current(),p=providerFor(x);await stage(x,p);
 for(const alter of [z=>z.actor.is_active=false,z=>z.row.deleted_at='2030-01-01',z=>z.row.expires_at=z.databaseNow,z=>{z.actor.id=B;z.session.consultant_assigned_id=C;},z=>{z.actor.id=C;z.row.visibility='limited';z.participant={session_id:'11',user_id:C,removed_at:null};}]){
  const z=structuredClone(x);alter(z);const before=p.reads.length;await reject(take(z,p));a.equal(p.reads.length,before);
 }
 const z=structuredClone(x);z.actor.id=C;z.row.visibility='limited';z.participant={session_id:'11',user_id:C,removed_at:null};z.share={user_id:C,document_id:D};a.deepEqual(await collect((await take(z,p)).body),blob);
 for(const change of [y=>y.participant.removed_at=y.databaseNow,y=>y.share=null,y=>y.row.expires_at=y.databaseNow,y=>y.row.deleted_at=y.databaseNow,y=>y.actor.is_active=false,y=>y.receipt.objectSha256='0'.repeat(64)]){
  let calls=0;await reject(take(z,p,k,async()=>{const y=structuredClone(z);if(++calls===2)change(y);return y;}));a.equal(calls,2);
 }
});
test('bounded source and delayed provider reads/put fail without destructive compensation',async()=>{
 const x=current(),p=providerFor(x);p.provider.getObjectStream=async()=>Readable.from([Buffer.alloc(blob.length+1)]);await reject(stage(x,p));a.equal(p.writes.length,0);
 const y=current(),q=providerFor(y);let signal;
 q.provider.getObjectStream=async(_key,o)=>{signal=o.signal;await new Promise(r=>setTimeout(r,50));return Readable.from([blob]);};
 await reject(s.stageObject({...y,shadow,provider:q.provider,k,timeoutMs:5}));a(signal.aborted);a.equal(q.writes.length,0);
 const z=current(),r=providerFor(z);let putSignal;
 r.provider.putObjectIfAbsent=async(_key,_bytes,o)=>{putSignal=o.signal;await new Promise(resolve=>setTimeout(resolve,50));return {stored:true};};
 await reject(s.stageObject({...z,shadow,provider:r.provider,k,timeoutMs:5}));a(putSignal.aborted);a(r.values.has(z.row.storage_key));
});

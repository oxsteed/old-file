'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),{Readable}=require('node:stream');
const impl=require('./remote-conditional.cjs'),{commandFixture,profile,digest}=impl.testOnly;
const cfg={provider:'r2',region:'auto',endpoint:'https://'+'a'.repeat(32)+'.r2.cloudflarestorage.com',bucket:'synthetic-private-upload',forcePathStyle:true};
const aws={provider:'aws-s3-general-purpose',region:'us-east-1',endpoint:'https://s3.us-east-1.amazonaws.com',bucket:cfg.bucket,forcePathStyle:true,expectedBucketOwner:'123456789012'};
const key=n=>'access-requests/1/'+n.toString(16).padStart(32,'0')+'.pdf',shadow=n=>'private/encrypted-access-request-attachments/'+n.toString(16).padStart(64,'0')+'.enc',bytes=Buffer.from('%PDF-1.4 synthetic fixture');
const errorCode='access_attachment_conditional_provider_unavailable';
const deny=p=>a.rejects(p,{code:errorCode});
function wire(config=cfg){
 const objects=new Map(),calls=[];let mode='';
 const response=(statusCode,headers={},body=Buffer.alloc(0))=>({
  $metadata:{httpStatusCode:statusCode},ETag:headers.etag,VersionId:headers['x-amz-version-id'],
  ContentLength:headers['content-length']===undefined?undefined:Number(headers['content-length']),
  ContentType:headers['content-type'],Metadata:{'write-id':headers['x-amz-meta-write-id'],sha256:headers['x-amz-meta-sha256']},
  Body:Readable.from([body])
 });
 const error=(status,code)=>{throw Object.assign(Error('synthetic refusal'),{name:code,$metadata:{httpStatusCode:status}});};
 const send=async command=>{
  const {PutObjectCommand,GetObjectCommand}=require('@aws-sdk/client-s3');
  const i=command.input,method=command instanceof PutObjectCommand?'PUT':(command instanceof GetObjectCommand?'GET':null);
  a(method);a.equal(i.Bucket,config.bucket);
  const k=i.Key,h={'if-none-match':i.IfNoneMatch,'if-match':i.IfMatch,
   'x-amz-meta-write-id':i.Metadata?.['write-id'],'x-amz-meta-sha256':i.Metadata?.sha256,
   'x-amz-expected-bucket-owner':i.ExpectedBucketOwner,'content-type':i.ContentType};
  const req={method,body:i.Body,query:{versionId:i.VersionId}};
  calls.push({method:req.method,key:k,ifNone:h['if-none-match'],ifMatch:h['if-match']});
  if(config===aws)a.equal(h['x-amz-expected-bucket-owner'],aws.expectedBucketOwner);
  if(req.method==='PUT'){
   a.equal(h['if-none-match'],'*');a(h['x-amz-meta-write-id']);
   const b=Buffer.from(req.body),etag='"'+digest(b).slice(0,32)+'"';
   a.equal(h['x-amz-meta-sha256'],digest(b));
   if(mode==='conflict'){mode='';return error(409,'ConditionalRequestConflict');}
   if(objects.has(k))return error(412,'PreconditionFailed');
   objects.set(k,{body:b,etag,writeId:h['x-amz-meta-write-id'],sha:digest(b),type:h['content-type']});
   if(mode==='lost'){mode='';throw Error('synthetic lost ack');}
   if(mode==='hang'){mode='';return new Promise(resolve=>setTimeout(()=>resolve(response(200,{etag})),1000));}
   if(mode==='noetag'){mode='';return response(200);}
   return response(200,{etag,...(config===aws?{'x-amz-version-id':'version-a'}:{})});
  }
  a.equal(req.method,'GET');const saved=objects.get(k);if(!saved)return error(404,'NoSuchKey');
  if(config===aws)a(req.query.versionId==='version-a');
  a.equal(h['if-match'],saved.etag);
  const m=mode;mode='';let b=Buffer.from(saved.body);
  if(m==='short')b=b.subarray(0,-1);if(m==='oversize')b=Buffer.concat([b,Buffer.from('x')]);if(m==='tamper')b[0]^=1;
  return response(200,{'content-length':String(m==='size'?saved.body.length+1:saved.body.length),
    'content-type':m==='type'?'text/plain':saved.type,etag:m==='etag'?'"wrong"':saved.etag,
    'x-amz-meta-write-id':m==='writer'?'other':saved.writeId,'x-amz-meta-sha256':m==='hash'?'0'.repeat(64):saved.sha,
    ...(config===aws?{'x-amz-version-id':m==='version'?'wrong':'version-a'}:{})},b);
 };
 return {send,calls,objects,set:m=>{mode=m;}};
}
const opts={contentType:'application/pdf'},read={size:bytes.length,sha256:digest(bytes)};
test('hard OFF, exact profiles, unknown provider/custom endpoint/directory and practice refuse',async()=>{
 a.equal(impl.ENABLED,false);a.throws(()=>impl.create(cfg),{code:errorCode});
 for(const bad of [{...cfg,provider:'other'},{...cfg,endpoint:cfg.endpoint+'/x'},{...cfg,endpoint:'https://other.invalid'},{...cfg,forcePathStyle:false},{...cfg,bucket:'thing--x-s3'},{...aws,expectedBucketOwner:null}])a.throws(()=>profile(bad),{code:errorCode});
 const w=wire(),p=commandFixture({config:cfg,send:w.send});
 try{
  for(const bad of ['../'+key(1),'practice-worlds/1/'+key(1),'https://other.invalid/x','access-requests/1/../x','private/other/'+key(1),key(1)+'\n'])await deny(p.putObjectIfAbsent(bad,bytes,opts));
  await deny(p.putObjectIfAbsent(shadow(1),bytes,opts));await deny(p.readExact(key(1),read));a.equal(w.calls.length,0);
 }finally{p.close();}
});
test('actual SDK command input conditional race across two clients, exact receipt, no overwrite, no blind GET',async()=>{
 const w=wire(),p=commandFixture({config:cfg,send:w.send}),q=commandFixture({config:cfg,send:w.send});
 try{
  const result=await Promise.allSettled([p.putObjectIfAbsent(key(1),bytes,opts),q.putObjectIfAbsent(key(1),bytes,opts)]);
  a.equal(result.filter(x=>x.status==='fulfilled').length,1);
  const winner=result[0].status==='fulfilled'?p:q,loser=winner===p?q:p;
  await deny(loser.readExact(key(1),read));a.deepEqual(await winner.readExact(key(1),read),bytes);
  await deny(winner.readExact(key(1),read));a.equal(w.calls.filter(x=>x.method==='PUT').length,2);
  a.equal(w.calls.filter(x=>x.method==='GET').length,1);a.deepEqual(w.objects.get(key(1)).body,bytes);
  a.deepEqual(await p.putObjectIfAbsent(shadow(2),bytes,{contentType:'application/octet-stream'}),{stored:true});
  a.deepEqual(await p.readExact(shadow(2),read),bytes);
 }finally{p.close();q.close();}
});
test('409, lost ACK, missing ETag refuse and never reconcile automatically; wrong caller digest consumes receipt',async()=>{
 const w=wire(),p=commandFixture({config:cfg,send:w.send});
 try{
  for(const [i,m] of ['conflict','lost','noetag'].entries()){
   w.set(m);await deny(p.putObjectIfAbsent(key(i+1),bytes,opts));await deny(p.readExact(key(i+1),read));
   a.equal(w.calls.filter(x=>x.key===key(i+1)).length,1);
  }
  a(w.objects.has(key(2)));await deny(p.putObjectIfAbsent(key(2),Buffer.from('changed'),opts));a.deepEqual(w.objects.get(key(2)).body,bytes);
  await p.putObjectIfAbsent(key(4),bytes,opts);await deny(p.readExact(key(4),{...read,sha256:'0'.repeat(64)}));await deny(p.readExact(key(4),read));
  a.equal(w.calls.filter(x=>x.method==='GET').length,0);
 }finally{p.close();}
});
test('readback rejects every mismatch and removes receipt; AWS owner/version fenced',async()=>{
 const w=wire(aws),p=commandFixture({config:aws,send:w.send});
 try{
  for(const [i,m] of ['short','oversize','tamper','size','type','etag','writer','hash','version'].entries()){
   const k=key(i+1);await p.putObjectIfAbsent(k,bytes,opts);w.set(m);await deny(p.readExact(k,read));await deny(p.readExact(k,read));
   a.equal(w.calls.filter(x=>x.key===k&&x.method==='GET').length,1);
  }
  const k=key(11);await p.putObjectIfAbsent(k,bytes,opts);a.deepEqual(await p.readExact(k,read),bytes);
 }finally{p.close();}
});
test('uncertain timeout poisons instance and denies late ACK',async()=>{
 const w=wire(),p=commandFixture({config:cfg,send:w.send,timeoutMs:300});
 try{
  await p.putObjectIfAbsent(key(9),bytes,opts);await p.readExact(key(9),read);const prior=w.calls.length;
  w.set('hang');await deny(p.putObjectIfAbsent(key(1),bytes,opts));
  await new Promise(r=>setTimeout(r,1050));await deny(p.readExact(key(1),read));await deny(p.putObjectIfAbsent(key(2),bytes,opts));
  a.equal(w.calls.length,prior+1);a(w.objects.has(key(1)));
 }finally{p.close();}
});

// Synthetic lender evidence remains detached. Receipt domain separation and
// exact fixed namespace are necessary before any authorized canonical lender
// custody bridge can be mounted. No deletion or historical adoption API.
test('lender conditional capability rejects cross-cohort receipts, collision, and tampered bytes',async()=>{
 const w=wire(),access=commandFixture({config:cfg,send:w.send}),lender=impl.testOnly.lenderCommandFixture({config:cfg,send:w.send});
 const source=n=>'lender-payment-proofs/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002/'+n.toString(16).padStart(32,'0')+'.pdf';
 const encrypted=n=>'private/encrypted-lender-proofs/'+n.toString(16).padStart(64,'0')+'.enc';
 try{
  a.equal(impl.ENABLED,false);a.throws(()=>impl.createLender(cfg),{code:errorCode});a.notEqual(access.profileHash,lender.profileHash);
  for(const bad of [key(1),shadow(1),source(1).replace('000000000001','00000000001x'),'practice-worlds/1/'+source(1)])await deny(lender.putObjectIfAbsent(bad,bytes,opts));
  await deny(access.putObjectIfAbsent(source(1),bytes,opts));await deny(access.putObjectIfAbsent(encrypted(1),bytes,{contentType:'application/octet-stream'}));
  await deny(lender.putObjectIfAbsent(source(1),bytes,{contentType:'image/gif'}));a.equal(w.calls.length,0);
  a.equal((await lender.putObjectIfAbsent(source(1),bytes,opts)).stored,true);
  const first=await lender.readExactWithReceipt(source(1),read);a.deepEqual(first.bytes,bytes);a.equal(first.receipt.profileHash,lender.profileHash);
  await deny(access.readVerifiedReceipt(first.receipt));await deny(lender.readExact(source(1),read));
  await deny(lender.putObjectIfAbsent(source(1),Buffer.from('replacement'),opts));a.deepEqual(w.objects.get(source(1)).body,bytes);
  await lender.putObjectIfAbsent(encrypted(1),bytes,{contentType:'application/octet-stream'});
  w.set('tamper');await deny(lender.readExact(encrypted(1),read));await deny(lender.readExact(encrypted(1),read));a.deepEqual(w.objects.get(encrypted(1)).body,bytes);
  w.set('lost');await deny(lender.putObjectIfAbsent(source(2),bytes,opts));await deny(lender.readExact(source(2),read));a(w.objects.has(source(2)));
  a.equal(typeof lender.deleteObject,'undefined');a.equal(typeof lender.uploadFile,'undefined');
  a.deepEqual(w.calls.map(c=>c.method),['PUT','GET','PUT','PUT','GET','PUT']);
 }finally{lender.close();access.close();}
});

test('lender retained ciphertext readback demands both canonical receipts and rechecks reviewer before release',async()=>{
 const custody=require('./retained-custody.cjs'),w=wire();
 const p=impl.testOnly.lenderCommandFixture({config:cfg,send:w.send});
 const id='00000000-0000-4000-8000-000000000001',owner='00000000-0000-4000-8000-000000000002',
  raise='00000000-0000-4000-8000-000000000003',actor='00000000-0000-4000-8000-000000000004';
 const source='lender-payment-proofs/'+id+'/'+owner+'/'+'a'.repeat(32)+'.pdf',encrypted='private/encrypted-lender-proofs/'+'b'.repeat(64)+'.enc';
 const ciphertext=Buffer.from('synthetic opaque encrypted fixture');
 const obtain=async(key,body,type)=>{await p.putObjectIfAbsent(key,body,{contentType:type});return (await p.readExactWithReceipt(key,{size:body.length,sha256:digest(body)})).receipt;};
 const sourceReceipt=await obtain(source,bytes,'application/pdf'),shadowReceipt=await obtain(encrypted,ciphertext,'application/octet-stream');
 const baseline={id,raise_id:raise,lender_user_id:owner,payment_method:'proof',status:'awaiting_proof_review',
  proof_storage_key:source,proof_encrypted_storage_key:encrypted,proof_encrypted_payload_format:'lender-proof-v2',proof_encrypted_at:'fixture-time',
  proof_mime_type:'application/pdf',proof_size_bytes:bytes.length};
 let row=baseline,src=sourceReceipt,sh=shadowReceipt,role={id:actor,is_active:true,totp_enabled:true,deleted_at:null,role:'admin'},grant=true,race=null;
 const adapter={profileHash:p.profileHash,readVerifiedReceipt:async r=>{const out=await p.readVerifiedReceipt(r);race?.();return out;}};
 const proof=custody.testOnly.lenderFixture({adapter,loadReviewer:async()=>role,hasGlobalGrant:async(id,cap)=>id===actor&&cap==='review_lender_participation'&&grant,
  loadCustody:async()=>({row,sourceReceipt:src,shadowReceipt:sh,custodyFingerprint:'c'.repeat(64)})});
 const scope={commitmentId:id,actorId:actor},denyRead=()=>a.rejects(proof.open(scope),{code:'conditional_receipt_custody_unavailable'});
 try{
  a.equal(custody.ENABLED,false);a.throws(()=>custody.createLender(),{code:'conditional_receipt_custody_unavailable'});
  const prior=w.calls.length;
  for(const bad of [{...role,role:'customer'},{...role,totp_enabled:false},{...role,is_active:false},{...role,deleted_at:'fixture-time'},{...role,id:owner}]){role=bad;await denyRead();}
  role={id:actor,is_active:true,totp_enabled:true,deleted_at:null,role:'admin'};grant=false;await denyRead();grant=true;
  for(const bad of [{...baseline,id:owner},{...baseline,lender_user_id:raise},{...baseline,status:'cancelled'},{...baseline,payment_method:'stripe'},
   {...baseline,proof_encrypted_payload_format:null},{...baseline,proof_mime_type:'image/png'},{...baseline,proof_size_bytes:1}]){row=bad;await denyRead();}row=baseline;
  src=null;await denyRead();src={...sourceReceipt,profileHash:'0'.repeat(64)};await denyRead();src=sourceReceipt;
  sh=null;await denyRead();sh={...shadowReceipt,key:source};await denyRead();sh={...shadowReceipt,etag:'bad'};await denyRead();sh=shadowReceipt;
  a.equal(w.calls.length,prior);
  a.deepEqual(await proof.open(scope),ciphertext);
  race=()=>{grant=false;};await denyRead();grant=true;
  race=()=>{row={...baseline,status:'cancelled'};};await denyRead();row=baseline;
  race=null;w.set('tamper');await denyRead();
  a.deepEqual(w.objects.get(source).body,bytes);a.deepEqual(w.objects.get(encrypted).body,ciphertext);
  a(w.calls.slice(prior).every(c=>c.method==='GET'&&c.key===encrypted));
 }finally{p.close();}
});

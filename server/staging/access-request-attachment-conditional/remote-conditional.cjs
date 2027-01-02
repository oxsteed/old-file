'use strict';
// Detached access-request storage capability. Nothing imports this into runtime.
// Production factory remains literal hard-OFF; only the isolated test can
// construct a real SDK command serializer with a no-network custom handler.
const crypto=require('node:crypto');
const {S3Client,PutObjectCommand,GetObjectCommand}=require('@aws-sdk/client-s3');
const ENABLED=false;
const SOURCE=/^access-requests\/[1-9][0-9]{0,18}\/[a-f0-9]{32}(\.[a-z0-9]{1,8})?$/;
const SHADOW=/^private\/encrypted-access-request-attachments\/[a-f0-9]{64}\.enc$/;
const MAX_SOURCE=10*1024*1024,MAX_SHADOW=Math.ceil(Math.ceil(MAX_SOURCE/3)*4/3)*4+4096;
const SHA=/^[a-f0-9]{64}$/,ETAG=/^"[^"\r\n\x00-\x1f\x7f]{1,128}"$/;
const MIME=new Set(['application/pdf','image/png','image/jpeg','image/webp','image/gif','text/plain','text/csv',
 'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
const fail=()=>Object.assign(Error('Private conditional storage unavailable'),{code:'access_attachment_conditional_provider_unavailable'});
const need=x=>{if(!x)throw fail();};
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
function profile(c){
 need(c&&typeof c.bucket==='string'&&/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(c.bucket)
   &&!c.bucket.startsWith('xn--')&&!c.bucket.endsWith('--x-s3')&&!c.bucket.endsWith('--ol-s3')
   &&!c.bucket.endsWith('-s3alias')&&!c.bucket.endsWith('--table-s3')&&c.forcePathStyle===true
   &&typeof c.endpoint==='string'&&c.endpoint.length<256);
 if(c.provider==='r2'){
  need(c.region==='auto'&&/^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(c.endpoint));
 }else if(c.provider==='aws-s3-general-purpose'){
  need(typeof c.region==='string'&&/^(us|eu|ap|ca|sa|af|me|il|mx)-[a-z]+-\d$/.test(c.region)
   &&c.endpoint==='https://s3.'+c.region+'.amazonaws.com'
   &&typeof c.expectedBucketOwner==='string'&&/^\d{12}$/.test(c.expectedBucketOwner));
 }else throw fail();
 return Object.freeze({bucket:c.bucket,endpoint:c.endpoint,region:c.region,provider:c.provider,
  ...(c.provider==='aws-s3-general-purpose'?{expectedBucketOwner:c.expectedBucketOwner}:{})});
}
// Each fixture cohort has fixed, disjoint namespaces and receipt domain.
// Access receipts retain their existing profile digest for compatibility.
const LENDER_UUID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const LENDER_SOURCE=new RegExp('^lender-payment-proofs/'+LENDER_UUID+'/'+LENDER_UUID+'/[a-f0-9]{32}(\\.[a-z0-9]{1,8})?$');
const LENDER_SHADOW=/^private\/encrypted-lender-proofs\/[a-f0-9]{64}\.enc$/;
const LENDER_MIME=new Set(['application/pdf','image/png','image/jpeg','image/webp']);
function make(client,c,timeoutMs,cohort='access-request'){
 need(cohort==='access-request'||cohort==='lender-proof');
 const source=cohort==='lender-proof'?LENDER_SOURCE:SOURCE,shadow=cohort==='lender-proof'?LENDER_SHADOW:SHADOW,
  mime=cohort==='lender-proof'?LENDER_MIME:MIME;
 const getMax=k=>{need(typeof k==='string'&&(source.test(k)||shadow.test(k)));return source.test(k)?MAX_SOURCE:MAX_SHADOW;};
 // A receipt is intentionally in-memory and single-use, valid only for this
 // fresh successful PUT and exact subsequent readback. No historical
 // receipt reconstruction or fallback GET can adopt an unknown object.
 const pending=new Map(), active=new Set();
 const profileHash=digest(Buffer.from(JSON.stringify([c.provider,c.endpoint,c.bucket,c.region,c.expectedBucketOwner||null,...(cohort==='lender-proof'?['lender-proof']:[])])));
 const receiptFields=['profileHash','key','size','sha256','writeId','etag','version','contentType'];
 function verifiedShape(r){
  need(r&&Object.keys(r).length===receiptFields.length&&receiptFields.every(k=>Object.hasOwn(r,k))
    &&r.profileHash===profileHash&&Number.isSafeInteger(r.size)&&r.size>0&&r.size<=getMax(r.key)
    &&SHA.test(r.sha256)&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(r.writeId)
    &&typeof r.etag==='string'&&ETAG.test(r.etag)
    &&(r.version===null||(c.provider==='aws-s3-general-purpose'&&typeof r.version==='string'&&r.version.length>0&&r.version.length<=1024))
    &&(shadow.test(r.key)?r.contentType==='application/octet-stream':mime.has(r.contentType)));
 }
 const owner=c.expectedBucketOwner?{ExpectedBucketOwner:c.expectedBucketOwner}:{};
 let closed=false;
 const purge=()=>{const now=Date.now();for(const [k,v] of pending)if(v.expires<=now)pending.delete(k);};
 async function armed(signal,fn){
  const ac=new AbortController();let rejectAbort;
  const aborted=new Promise((_,reject)=>{rejectAbort=reject;});
  // Poison the scoped instance on uncertain timeout/abort. Its pending
  // receipts cannot outlive the interrupted operation; database holds are
  // independent and must not be released. No automatic retry on new client.
  const abort=()=>{closed=true;pending.clear();ac.abort();rejectAbort(fail());};
  const timer=setTimeout(abort,timeoutMs);
  if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  try{const work=Promise.resolve().then(()=>{need(!closed&&!ac.signal.aborted);return fn(ac.signal);});
   const value=await Promise.race([work,aborted]);need(!closed&&!ac.signal.aborted);return value;}
  catch{throw fail();}finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
 }
 async function putObjectIfAbsent(key,bytes,{signal,contentType}={}){
  const max=getMax(key);need(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=max
   &&(shadow.test(key)?contentType==='application/octet-stream':mime.has(contentType)));
  purge();need(!closed&&!pending.has(key)&&!active.has(key)&&pending.size+active.size<8);
  active.add(key);
  const body=Buffer.from(bytes),sha256=digest(body),size=body.length,writeId=crypto.randomUUID();
  try{
   return await armed(signal,async abortSignal=>{
    // Exactly one PUT, no retries after collision/lost ACK. Strong provider
    // atomic precondition prevents overwrite, including concurrent writers.
    const ack=await client.send(new PutObjectCommand({Bucket:c.bucket,Key:key,...owner,
      Body:body,ContentLength:size,ContentType:contentType,IfNoneMatch:'*',
      Metadata:{'write-id':writeId,sha256}}),{abortSignal});
    need(!abortSignal.aborted&&ack?.$metadata?.httpStatusCode===200
     &&typeof ack.ETag==='string'&&ETAG.test(ack.ETag));
    // S3 version ID, if present, is pinned on the read as an extra fence.
    need(ack.VersionId===undefined||(c.provider==='aws-s3-general-purpose'
       &&typeof ack.VersionId==='string'&&ack.VersionId.length>0&&ack.VersionId.length<=1024));
    pending.set(key,Object.freeze({profileHash,key,size,sha256,writeId,etag:ack.ETag,version:ack.VersionId??null,contentType,expires:Date.now()+timeoutMs}));
    return Object.freeze({stored:true});
   });
  }catch{pending.delete(key);throw fail();}finally{active.delete(key);body.fill(0);}
 }
 async function readReceipt(input,{signal}={}){
  const r=Object.freeze({...input});verifiedShape(r);const {key,size,sha256}=r;
  need(!active.has(key)&&!closed&&active.size<8);active.add(key);
  try{return await armed(signal,async abortSignal=>{
   const response=await client.send(new GetObjectCommand({Bucket:c.bucket,Key:key,...owner,
    IfMatch:r.etag,...(r.version!==null?{VersionId:r.version}:{})}),{abortSignal});
   const stream=response?.Body;let result;
   try{
    need(stream&&typeof stream[Symbol.asyncIterator]==='function'&&response.$metadata?.httpStatusCode===200
     &&response.ContentLength===size&&response.ContentType===r.contentType&&response.ETag===r.etag
     &&response.Metadata?.['write-id']===r.writeId&&response.Metadata?.sha256===sha256
     &&(r.version===null?response.VersionId==null:response.VersionId===r.version));
    result=Buffer.alloc(size);let offset=0;
    const onAbort=()=>stream.destroy?.(fail());
    abortSignal.addEventListener('abort',onAbort,{once:true});
    try{
     for await(const part of stream){need(!abortSignal.aborted&&(Buffer.isBuffer(part)||part instanceof Uint8Array)&&offset+part.length<=size);result.set(part,offset);offset+=part.length;}
     need(!abortSignal.aborted&&offset===size&&digest(result)===sha256);
    }finally{abortSignal.removeEventListener('abort',onAbort);}
    return result;
   }catch{result?.fill(0);throw fail();}finally{stream?.destroy?.();}
  });}finally{active.delete(key);}
 }
 async function readExactWithReceipt(key,{size,sha256,signal}={}){
  const max=getMax(key);purge();const r=pending.get(key);
  // Consume even on malformed input; only an ACK followed by exact readback
  // yields a receipt. A collision/lost ACK cannot manufacture one.
  pending.delete(key);
  need(r&&Number.isSafeInteger(size)&&size>0&&size<=max&&SHA.test(sha256)
   &&r.size===size&&r.sha256===sha256&&!active.has(key));
  const {expires,...value}=r;
  const receipt=Object.freeze(value),bytes=await readReceipt(receipt,{signal});
  return Object.freeze({bytes,receipt});
 }
 async function readExact(key,options){return (await readExactWithReceipt(key,options)).bytes;}
 // Only the trusted detached canonical receipt resolver may use this
 // fixture seam for retained reads. It does not create ownership proof,
 // authorize a caller or adopt a historical object by itself.
 return Object.freeze({putObjectIfAbsent,readExact,readExactWithReceipt,readVerifiedReceipt:readReceipt,
  profileHash,close:()=>{closed=true;pending.clear();client.destroy();}});
}
const refused=()=>{throw fail();};
function fixture({config,handler,timeoutMs=5000}={}){
 need(process.env.NODE_ENV==='test'&&!Object.keys(process.env).some(k=>/^(AWS_|S3_|DATABASE_URL$|OXSTEED_)/.test(k))
  &&typeof handler?.handle==='function'&&Number.isSafeInteger(timeoutMs)&&timeoutMs>=10&&timeoutMs<=5000);
 const c=profile(config);
 const client=new S3Client({region:c.region,endpoint:c.endpoint,forcePathStyle:true,maxAttempts:1,retryMode:'standard',defaultsMode:'standard',
  useDualstackEndpoint:false,useFipsEndpoint:false,disableHostPrefix:true,
  credentials:{accessKeyId:'SYNTHETICFIXTURE',secretAccessKey:'not-a-real-key'},
  requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',
  requestHandler:{...handler,metadata:{handlerProtocol:'http/1.1'}}});
 return make(client,c,timeoutMs);
}
function commandFixtureFor(cohort,{config,send,timeoutMs=1000}={}){
 need(process.env.NODE_ENV==='test'&&!Object.keys(process.env).some(k=>/^(AWS_|S3_|DATABASE_URL$|OXSTEED_)/.test(k))
  &&typeof send==='function'&&Number.isSafeInteger(timeoutMs)&&timeoutMs>=10&&timeoutMs<=5000);
 return make({send,destroy:()=>{}},profile(config),timeoutMs,cohort);
}
const commandFixture=options=>commandFixtureFor('access-request',options);
const lenderCommandFixture=options=>commandFixtureFor('lender-proof',options);
module.exports=Object.freeze({ENABLED,create:refused,createLender:refused,...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({fixture,commandFixture,lenderCommandFixture,profile,digest})}:{})});

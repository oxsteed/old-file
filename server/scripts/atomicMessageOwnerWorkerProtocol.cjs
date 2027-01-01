'use strict';
// Private transport framing only. No policy installation, DB access or
// authority injection. The executable binds the installed-only adapter.
const {TextDecoder}=require('node:util');
const MAX_REQUEST=1024*1024,MAX_REPLY=128*1024,MAX_OUTPUT=32*1024;
const PHASES=Object.freeze(['reserve','connected','locked','precommit','readback-connected','readback-verified']);
const FAMILIES=Object.freeze(['messages','message_edit_history','scheduled_messages','message_notification_outbox','guest_profile_chat_inbound','chat_message_queue','guest_profile_chat_messages','notifications','restaurant_support_case_messages','msg_support_transcripts']);
const HEX=/^[a-f0-9]{64}$/, decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
function refused(){return Object.assign(Error('Private atomic owner worker protocol refused'),{code:'atomic_owner_worker_protocol_refused'});}
function need(x){if(!x)throw refused();}
function exact(x,keys){need(x&&Object.getPrototypeOf(x)===Object.prototype&&Reflect.ownKeys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k)));return x;}
function canonicalFrame(x){return JSON.stringify(x);}
function validateEnvelope(x){
 exact(x,['body','signature']);need(typeof x.body==='string'&&Buffer.byteLength(x.body)<=131072&&typeof x.signature==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(x.signature));return x;
}
function validateRequest(x){
 exact(x,['type','approval','expectedCensus','env','expectedMessagingKeyId','databasePasswordBase64']);
 need(x.type==='request-v1');validateEnvelope(x.approval);exact(x.expectedCensus,FAMILIES);
 let total=0;
 for(const f of FAMILIES){const c=exact(x.expectedCensus[f],['sourceRows','shadowRows','sourceBytes','sourceDigest']);need(Number.isSafeInteger(c.sourceRows)&&c.sourceRows>=0&&c.sourceRows<=100&&c.shadowRows===0&&Number.isSafeInteger(c.sourceBytes)&&c.sourceBytes>=0&&c.sourceBytes<=64*1024*1024&&HEX.test(c.sourceDigest));total+=c.sourceRows;}
 need(total>0&&total<=139);
 exact(x.env,['ENCRYPTION_KEY','OXSTEED_KEK','OXSTEED_DEK_KEYRING']);
 need(/^[a-fA-F0-9]{64}$/.test(x.env.ENCRYPTION_KEY)&&/^[a-fA-F0-9]{64}$/.test(x.env.OXSTEED_KEK)&&typeof x.env.OXSTEED_DEK_KEYRING==='string'&&Buffer.byteLength(x.env.OXSTEED_DEK_KEYRING)<=700*1024&&typeof x.expectedMessagingKeyId==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(x.expectedMessagingKeyId));
 need(typeof x.databasePasswordBase64==='string'&&x.databasePasswordBase64.length<=1368&&/^[A-Za-z0-9+/]+={0,2}$/.test(x.databasePasswordBase64));
 const password=Buffer.from(x.databasePasswordBase64,'base64');try{need(password.length>0&&password.length<=1024&&!password.includes(0)&&password.toString('base64')===x.databasePasswordBase64&&Buffer.from(decoder.decode(password)).equals(password));}catch(e){password.fill(0);throw e;}
 x.databasePasswordBase64=null;
 return {approval:x.approval,expectedCensus:x.expectedCensus,env:x.env,expectedMessagingKeyId:x.expectedMessagingKeyId,databasePassword:password};
}
function validateReply(x,phase,nonce){
 exact(x,['type','phase','nonce','reply']);need(x.type==='fence-reply-v1'&&x.phase===phase&&x.nonce===nonce);return validateEnvelope(x.reply);
}
function validateChallenge(x,phase){
 exact(x,['contract','intent','phase','nonce','physical','targetSha256','hostBinding','leases']);
 need(x.contract==='atomic-message-fence-v1'&&x.phase===phase&&[x.intent,x.nonce,x.targetSha256].every(v=>HEX.test(v))&&Array.isArray(x.leases)&&x.leases.length>0&&x.leases.every(s=>/^[a-z0-9_-]{1,70}$/.test(s)));
 if(phase==='reserve')need(x.physical===null);
 else {const p=exact(x.physical,['clusterId','databaseOid','pid','otherClients','address','port','postmasterStartedAt','tlsVerified','tlsVersion']);need(/^\d+$/.test(p.clusterId)&&/^\d+$/.test(p.databaseOid)&&Number.isSafeInteger(p.pid)&&p.pid>0&&p.otherClients===0&&typeof p.address==='string'&&Number.isInteger(p.port)&&p.port>0&&typeof p.postmasterStartedAt==='string'&&p.tlsVerified===true&&['TLSv1.2','TLSv1.3'].includes(p.tlsVersion));}
 // Installed worker is for private Docker verified TLS only. Actual signature
 // validation and host identity equality stay inside the installed adapter.
 const b=exact(x.hostBinding,['profile','containerId','networkId','publishedPorts','hostFenceSha256']);
 need(/^[A-Za-z0-9_-]{1,64}$/.test(b.profile)&&HEX.test(b.containerId)&&HEX.test(b.networkId)&&Array.isArray(b.publishedPorts)&&b.publishedPorts.length===0&&HEX.test(b.hostFenceSha256));
 return x;
}
function receipt(r){
 need(r&&r.contract==='atomic-message-shadow-v1'&&r.actualOwnerAuthorized===true&&r.productionChanged===true&&r.fixtureOnly===false&&r.atomicOneCommit===true&&r.independentPhysicalReadback===true&&r.sourceRecordsUnchanged===true&&r.allMessageGatesOff===true&&Array.isArray(r.reports)&&r.reports.length===FAMILIES.length);
 const reports=r.reports.map((x,i)=>{need(x.family===FAMILIES[i]&&Number.isSafeInteger(x.total)&&x.total>=0&&x.staged===x.total&&x.verified===x.total);return {family:x.family,total:x.total,staged:x.staged,verified:x.verified};});
 need(r.totalVerified===reports.reduce((n,x)=>n+x.verified,0)&&r.totalVerified>0&&r.totalVerified<=139);
 return {type:'verified-v1',totalVerified:r.totalVerified,reports,atomicOneCommit:true,independentPhysicalReadback:true,sourceRecordsUnchanged:true,allMessageGatesOff:true};
}
function createChannel(input,output,{requestTimeoutMs=15000,replyTimeoutMs=12000,operationTimeoutMs=600000}={}){
 let pending=null,dead=false,terminal=false,index=0,started=false,request=null;
 const deadline=Date.now()+operationTimeoutMs;
 function abort(){
  dead=true;
  if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.buffer.fill(0);p.reject(refused());}
 }
 function consume(chunk){
  const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
  try{
   if(dead||terminal||!pending){abort();return;}
   const p=pending,nl=bytes.indexOf(10);need(nl<0||nl===bytes.length-1);
   const len=nl<0?bytes.length:nl;need(p.used+len<=p.limit);
   bytes.copy(p.buffer,p.used,0,len);p.used+=len;
   if(nl<0)return;
   need(p.used>0);pending=null;clearTimeout(p.timer);
   try{const raw=decoder.decode(p.buffer.subarray(0,p.used));const parsed=JSON.parse(raw);
    // Canonical JSON serialization rejects duplicate member names and
    // ambiguous alternate encodings without logging any raw frame bytes.
    need(canonicalFrame(parsed)===raw);p.resolve(parsed);
   }catch(_){dead=true;p.reject(refused());}finally{p.buffer.fill(0);}
  }catch(_){abort();}finally{bytes.fill(0);}
 }
 input.on('data',consume);input.on('end',abort);input.on('error',abort);
 output.on('error',abort);
 function read(limit,ms){
  need(!dead&&!terminal&&!pending&&Date.now()<deadline);
  return new Promise((resolve,reject)=>{const timer=setTimeout(abort,Math.min(ms,deadline-Date.now()));pending={limit,used:0,buffer:Buffer.alloc(limit),resolve,reject,timer};});
 }
 async function send(x){
  need(!terminal);const bytes=Buffer.from(canonicalFrame(x)+'\n');need(bytes.length<=MAX_OUTPUT);
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(refused()),replyTimeoutMs);output.write(bytes,e=>{clearTimeout(timer);e?reject(refused()):resolve();});});
 }
 return Object.freeze({
  async readRequest(){need(!started);started=true;request=validateRequest(await read(MAX_REQUEST,requestTimeoutMs));return request;},
  async challenge(x){
   need(started&&request&&!dead&&index<PHASES.length);const phase=PHASES[index];validateChallenge(x,phase);
   const wait=read(MAX_REPLY,replyTimeoutMs);wait.catch(()=>{});try{await send({type:'fence-challenge-v1',challenge:x});const reply=validateReply(await wait,phase,x.nonce);index++;return reply;}catch(_){abort();await wait.catch(()=>{});throw refused();}
  },
  async verified(r){need(!dead&&index===PHASES.length&&Date.now()<deadline);await send(receipt(r));terminal=true;},
  async failed(code){if(terminal)return;abort();await send({type:'refused-v1',code});terminal=true;},
  dispose(){abort();input.removeListener('data',consume);input.removeListener('end',abort);input.removeListener('error',abort);output.removeListener('error',abort);if(request){request.databasePassword.fill(0);for(const k of Object.keys(request.env))request.env[k]=null;request=null;}input.pause?.();}
 });
}
module.exports=Object.freeze({createChannel});

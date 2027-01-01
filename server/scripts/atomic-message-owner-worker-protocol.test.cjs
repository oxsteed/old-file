'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{PassThrough}=require('node:stream'),{once}=require('node:events'),{spawn}=require('node:child_process'),path=require('node:path');
const {createChannel}=require('./atomicMessageOwnerWorkerProtocol.cjs');
const families=['messages','message_edit_history','scheduled_messages','message_notification_outbox','guest_profile_chat_inbound','chat_message_queue','guest_profile_chat_messages','notifications','restaurant_support_case_messages','msg_support_transcripts'];
const phases=['reserve','connected','locked','precommit','readback-connected','readback-verified'];
const H='a'.repeat(64),envelope={body:'{}',signature:'a'.repeat(86)+'=='};
function request(){return {type:'request-v1',approval:envelope,expectedCensus:Object.fromEntries(families.map(f=>[f,{sourceRows:1,shadowRows:0,sourceBytes:1,sourceDigest:H}])),env:{ENCRYPTION_KEY:'b'.repeat(64),OXSTEED_KEK:'c'.repeat(64),OXSTEED_DEK_KEYRING:'synthetic-private-ring'},expectedMessagingKeyId:'messaging-synthetic',databasePasswordBase64:Buffer.from('synthetic-private-password').toString('base64')};}
function challenge(phase){return {contract:'atomic-message-fence-v1',intent:H,phase,nonce:H,physical:phase==='reserve'?null:{clusterId:'1',databaseOid:'2',pid:123,otherClients:0,address:'10.1.2.3',port:5432,postmasterStartedAt:'2026-01-01T00:00:00.000000Z',tlsVerified:true,tlsVersion:'TLSv1.3'},targetSha256:H,hostBinding:{profile:'synthetic',containerId:H,networkId:H,publishedPorts:[],hostFenceSha256:H},leases:['synthetic-fence']};}
function write(stream,value){stream.write(Buffer.from(JSON.stringify(value)+'\n'));}
function pair(t,opts){const input=new PassThrough(),output=new PassThrough(),c=createChannel(input,output,opts);t.after(()=>{c.dispose();input.destroy();output.destroy();});return {input,output,c};}
function nextOutput(output){return once(output,'data').then(([data])=>JSON.parse(data.toString('utf8')));}
test('one secret frame, exact six challenges, bounded sanitized receipt and in-memory cleanup',async t=>{
 const {input,output,c}=pair(t);const r=c.readRequest(),first=Buffer.from(JSON.stringify(request())+'\n');input.write(first.subarray(0,20));input.write(first.subarray(20));const config=await r;assert(first.every(b=>b===0));assert.equal(config.databasePassword.toString(),'synthetic-private-password');
 for(const phase of phases){const emitted=nextOutput(output),p=c.challenge(challenge(phase)),frame=await emitted;assert.equal(frame.type,'fence-challenge-v1');assert.equal(frame.challenge.phase,phase);write(input,{type:'fence-reply-v1',phase,nonce:H,reply:envelope});assert.deepEqual(await p,envelope);}
 const emitted=nextOutput(output);await c.verified({contract:'atomic-message-shadow-v1',actualOwnerAuthorized:true,productionChanged:true,fixtureOnly:false,atomicOneCommit:true,independentPhysicalReadback:true,sourceRecordsUnchanged:true,allMessageGatesOff:true,totalVerified:10,reports:families.map(f=>({family:f,total:1,staged:1,verified:1}))});const result=await emitted;assert.equal(result.type,'verified-v1');assert.equal(result.totalVerified,10);assert(!JSON.stringify(result).includes('synthetic-private'));
 c.dispose();assert(config.databasePassword.every(b=>b===0));assert.equal(config.env.OXSTEED_DEK_KEYRING,null);
});
test('refuses duplicate key, extra frame, invalid UTF8, oversize, extra fields and initial timeout',async t=>{
 for(const [name,data] of [['duplicate',Buffer.from('{"type":"request-v1","type":"request-v1"}\n')],['pipeline',Buffer.from(JSON.stringify(request())+'\n{}\n')],['invalid UTF8',Buffer.from([0xff,10])],['oversize',Buffer.alloc(1024*1024+1,0x61)],['extra',Buffer.from(JSON.stringify({...request(),extra:true})+'\n')]])await t.test(name,async t=>{const {input,c}=pair(t);const p=c.readRequest();input.write(data);await assert.rejects(p,{code:'atomic_owner_worker_protocol_refused'});assert(data.every(b=>b===0));});
 const {c}=pair(t,{requestTimeoutMs:20});await assert.rejects(c.readRequest(),{code:'atomic_owner_worker_protocol_refused'});
});
test('refuses incorrect phase/nonce, unsolicited reply, EOF and response timeout',async t=>{
 for(const mode of ['phase','nonce','unsolicited','eof','timeout'])await t.test(mode,async t=>{
  const {input,output,c}=pair(t,{replyTimeoutMs:30});const initial=c.readRequest();write(input,request());await initial;
  if(mode==='unsolicited'){write(input,{type:'fence-reply-v1',phase:'reserve',nonce:H,reply:envelope});await assert.rejects(c.challenge(challenge('reserve')));return;}
  const emitted=nextOutput(output),p=c.challenge(challenge('reserve'));await emitted;
  if(mode==='eof')input.end();else if(mode!=='timeout')write(input,{type:'fence-reply-v1',phase:mode==='phase'?'locked':'reserve',nonce:mode==='nonce'?'b'.repeat(64):H,reply:envelope});
  await assert.rejects(p,{code:'atomic_owner_worker_protocol_refused'});
 });
});
test('actual worker refuses test-mode/flags without touching DB or echoing supplied config',async()=>{
 const executable=path.join(__dirname,'runPrivateAtomicMessageOwnerWorker.cjs');
 const cases=[{args:[executable],mode:'test'},{args:[executable,'--fixture'],mode:'production'}];if(process.getuid()!==0)cases.push({args:[executable],mode:'production'});
 for(const {args,mode} of cases){
  const p=spawn(process.execPath,args,{env:{PATH:process.env.PATH,NODE_ENV:mode},stdio:['pipe','pipe','pipe']});let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);const closed=once(p,'close');p.stdin.end(JSON.stringify(request())+'\n');const [code]=await closed;
  assert.equal(code,1);assert.equal(err,'');assert.deepEqual(JSON.parse(out),{type:'refused-v1',code:'atomic_owner_worker_protocol_refused'});assert(!out.includes('synthetic-private'));
 }
});

test('private worker refuses a connected challenge without verified TLS 1.2 or 1.3',async t=>{
 for(const change of [{tlsVerified:false},{tlsVersion:'TLSv1.1'}])await t.test(JSON.stringify(change),async t=>{
  const {input,output,c}=pair(t);const initial=c.readRequest();write(input,request());await initial;
  // Reserve must succeed before the connected challenge.
  const emission=nextOutput(output),pending=c.challenge(challenge('reserve'));await emission;write(input,{type:'fence-reply-v1',phase:'reserve',nonce:H,reply:envelope});await pending;
  const next=challenge('connected');next.physical={...next.physical,...change};
  await assert.rejects(c.challenge(next),{code:'atomic_owner_worker_protocol_refused'});
 });
});

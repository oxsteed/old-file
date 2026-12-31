'use strict';
// Private owner-only entry. Trust is installed outside the repository by a
// separately authorized operator; no HTTP/CLI/flag can install it.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const POLICY='/etc/oxsteed/atomic-message-owner/policy.json';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const HEX=/^[a-f0-9]{64}$/;
function fail(){throw Object.assign(Error('Atomic message owner authority refused'),{code:'atomic_message_owner_refused'});}
function need(x){if(!x)fail();}
function exact(x,ks){need(x&&[Object.prototype,null].includes(Object.getPrototypeOf(x))&&Reflect.ownKeys(x).length===ks.length&&ks.every(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return d?.enumerable&&Object.hasOwn(d,'value');}));return x;}
function canonical(x){if(x===null||typeof x==='string'||typeof x==='boolean'||Number.isSafeInteger(x))return JSON.stringify(x);if(Array.isArray(x))return '['+x.map(canonical).join(',')+']';need(x&&[Object.prototype,null].includes(Object.getPrototypeOf(x)));return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';}
function signed(envelope,key){
 exact(envelope,['body','signature']);need(typeof envelope.body==='string'&&envelope.body.length<131072&&typeof envelope.signature==='string'&&/^[A-Za-z0-9+/]{86}==$/.test(envelope.signature));
 const pub=crypto.createPublicKey(key);need(pub.asymmetricKeyType==='ed25519');
 need(crypto.verify(null,Buffer.from(envelope.body),pub,Buffer.from(envelope.signature,'base64')));
 const body=JSON.parse(envelope.body);need(canonical(body)===envelope.body);return body;
}
const POLICY_FIELDS=['sourceSha','backupSha256','keyringSha256','purpose','messagingKeyId','scope','target','leases','ownerPublicKey','fencePublicKey','journalDirectory','questionSha256','answerSha256','maxRows','coreSha256','adapterSha256'];
function validatePolicy(p){
 exact(p,POLICY_FIELDS);need(/^[a-f0-9]{40}$/.test(p.sourceSha)&&[p.backupSha256,p.keyringSha256,p.questionSha256,p.answerSha256,p.coreSha256,p.adapterSha256].every(x=>HEX.test(x))&&p.purpose==='messaging'&&p.maxRows===139&&typeof p.messagingKeyId==='string'&&!p.messagingKeyId.includes('bootstrap'));
 need(Array.isArray(p.leases)&&p.leases.length>0&&p.leases.every(x=>typeof x==='string'&&/^[a-z0-9_-]{1,70}$/.test(x))&&new Set(p.leases).size===p.leases.length);
 const a=crypto.createPublicKey(p.ownerPublicKey),b=crypto.createPublicKey(p.fencePublicKey);need(a.asymmetricKeyType==='ed25519'&&b.asymmetricKeyType==='ed25519'&&!a.export({type:'spki',format:'der'}).equals(b.export({type:'spki',format:'der'})));
 exact(p.scope,['databaseName','roleName','dataDirectory','schemaMigrationCount','migrationCatalogSha256']);need(/^[A-Za-z0-9_]{1,63}$/.test(p.scope.databaseName)&&/^[A-Za-z0-9_]{1,63}$/.test(p.scope.roleName)&&path.isAbsolute(p.scope.dataDirectory)&&Number.isSafeInteger(p.scope.schemaMigrationCount)&&p.scope.schemaMigrationCount>0&&p.scope.schemaMigrationCount<=10000&&HEX.test(p.scope.migrationCatalogSha256));
 exact(p.target,['clusterId','databaseOid','host','port']);need(/^\d+$/.test(p.target.clusterId)&&/^\d+$/.test(p.target.databaseOid)&&path.isAbsolute(p.target.host)&&Number.isInteger(p.target.port)&&p.target.port>0&&p.target.port<=65535);
 return p;
}
function readInstalled(){
 need(process.getuid()===0&&process.env.NODE_ENV!=='test'&&!Object.keys(process.env).some(k=>/^PG/.test(k)));
 // Root-owned, no symlink or writable ancestor; no caller policy path.
 for(const dir of ['/etc','/etc/oxsteed','/etc/oxsteed/atomic-message-owner']){
  const st=fs.lstatSync(dir);need(st.isDirectory()&&st.uid===0&&(st.mode&0o022)===0&&fs.realpathSync(dir)===dir);
 }
 const fd=fs.openSync(POLICY,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{const st=fs.fstatSync(fd);need(st.uid===0&&st.isFile()&&st.nlink===1&&(st.mode&0o777)===0o400&&st.size<131072);return validatePolicy(JSON.parse(fs.readFileSync(fd,'utf8')));}finally{fs.closeSync(fd);}
}
function approved(input,p,synthetic){
 exact(input,['approval','challengeFence','expectedCensus','env','expectedMessagingKeyId']);
 const body=signed(input.approval,p.ownerPublicKey);
 exact(body,['contract','sourceSha','backupSha256','keyringSha256','purposes','messagingKeyId','censusSha256','maxRows','totalRows','questionSha256','answerSha256','nonce','issuedAt','expiresAt','scopeSha256','targetSha256','policySha256']);
 const now=Date.now(),total=Object.values(input.expectedCensus).reduce((sum,f)=>sum+f.sourceRows,0);
 need(body.contract==='atomic-message-owner-v1'&&body.sourceSha===p.sourceSha&&body.backupSha256===p.backupSha256&&body.keyringSha256===p.keyringSha256&&sha(input.env.OXSTEED_DEK_KEYRING)===p.keyringSha256&&canonical(body.purposes)==='["messaging"]'&&body.messagingKeyId===p.messagingKeyId&&input.expectedMessagingKeyId===p.messagingKeyId&&body.censusSha256===sha(canonical(input.expectedCensus))&&body.maxRows===p.maxRows&&body.totalRows===total&&Number.isSafeInteger(total)&&total>0&&total<=p.maxRows&&body.questionSha256===p.questionSha256&&body.answerSha256===p.answerSha256&&HEX.test(body.nonce)&&Number.isSafeInteger(body.issuedAt)&&Number.isSafeInteger(body.expiresAt)&&body.issuedAt<=now&&body.expiresAt>now&&body.expiresAt-body.issuedAt<=600000&&body.scopeSha256===sha(canonical(p.scope))&&body.targetSha256===sha(canonical(p.target))&&body.policySha256===sha(canonical(p)));
 const intent=sha(input.approval.body);
 let leaseId=null;
 return Object.freeze({scope:p.scope,intent,synthetic,check:async(phase,c)=>{
  need(Date.now()<body.expiresAt);
  let physical=null;
  if(c){
   const {rows:[r]}=await c.query(`SELECT (pg_control_system()).system_identifier::text cluster_id,(SELECT oid::text FROM pg_database WHERE datname=current_database()) db_oid,pg_backend_pid() pid,(SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend') other_clients`);
   need(r.cluster_id===p.target.clusterId&&r.db_oid===p.target.databaseOid&&r.other_clients===0&&Number.isInteger(r.pid));physical={clusterId:r.cluster_id,databaseOid:r.db_oid,pid:r.pid,otherClients:r.other_clients};
  }
  const challenge={contract:'atomic-message-fence-v1',intent,phase,nonce:crypto.randomBytes(32).toString('hex'),physical,targetSha256:body.targetSha256,leases:p.leases};
  const response=signed(await input.challengeFence(Object.freeze(challenge)),p.fencePublicKey);
  exact(response,['challengeSha256','leaseId','heldLeases','writersAbsent','issuedAt','expiresAt']);
  const t=Date.now();need(response.challengeSha256===sha(canonical(challenge))&&HEX.test(response.leaseId)&&(!leaseId||response.leaseId===leaseId)&&canonical(response.heldLeases)===canonical(p.leases)&&response.writersAbsent===true&&Number.isSafeInteger(response.issuedAt)&&Number.isSafeInteger(response.expiresAt)&&response.issuedAt<=t&&response.expiresAt>t&&response.expiresAt-response.issuedAt<=30000&&response.expiresAt<=body.expiresAt);
  leaseId=response.leaseId;
 }});
}
async function runInstalled(input,core){
 let pool;try{
  const p=readInstalled();need(sha(fs.readFileSync(__filename))===p.adapterSha256&&sha(fs.readFileSync(require.resolve('./atomicMessageShadowBackfill.cjs')))===p.coreSha256);const a=approved(input,p,false);
  // Socket only; local trust and peer-auth configuration independently
  // installed by the operator. Never accept caller connection options.
  need(fs.realpathSync(p.target.host)===p.target.host&&fs.realpathSync(p.scope.dataDirectory)===p.scope.dataDirectory);
  const {Pool}=require('pg');pool=new Pool({host:p.target.host,port:p.target.port,user:p.scope.roleName,database:p.scope.databaseName,password:'',ssl:false,max:1,connectionTimeoutMillis:3000});
  return await core({pool,scope:p.scope,expectedCensus:input.expectedCensus,env:input.env,expectedMessagingKeyId:input.expectedMessagingKeyId,journalDirectory:p.journalDirectory},a);
 }catch(e){if(e?.code?.startsWith('atomic_message_shadow_'))throw e;fail();}finally{if(pool)await pool.end();}
}
async function runSynthetic(input,policy,core,fixtureScope,verifyPoolTarget){
 // Separate explicit fixture API; never a live fallback. Any provided
 // synthetic signer is confined to exact disposable PostgreSQL path.
 const {pool,...request}=input;const p=validatePolicy(policy);fixtureScope(p.scope);verifyPoolTarget(pool,p.scope);
 need(path.dirname(p.journalDirectory)===path.dirname(p.scope.dataDirectory)&&path.basename(p.journalDirectory)==='journal'&&p.target.host===pool.options.host&&p.target.port===pool.options.port);
 const a=approved(request,p,true);
 return core({pool,scope:p.scope,expectedCensus:request.expectedCensus,env:request.env,expectedMessagingKeyId:request.expectedMessagingKeyId,journalDirectory:p.journalDirectory},a);
}
module.exports=Object.freeze({runInstalled,runSynthetic});

'use strict';
// Private owner-only entry. Trust is installed outside the repository by a
// separately authorized operator; no HTTP/CLI/flag can install it.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),net=require('node:net'),tls=require('node:tls');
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
function privateIPv4(host){
 if(typeof host!=='string'||net.isIP(host)!==4)return false;
 const a=host.split('.').map(Number);
 return a[0]===10||(a[0]===172&&a[1]>=16&&a[1]<=31)||(a[0]===192&&a[1]===168);
}
function validateTls(t,host){
 exact(t,['caPem','caSha256','serverName']);
 need(typeof t.caPem==='string'&&Buffer.byteLength(t.caPem)<=65536&&HEX.test(t.caSha256)&&sha(t.caPem)===t.caSha256
   &&/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\r?\n?$/.test(t.caPem));
 const ca=new crypto.X509Certificate(t.caPem);need(ca.ca===true);
 const name=t.serverName;
 need(typeof name==='string'&&name.length<=253&&(net.isIP(name)?name===host:
   /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/.test(name)));
}
function verifyPeer(name,cert){
 try{
  if(tls.checkServerIdentity(name,cert))return Error('Atomic TLS identity refused');
  const x=new crypto.X509Certificate(cert.raw);
  const matched=net.isIP(name)?x.checkIP(name):x.checkHost(name,{subject:'never',wildcards:false,partialWildcards:false,multiLabelWildcards:false,singleLabelSubdomains:false});
  return matched?.toLowerCase()===name.toLowerCase()?undefined:Error('Atomic TLS identity refused');
 }catch{return Error('Atomic TLS identity refused');}
}
function validatePolicy(p,synthetic=false){
 exact(p,POLICY_FIELDS);need(/^[a-f0-9]{40}$/.test(p.sourceSha)&&[p.backupSha256,p.keyringSha256,p.questionSha256,p.answerSha256,p.coreSha256,p.adapterSha256].every(x=>HEX.test(x))&&p.purpose==='messaging'&&p.maxRows===139&&typeof p.messagingKeyId==='string'&&!p.messagingKeyId.includes('bootstrap'));
 need(Array.isArray(p.leases)&&p.leases.length>0&&p.leases.every(x=>typeof x==='string'&&/^[a-z0-9_-]{1,70}$/.test(x))&&new Set(p.leases).size===p.leases.length);
 const a=crypto.createPublicKey(p.ownerPublicKey),b=crypto.createPublicKey(p.fencePublicKey);need(a.asymmetricKeyType==='ed25519'&&b.asymmetricKeyType==='ed25519'&&!a.export({type:'spki',format:'der'}).equals(b.export({type:'spki',format:'der'})));
 exact(p.scope,['databaseName','roleName','dataDirectory','schemaMigrationCount','migrationCatalogSha256']);need(/^[A-Za-z0-9_]{1,63}$/.test(p.scope.databaseName)&&/^[A-Za-z0-9_]{1,63}$/.test(p.scope.roleName)&&path.isAbsolute(p.scope.dataDirectory)&&Number.isSafeInteger(p.scope.schemaMigrationCount)&&p.scope.schemaMigrationCount>0&&p.scope.schemaMigrationCount<=10000&&HEX.test(p.scope.migrationCatalogSha256));
 exact(p.target,['clusterId','databaseOid','host','port','transport','postmasterStartedAt','hostBinding','tls','socketAuth']);
 need(/^\d+$/.test(p.target.clusterId)&&/^\d+$/.test(p.target.databaseOid)&&Number.isInteger(p.target.port)&&p.target.port>0&&p.target.port<=65535&&typeof p.target.postmasterStartedAt==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(p.target.postmasterStartedAt));
 if(p.target.transport==='socket'){
  need(path.isAbsolute(p.target.host)&&p.target.hostBinding===null&&p.target.tls===null);
  if(synthetic)need(p.target.socketAuth===null);
  else{
   const a=exact(p.target.socketAuth,['method','roleName','peerUid','socketOwnerUid','endpointDev','endpointIno','proofSha256']);
   need(a.method==='peer'&&a.roleName===p.scope.roleName&&a.peerUid===0&&Number.isSafeInteger(a.socketOwnerUid)&&a.socketOwnerUid>=0
     &&/^\d+$/.test(a.endpointDev)&&/^\d+$/.test(a.endpointIno)&&HEX.test(a.proofSha256));
  }
 }
 else if(p.target.transport==='private-docker-tls'&&!synthetic){
  need(privateIPv4(p.target.host)&&p.target.socketAuth===null);validateTls(p.target.tls,p.target.host);exact(p.target.hostBinding,['profile','containerId','networkId','publishedPorts','hostFenceSha256']);
  need(/^[A-Za-z0-9_-]{1,64}$/.test(p.target.hostBinding.profile)&&HEX.test(p.target.hostBinding.containerId)&&HEX.test(p.target.hostBinding.networkId)&&Array.isArray(p.target.hostBinding.publishedPorts)&&p.target.hostBinding.publishedPorts.length===0&&HEX.test(p.target.hostBinding.hostFenceSha256));
 }else if(p.target.transport==='synthetic-loopback-tls'&&synthetic){need(p.target.host==='127.0.0.1'&&p.target.hostBinding===null&&p.target.socketAuth===null);validateTls(p.target.tls,p.target.host);}
 else fail();
 return p;
}
function readInstalled(){
 need(process.getuid()===0&&process.env.NODE_ENV!=='test'&&!Object.keys(process.env).some(k=>/^PG/.test(k)||['NODE_TLS_REJECT_UNAUTHORIZED','NODE_EXTRA_CA_CERTS','SSL_CERT_FILE','SSL_CERT_DIR'].includes(k)));
 // Root-owned, no symlink or writable ancestor; no caller policy path.
 for(const dir of ['/etc','/etc/oxsteed','/etc/oxsteed/atomic-message-owner']){
  const st=fs.lstatSync(dir);need(st.isDirectory()&&st.uid===0&&(st.mode&0o022)===0&&fs.realpathSync(dir)===dir);
 }
 const fd=fs.openSync(POLICY,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{const st=fs.fstatSync(fd);need(st.uid===0&&st.isFile()&&st.nlink===1&&(st.mode&0o777)===0o400&&st.size<131072);return validatePolicy(JSON.parse(fs.readFileSync(fd,'utf8')));}finally{fs.closeSync(fd);}
}
function approved(input,p,synthetic){
 exact(input,['approval','challengeFence','expectedCensus','env','expectedMessagingKeyId','databasePassword']);
 const body=signed(input.approval,p.ownerPublicKey);
 exact(body,['contract','sourceSha','backupSha256','keyringSha256','purposes','messagingKeyId','censusSha256','maxRows','totalRows','questionSha256','answerSha256','nonce','issuedAt','expiresAt','scopeSha256','targetSha256','policySha256']);
 const now=Date.now(),total=Object.values(input.expectedCensus).reduce((sum,f)=>sum+f.sourceRows,0);
 need(body.contract==='atomic-message-owner-v1'&&body.sourceSha===p.sourceSha&&body.backupSha256===p.backupSha256&&body.keyringSha256===p.keyringSha256&&sha(input.env.OXSTEED_DEK_KEYRING)===p.keyringSha256&&canonical(body.purposes)==='["messaging"]'&&body.messagingKeyId===p.messagingKeyId&&input.expectedMessagingKeyId===p.messagingKeyId&&body.censusSha256===sha(canonical(input.expectedCensus))&&body.maxRows===p.maxRows&&body.totalRows===total&&Number.isSafeInteger(total)&&total>0&&total<=p.maxRows&&body.questionSha256===p.questionSha256&&body.answerSha256===p.answerSha256&&HEX.test(body.nonce)&&Number.isSafeInteger(body.issuedAt)&&Number.isSafeInteger(body.expiresAt)&&body.issuedAt<=now&&body.expiresAt>now&&body.expiresAt-body.issuedAt<=600000&&body.scopeSha256===sha(canonical(p.scope))&&body.targetSha256===sha(canonical(p.target))&&body.policySha256===sha(canonical(p)));
 const intent=sha(input.approval.body);
 let leaseId=null;
 return Object.freeze({scope:p.scope,target:p.target,intent,synthetic,check:async(phase,c)=>{
  need(Date.now()<body.expiresAt);
  let physical=null;
  if(c){
   await c.query('SELECT pg_stat_clear_snapshot()');
   const {rows:[r]}=await c.query(`SELECT (pg_control_system()).system_identifier::text cluster_id,(SELECT oid::text FROM pg_database WHERE datname=current_database()) db_oid,pg_backend_pid() pid,host(inet_server_addr()) addr,inet_server_port() port,(SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid()) tls_in_use,(SELECT version FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid()) tls_version,current_setting('data_directory') datadir,current_database() db,current_user role,session_user login,to_char(pg_postmaster_start_time() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') started,(SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend') other_clients`);
   need(r.cluster_id===p.target.clusterId&&r.db_oid===p.target.databaseOid&&r.other_clients===0&&Number.isInteger(r.pid)&&r.datadir===p.scope.dataDirectory&&r.db===p.scope.databaseName&&r.role===p.scope.roleName&&r.login===p.scope.roleName&&r.started===p.target.postmasterStartedAt&&(p.target.transport==='socket'?r.addr===null&&r.port===null&&r.tls_in_use===false&&r.tls_version===null:r.addr===p.target.host&&r.port===p.target.port&&r.tls_in_use===true&&['TLSv1.2','TLSv1.3'].includes(r.tls_version)));physical={clusterId:r.cluster_id,databaseOid:r.db_oid,pid:r.pid,otherClients:r.other_clients,address:r.addr,port:r.port,postmasterStartedAt:r.started,tlsVerified:r.tls_in_use,tlsVersion:r.tls_version};
  }
  const challenge={contract:'atomic-message-fence-v1',intent,phase,nonce:crypto.randomBytes(32).toString('hex'),physical,targetSha256:body.targetSha256,hostBinding:p.target.hostBinding??p.target.socketAuth,leases:p.leases};
  const response=signed(await input.challengeFence(Object.freeze(challenge)),p.fencePublicKey);
  exact(response,['challengeSha256','leaseId','heldLeases','writersAbsent','issuedAt','expiresAt','hostFenceSha256']);
  const t=Date.now();need(response.challengeSha256===sha(canonical(challenge))&&HEX.test(response.leaseId)&&(!leaseId||response.leaseId===leaseId)&&canonical(response.heldLeases)===canonical(p.leases)&&response.writersAbsent===true&&response.hostFenceSha256===(p.target.hostBinding?.hostFenceSha256??p.target.socketAuth?.proofSha256??null)&&Number.isSafeInteger(response.issuedAt)&&Number.isSafeInteger(response.expiresAt)&&response.issuedAt<=t&&response.expiresAt>t&&response.expiresAt-response.issuedAt<=30000&&response.expiresAt<=body.expiresAt);
  leaseId=response.leaseId;
 }});
}
function makePool(p,password){
 // Password only from private memory; no DSN/env, no caller target. The
 // dedicated executor may read it once from a private stdin pipe.
 const socket=p.target.transport==='socket';
 if(socket){
  need(password===null&&fs.realpathSync(p.target.host)===p.target.host&&fs.realpathSync(p.scope.dataDirectory)===p.scope.dataDirectory);
  const directory=fs.lstatSync(p.target.host),data=fs.lstatSync(p.scope.dataDirectory);
  const endpointPath=path.join(p.target.host,'.s.PGSQL.'+p.target.port),endpoint=fs.lstatSync(endpointPath);
  // Explicit private Unix socket only. Same PG owner, no group/world
  // access, no symlink; the independent fence also proves no listeners.
  need(directory.isDirectory()&&data.isDirectory()&&endpoint.isSocket()&&directory.uid===data.uid&&endpoint.uid===data.uid
    &&(directory.mode&0o077)===0&&(data.mode&0o077)===0&&(endpoint.mode&0o077)===0);
  if(p.target.socketAuth){
   const a=p.target.socketAuth,identity=fs.lstatSync(endpointPath,{bigint:true});
   need(process.getuid()===a.peerUid&&endpoint.uid===a.socketOwnerUid&&identity.dev.toString()===a.endpointDev&&identity.ino.toString()===a.endpointIno);
  }
 }
 else need(Buffer.isBuffer(password)&&password.length>0&&password.length<=1024&&!password.includes(0)&&Buffer.from(password.toString('utf8')).equals(password));
 const {Pool,Client}=require('pg');
 let ClientClass=Client,ssl=false;
 if(!socket){
  // This guarded subclass is tied to the reviewed lockfile driver version.
  // Never send a password to cleartext/MD5 requests, or accept trust auth.
  need(require('pg/package.json').version==='8.20.0');
  const expected=p.target.tls.serverName;
  ssl={ca:p.target.tls.caPem,rejectUnauthorized:true,minVersion:'TLSv1.2',
    ...(!net.isIP(expected)?{servername:expected}:{}),
    checkServerIdentity:(_ignored,cert)=>verifyPeer(expected,cert)};
  ClientClass=class ScramOnlyClient extends Client{
   #verifiedScram=false;
   #rejectAuth(){this.connection.emit('error',Error('Atomic TCP authentication refused'));this.connection.stream.destroy();}
   #secure(){const stream=this.connection.stream;return stream?.encrypted===true&&stream.authorized===true&&['TLSv1.2','TLSv1.3'].includes(stream.getProtocol())&&!verifyPeer(expected,stream.getPeerCertificate());}
   _handleAuthSASL(msg){if(!this.#secure()||!msg.mechanisms.includes('SCRAM-SHA-256-PLUS')){this.#rejectAuth();return;}super._handleAuthSASL(msg);}
   _handleAuthSASLContinue(msg){if(!this.#secure()||this.saslSession?.mechanism!=='SCRAM-SHA-256-PLUS'){this.#rejectAuth();return;}return super._handleAuthSASLContinue(msg);}
   _handleAuthCleartextPassword(){this.#rejectAuth();}
   _handleAuthMD5Password(){this.#rejectAuth();}
   _handleAuthSASLFinal(msg){const begun=this.saslSession?.mechanism==='SCRAM-SHA-256-PLUS';super._handleAuthSASLFinal(msg);this.#verifiedScram=begun&&this.#secure()&&this.saslSession===null&&!this._connectionError;}
   _handleReadyForQuery(msg){if(this._connecting&&(!this.#verifiedScram||!this.#secure())){this.#rejectAuth();return;}super._handleReadyForQuery(msg);}
  };
 }
 return new Pool({Client:ClientClass,host:p.target.host,port:p.target.port,user:p.scope.roleName,database:p.scope.databaseName,password:socket?'':()=>password.toString('utf8'),ssl,enableChannelBinding:!socket,max:1,connectionTimeoutMillis:3000});
}
async function runInstalled(input,core){
 let pool;try{
  const p=readInstalled();need(sha(fs.readFileSync(__filename))===p.adapterSha256&&sha(fs.readFileSync(require.resolve('./atomicMessageShadowBackfill.cjs')))===p.coreSha256);const a=approved(input,p,false);
  pool=makePool(p,input.databasePassword);
  return await core({pool,scope:p.scope,expectedCensus:input.expectedCensus,env:input.env,expectedMessagingKeyId:input.expectedMessagingKeyId,journalDirectory:p.journalDirectory},a);
 }catch(e){if(e?.code?.startsWith('atomic_message_shadow_'))throw e;fail();}finally{if(pool)await pool.end();}
}
async function runSynthetic(input,policy,core,fixtureScope,verifyPoolTarget){
 // Separate explicit fixture API; never a live fallback. Any provided
 // synthetic signer is confined to exact disposable PostgreSQL path.
 const {pool,...request}=input;const p=validatePolicy(policy,true);fixtureScope(p.scope);
 if(p.target.transport==='socket'){
  if(pool)verifyPoolTarget(pool,p.scope);
  else need(pool===null&&p.target.host===path.join(path.dirname(p.scope.dataDirectory),'socket')&&p.target.port>1024);
 }else need(pool===null);
 need(path.dirname(p.journalDirectory)===path.dirname(p.scope.dataDirectory)&&path.basename(p.journalDirectory)==='journal'&&(p.target.transport!=='socket'||!pool||(p.target.host===pool.options.host&&p.target.port===pool.options.port)));
 const a=approved(request,p,true);
 const actual=pool||makePool(p,request.databasePassword);try{return await core({pool:actual,scope:p.scope,expectedCensus:request.expectedCensus,env:request.env,expectedMessagingKeyId:request.expectedMessagingKeyId,journalDirectory:p.journalDirectory},a);}finally{if(!pool)await actual.end();}
}
module.exports=Object.freeze({runInstalled,runSynthetic});

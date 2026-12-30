'use strict';
// Native disposable loopback PostgreSQL fixture, no external provider or live DB.
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const {Pool}=require('pg'),{generateExplicitKeyring,keyringStatus}=require('../utils/encryptionKeyring');
const primary=require('../security/primaryMessageContentEncryption');
const root=process.argv[3],port=Number(process.argv[4]),pass=process.env.SYNTHETIC_FIXTURE_PASSWORD;
assert(process.argv.length===5&&process.argv[2]==='--native-message-census'&&process.env.NODE_ENV==='synthetic-owner-fixture'
 &&/^\/tmp\/oxsteed-message-census-native\.[A-Za-z0-9]+$/.test(root)&&Number.isInteger(port)&&port>=1024&&port<=65535&&/^[a-f0-9]{64}$/.test(pass));
assert(fs.lstatSync(root).isDirectory()&&!fs.lstatSync(root).isSymbolicLink()&&(fs.lstatSync(root).mode&0o077)===0);
const env={OXSTEED_KEK:'a'.repeat(64),OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:'a'.repeat(64),version:'messagefixture'})),ENCRYPTION_KEY:'b'.repeat(64)};
const marker=['00001_fixture.sql','applied','a'.repeat(64)],sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const expectedScope={databaseName:'primary_message_census_fixture',roleName:'synthetic_owner',schemaMigrationCount:1,migrationCatalogSha256:sha(JSON.stringify([marker]))};
const expectedMessagingKeyId=keyringStatus(env).activeKeyIds.messaging;
const pool=new Pool({host:'127.0.0.1',port,user:expectedScope.roleName,password:pass,database:expectedScope.databaseName,max:1,connectionTimeoutMillis:5000,statement_timeout:15000});
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
(async()=>{try{
 const {rows:[r]}=await pool.query(`SELECT current_database() db,current_user role,host(inet_server_addr()) addr,current_setting('data_directory') datadir,current_setting('server_version_num')::int version`);
 assert(r.db===expectedScope.databaseName&&r.role===expectedScope.roleName&&r.addr==='127.0.0.1'&&r.datadir===root+'/data'&&r.version>=160000&&r.version<170000);
 await pool.query(`CREATE TABLE public._migrations(filename text PRIMARY KEY,status text,checksum text);CREATE TABLE public.messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid,content text,message_type text,client_message_id uuid,deleted_at timestamptz);`);
 await pool.query('INSERT INTO public._migrations VALUES($1,$2,$3)',marker);
 await pool.query(fs.readFileSync(path.join(__dirname,'../migrations/20261227034000_primary_message_content_envelopes.sql'),'utf8'));
 const rows=[];for(let n=1;n<=7;n++){
  const row={id:id(n),conversation_id:id(9),sender_id:id(10),content:n===4?'x'.repeat(primary.MAX_BODY_BYTES+1):`private-fixture-body-${n}`,message_type:n===5?'invalid':'text',client_message_id:null};rows.push(row);
  await pool.query('INSERT INTO public.messages VALUES($1,$2,$3,$4,$5,$6,$7)',[row.id,row.conversation_id,row.sender_id,row.content,row.message_type,row.client_message_id,[2,3].includes(n)?new Date():null]);
  if([1,2,6,7].includes(n)){const other=n===6?rows[0]:n===7?{...row,content:'mismatching-fixture-text'}:row;await pool.query('INSERT INTO public.message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[row.id,primary.seal(other,env)]);}
 }
 const args={env,expectedScope,expectedMessagingKeyId,batchSize:2,maxRows:7};
 const result=await primary.censusPrimaryMessageBodies(pool,args);
 assert.deepEqual(result.counts,{total:7,deletedRows:2,envelopeRows:4,deletedWithEnvelope:1,missing:1,oversizeBody:1,invalidContextOrBody:1,invalidEnvelope:1,mismatchedBody:1,nonCurrentKey:0,verified:2});
 assert(result.readOnly&&result.scopeVerified&&result.censusComplete&&!result.stageChanged&&!result.readChanged&&!result.strictReadiness&&!result.globalSweep);
 assert(!JSON.stringify(result).includes('private-fixture-body')&&!JSON.stringify(result).includes(rows[0].id));
 for(const override of [{maxRows:6},{expectedMessagingKeyId:'wrong'},{expectedScope:{...expectedScope,migrationCatalogSha256:'0'.repeat(64)}}])await assert.rejects(primary.censusPrimaryMessageBodies(pool,{...args,...override}),{code:'primary_message_census_refused'});
 assert.equal((await pool.query('SELECT count(*)::int n FROM public.messages')).rows[0].n,7);
 assert.equal((await pool.query('SELECT count(*)::int n FROM public.message_content_envelopes')).rows[0].n,4);
 await pool.query("UPDATE public.messages SET content=content WHERE id=$1",[rows[0].id]);const later=await primary.censusPrimaryMessageBodies(pool,args);assert.equal(later.counts.missing,2);assert.equal(later.counts.verified,1);
 assert(!primary.STAGE_PRIMARY_MESSAGES&&!primary.READ_PRIMARY_MESSAGES);
 console.log('PASS native primary message count-only census: exact catalog/role, read-only, retained/deleted, missing/oversize/wrong AAD/mismatch, old-writer invalidation, bounded no payload; gates OFF');
 }finally{await pool.end();}})().catch(e=>{console.error('Native synthetic message census refused',e.code||e.name);process.exitCode=1;});

'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process'),{Client,Pool}=require('pg');
process.env.NODE_ENV='test';
const blocked=()=>{throw Error('runtime forbidden in synthetic proof')};
const dbPath=require.resolve('../db');
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{query:blocked,connect:blocked}};
const ownerPath=require.resolve('../security/primaryMessageMissingOnlyMaintenance');
const productionOwner=require(ownerPath);
const primary=require('../security/primaryMessageContentEncryption'),keyring=require('../utils/encryptionKeyring');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const KEK='91'.repeat(32),legacy='92'.repeat(32);
const keys=keyring.generateExplicitKeyring({newKekHex:KEK,version:'missingfixture'});
const historicalKeys=keyring.generateExplicitKeyring({newKekHex:KEK,version:'missingold'});
const historicalEnv={ENCRYPTION_KEY:legacy,OXSTEED_KEK:KEK,OXSTEED_DEK_KEYRING:JSON.stringify(historicalKeys)};
const env={ENCRYPTION_KEY:legacy,OXSTEED_KEK:KEK,OXSTEED_DEK_KEYRING:JSON.stringify([...historicalKeys.map(k=>({...k,status:'retired'})),...keys])};
const expectedMessagingKeyId=keyring.keyringStatus(env).activeKeyIds.messaging;
const migration=['024_create_messaging_tables.sql','091_message_edit_delete.sql','298_message_attachments.sql','540_message_idempotency.sql','20261227034000_primary_message_content_envelopes.sql'];
const marker=['00001_fixture.sql','applied','a'.repeat(64)];
test('actual hard-off owner module refuses before any database connection',async()=>{
 assert(!primary.STAGE_PRIMARY_MESSAGES&&!primary.READ_PRIMARY_MESSAGES&&!primary.PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2);
 assert.equal(productionOwner.PRIMARY_MESSAGE_MISSING_ONLY_OWNER_APPROVED,false);
 await assert.rejects(productionOwner.ownerMissingOnlyPrimaryMessageCopies({connect:blocked},null),{code:'primary_message_missing_only_disabled'});
});
test('isolated exact owner-only missing copy native rehearsal',async()=>{
 // Test-only in-memory clone of exact reviewed module. Never alter the
 // loaded production export, require cache, files, or runtime gates.
 const Module=require('node:module');
 const source=fs.readFileSync(ownerPath,'utf8');
 const literal='const PRIMARY_MESSAGE_MISSING_ONLY_OWNER_APPROVED = false;';
 assert.equal(source.split(literal).length,2);
 const syntheticModule=new Module(ownerPath,module);
 syntheticModule.filename=ownerPath;
 syntheticModule.paths=module.paths;
 syntheticModule._compile(source.replace(literal,'const PRIMARY_MESSAGE_MISSING_ONLY_OWNER_APPROVED = true;'),ownerPath);
 const owner=syntheticModule.exports;
 assert.equal(owner.PRIMARY_MESSAGE_MISSING_ONLY_OWNER_APPROVED,true);
 assert.equal(require(ownerPath),productionOwner);
 assert.equal(productionOwner.PRIMARY_MESSAGE_MISSING_ONLY_OWNER_APPROVED,false);
 assert(!primary.STAGE_PRIMARY_MESSAGES&&!primary.READ_PRIMARY_MESSAGES&&!primary.PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ox-primary-missing-pg16-')),dir=path.join(root,'data'),bin=process.env.PG16_BIN_DIR;
 assert(bin&&path.isAbsolute(bin));fs.chmodSync(root,0o700);
 function run(file,args){return execFileSync(path.join(bin,file),args,{stdio:['ignore','pipe','pipe'],timeout:30000,env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:root}});}
 let started=false,admin,pool;
 const poolOptions={host:root,port:55437,database:'postgres',ssl:false,max:1,connectionTimeoutMillis:3000};
 const counts={total:37,deletedRows:7,envelopeRows:31,missing:6,erasedRedacted:0};
 const scope={databaseName:'postgres',roleName:'fixture_maintenance',schemaMigrationCount:1,migrationCatalogSha256:crypto.createHash('sha256').update(JSON.stringify([marker])).digest('hex')};
 const cfg={expectedBefore:counts,expectedScope:scope,expectedMessagingKeyId,env};
 async function getShadowState(){return (await admin.query('SELECT message_id,content_encrypted,updated_at FROM message_content_envelopes ORDER BY message_id')).rows;}
 try {
  run('initdb',['-D',dir,'-U','fixture_owner','-A','trust','--no-locale','--encoding=UTF8']);
  run('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p 55437 -c max_connections=8 -c shared_buffers=16MB -c jit=off`,'-w','start']);started=true;
  admin=new Client({...poolOptions,user:'fixture_owner'});await admin.connect();
  const {rows:[proof]}=await admin.query("SELECT current_setting('server_version_num')::int version,current_setting('data_directory') directory,inet_server_addr() address");
  assert(proof.version>=160000&&proof.version<170000&&fs.realpathSync(proof.directory)===fs.realpathSync(dir)&&proof.address===null);
  await admin.query('CREATE TABLE users(id uuid PRIMARY KEY,pseudonymized_at timestamptz,deleted_at timestamptz,deletion_finalized_at timestamptz);CREATE TABLE jobs(id uuid PRIMARY KEY);CREATE TABLE _migrations(filename text PRIMARY KEY,status text,checksum text)');
  for(const f of migration)await admin.query(fs.readFileSync(path.join(__dirname,'../migrations',f),'utf8'));
  await admin.query('INSERT INTO _migrations VALUES($1,$2,$3)',marker);
  const active=uuid(100),deleted=uuid(101),erased=uuid(102),finalized=uuid(103),conv=uuid(999);
  await admin.query('INSERT INTO users VALUES($1,NULL,NULL,NULL),($2,NULL,NOW(),NULL),($3,NOW(),NOW(),NOW()),($4,NULL,NOW(),NOW())',[active,deleted,erased,finalized]);
  await admin.query('INSERT INTO conversations(id,customer_id,helper_id) VALUES($1,$2,$2)',[conv,active]);
  for(let i=1;i<=37;i++){
   const row={id:uuid(i),conversation_id:conv,sender_id:i===1?deleted:active,message_type:'text',client_message_id:null,content:'synthetic message '+i};
   await admin.query('INSERT INTO messages(id,conversation_id,sender_id,content,message_type,deleted_at) VALUES($1,$2,$3,$4,$5,$6)',[row.id,conv,row.sender_id,row.content,row.message_type,i<=7?'2026-01-01':null]);
   if(i<=31)await admin.query('INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[row.id,primary.seal(row,env)]);
  }
  // Restricted LOGIN, no schema ownership/superuser/BYPASSRLS; no DELETE ability or schema ownership.
  // Table-level UPDATE required for PG16 SHARE locks and deliberately
  // explicit: review exact production owner authority before any use.
  await admin.query(`CREATE ROLE fixture_maintenance LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION NOINHERIT;
   GRANT SELECT ON users,messages,_migrations,message_content_envelopes TO fixture_maintenance;
   GRANT UPDATE ON users,messages,_migrations,message_content_envelopes TO fixture_maintenance;
   GRANT INSERT ON message_content_envelopes TO fixture_maintenance`);
  pool=new Pool({...poolOptions,user:'fixture_maintenance'});
  const {rows:[priv]}=await pool.query("SELECT current_user usr,has_table_privilege(current_user,'message_content_envelopes','UPDATE') upd,has_table_privilege(current_user,'message_content_envelopes','DELETE') del");
  assert.deepEqual(priv,{usr:'fixture_maintenance',upd:true,del:false});
  const original=await getShadowState();
  async function refuse(cfgOverride,code){await assert.rejects(owner.ownerMissingOnlyPrimaryMessageCopies(pool,cfgOverride),{code:'primary_message_missing_only_'+code});assert.deepEqual(await getShadowState(),original);}
  await refuse({...cfg,expectedBefore:{...counts,total:38,missing:7}},'count');
  await refuse({...cfg,expectedScope:{...scope,roleName:'other_role'}},'scope');
  await refuse({...cfg,expectedMessagingKeyId:'wrong-fixture'},'key');
  // Effective permissions must match exact temporary operator scope.
  for(const [grant,revoke] of [
    ['GRANT DELETE ON message_content_envelopes TO fixture_maintenance','REVOKE DELETE ON message_content_envelopes FROM fixture_maintenance'],
    ['GRANT INSERT ON messages TO fixture_maintenance','REVOKE INSERT ON messages FROM fixture_maintenance'],
    ['GRANT UPDATE ON conversations TO fixture_maintenance','REVOKE UPDATE ON conversations FROM fixture_maintenance'],
    ['GRANT CREATE ON SCHEMA public TO fixture_maintenance','REVOKE CREATE ON SCHEMA public FROM fixture_maintenance'],
    ['ALTER ROLE fixture_maintenance CREATEROLE','ALTER ROLE fixture_maintenance NOCREATEROLE'],
    ['ALTER ROLE fixture_maintenance INHERIT','ALTER ROLE fixture_maintenance NOINHERIT'],
    ['GRANT SELECT ON users TO fixture_maintenance WITH GRANT OPTION','REVOKE GRANT OPTION FOR SELECT ON users FROM fixture_maintenance'],
  ]) {
    await admin.query(grant);await refuse(cfg,'scope');await admin.query(revoke);
  }
  await admin.query('CREATE ROLE fixture_other;GRANT fixture_other TO fixture_maintenance');
  await refuse(cfg,'scope');
  await admin.query('REVOKE fixture_other FROM fixture_maintenance;DROP ROLE fixture_other');
  // No raw body from the erased or finalized sender is projected. A
  // marker-only missing retained row and any deleted missing row fail.
  for(const [sender,body,deletedAt] of [[erased,'SYNTHETIC PRIVATE ERASED',null],[finalized,'SYNTHETIC PRIVATE FINALIZED',null],[active,'[erased]',null],[active,'normal',new Date()]]){
   await admin.query('UPDATE messages SET sender_id=$2,content=$3,deleted_at=$4 WHERE id=$1',[uuid(37),sender,body,deletedAt]);
   await refuse({...cfg,expectedBefore:{...counts,deletedRows:deletedAt?8:7}},'erasure');
  }
  await admin.query('UPDATE messages SET sender_id=$2,content=$3,deleted_at=NULL WHERE id=$1',[uuid(37),active,'synthetic message 37']);
  // Existing current-key shadow authentication is a mandatory full
  // precondition; invalid shadow cannot be replaced.
  await admin.query('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[uuid(1),'v2.invalid']);
  await assert.rejects(owner.ownerMissingOnlyPrimaryMessageCopies(pool,cfg),{code:'primary_message_missing_only_integrity'});
  assert.equal((await getShadowState()).length,31);
  const historicalRow={id:uuid(1),conversation_id:conv,sender_id:deleted,message_type:'text',client_message_id:null,content:'synthetic message 1'};
  const retiredCipher=primary.seal(historicalRow,historicalEnv);
  assert.equal(primary.decrypt({...historicalRow,content_encrypted:retiredCipher,encryption_version:2},env),historicalRow.content);
  await admin.query('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[uuid(1),retiredCipher]);
  await assert.rejects(owner.ownerMissingOnlyPrimaryMessageCopies(pool,cfg),{code:'primary_message_missing_only_integrity'});
  assert.equal((await getShadowState())[0].content_encrypted,retiredCipher);
  await admin.query('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[uuid(1),original[0].content_encrypted]);
  // Failure on last insert must roll back all earlier inserts.
  await admin.query(`CREATE FUNCTION refuse_last() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.message_id='${uuid(37)}' THEN RAISE EXCEPTION 'synthetic fault'; END IF; RETURN NEW; END$$;
   CREATE TRIGGER refuse_last BEFORE INSERT ON message_content_envelopes FOR EACH ROW EXECUTE FUNCTION refuse_last()`);
  await refuse(cfg,'refused');
  await admin.query('DROP TRIGGER refuse_last ON message_content_envelopes;DROP FUNCTION refuse_last()');
  // An actual concurrent writer prevents the owner from obtaining the
  // write fence. No rows are changed.
  await admin.query('BEGIN');await admin.query('UPDATE messages SET content=content WHERE id=$1',[uuid(37)]);
  await assert.rejects(owner.ownerMissingOnlyPrimaryMessageCopies(pool,cfg),{code:'primary_message_missing_only_refused'});
  await admin.query('ROLLBACK');assert.deepEqual(await getShadowState(),original);
  const done=await owner.ownerMissingOnlyPrimaryMessageCopies(pool,cfg);
  assert.deepEqual(done,{version:'primary-message-missing-only-v1',total:37,deletedRows:7,inserted:6,verified:37,erasedRedacted:0,missing:0,strictReadiness:false,stageChanged:false,readChanged:false});
  const final=await getShadowState();assert.equal(final.length,37);assert.deepEqual(final.slice(0,31),original);
  await assert.rejects(owner.ownerMissingOnlyPrimaryMessageCopies(pool,cfg),{code:'primary_message_missing_only_count'});
  const retry=await owner.ownerMissingOnlyPrimaryMessageCopies(pool,{...cfg,expectedBefore:{...counts,envelopeRows:37,missing:0}});assert.equal(retry.inserted,0);assert.equal(retry.verified,37);assert.deepEqual(await getShadowState(),final);
  // Canonical redacted row is explicitly counted but never decrypted or
  // rehydrated. Source lifecycle is retained; only synthetic fixture data.
  await admin.query('UPDATE messages SET sender_id=$2,content=$3,deleted_at=NOW() WHERE id=$1',[uuid(37),erased,'[erased]']);
  const erasedProof=await owner.ownerMissingOnlyPrimaryMessageCopies(pool,{...cfg,expectedBefore:{total:37,deletedRows:8,envelopeRows:36,missing:0,erasedRedacted:1}});
  assert.equal(erasedProof.erasedRedacted,1);assert.equal(erasedProof.verified,36);assert.equal(erasedProof.inserted,0);
  // An independent arbitrary synthetic mixed-type corpus. Three
  // attachment messages have authenticated empty bodies, not encrypted
  // attachment metadata or storage bytes. All source rows remain unchanged.
  await admin.query('DELETE FROM message_content_envelopes;DELETE FROM messages');
  for(let i=1;i<=41;i++){
    const attachment=i>=39,row={id:uuid(i),conversation_id:conv,sender_id:active,message_type:attachment?'attachment':'text',client_message_id:null,content:attachment?'':'new synthetic body '+i};
    const metadata=attachment?[{url:'/fixture-only/'+i,name:'synthetic attachment '+i,size:i,mime_type:'application/octet-stream'}]:[];
    await admin.query('INSERT INTO messages(id,conversation_id,sender_id,content,message_type,attachments) VALUES($1,$2,$3,$4,$5,$6::jsonb)',
      [row.id,conv,active,row.content,row.message_type,JSON.stringify(metadata)]);
    if(i<=34)await admin.query('INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[row.id,primary.seal(row,env)]);
  }
  const mixedCounts={total:41,deletedRows:0,envelopeRows:34,missing:7,erasedRedacted:0};
  const beforeMixed=await getShadowState();
  const beforeSource=(await admin.query('SELECT to_jsonb(m) AS row FROM messages m ORDER BY id')).rows;
  const mixed=await owner.ownerMissingOnlyPrimaryMessageCopies(pool,{...cfg,expectedBefore:mixedCounts});
  assert.deepEqual(mixed,{version:'primary-message-missing-only-v1',total:41,deletedRows:0,inserted:7,verified:41,erasedRedacted:0,missing:0,strictReadiness:false,stageChanged:false,readChanged:false});
  const afterMixed=await getShadowState();
  assert.deepEqual(afterMixed.slice(0,34),beforeMixed);
  assert.deepEqual((await admin.query('SELECT to_jsonb(m) AS row FROM messages m ORDER BY id')).rows,beforeSource);
  const copies=(await admin.query(`SELECT m.*,e.content_encrypted,e.encryption_version FROM messages m
    JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.message_type='attachment' ORDER BY m.id`)).rows;
  assert.equal(copies.length,3);
  for(const row of copies){assert.equal(primary.decrypt(row,env),'');assert.equal(row.content_encrypted.split('.')[3],'');assert.equal(row.attachments.length,1);}
  await assert.rejects(owner.ownerMissingOnlyPrimaryMessageCopies(pool,{...cfg,expectedBefore:mixedCounts}),{code:'primary_message_missing_only_count'});
 } finally {
  if(pool)await pool.end();if(admin)await admin.end();if(started)run('pg_ctl',['-D',dir,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});
 }
});

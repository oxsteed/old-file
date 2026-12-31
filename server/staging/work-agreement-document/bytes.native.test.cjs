'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process'),{Client}=require('pg');
process.env.NODE_ENV='test';
const family=require('./bytes.cjs'),{seal,open,digest}=family.testOnly,conditional=require('./conditional-shadow-storage.cjs');
const {generateExplicitKeyring}=require('../../utils/encryptionKeyring');
const env={OXSTEED_KEK:'31'.repeat(32)};env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'agreementfixture'}));
test('actual local storage and canonical native work agreement document authorization and retention gap',async()=>{
 // Refuse any inherited remote storage or real signing credentials. Run
 // using an empty environment except PATH/HOME/PG16_BIN_DIR.
 assert(!Object.keys(process.env).some(k=>/^(AWS_|S3_|DATABASE_URL$|SIGNED_URL_SECRET$|OXSTEED_)/.test(k)));
 const root=fs.realpathSync(fs.mkdtempSync(path.join('/tmp','ox-wa-shadow-local-'))),dir=path.join(root,'db'),bin=process.env.PG16_BIN_DIR;
 assert(bin&&path.isAbsolute(bin));fs.chmodSync(root,0o700);
 process.env.LOCAL_UPLOAD_DIR=root;process.env.SIGNED_URL_SECRET='synthetic-agreement-fixture-only';
 // Actual storage utility initializes in local-only mode.
 const storage=require('../../utils/storage');
 const adapter=await conditional.testOnly.createFixture({root,storage});
 function run(file,args){return execFileSync(path.join(bin,file),args,{stdio:['ignore','pipe','pipe'],timeout:30000,env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:root}});}
 let started=false;const clients=[];
 async function connect(user){const c=new Client({host:root,port:55432,user,database:'postgres',ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000});await c.connect();clients.push(c);return c;}
 async function read(key){const stream=await storage.getObjectStream(key);if(!stream)return null;const chunks=[];for await(const x of stream)chunks.push(x);return Buffer.concat(chunks);}
 const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),customer=uuid(1),helper=uuid(2),foreign=uuid(3),job=uuid(4),agreement=uuid(5),document=uuid(6);
 try{
  run('initdb',['-D',dir,'-U','fixture_owner','-A','trust','--no-locale','--encoding=UTF8']);started=true;
  run('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p 55432 -c max_connections=8 -c shared_buffers=16MB`,'-w','start']);
  const owner=await connect('fixture_owner');
  const {rows:[db]}=await owner.query("SELECT current_setting('server_version_num')::int version,current_setting('data_directory') directory,inet_server_addr() address");assert(db.version>=160000&&db.version<170000);assert.equal(fs.realpathSync(db.directory),fs.realpathSync(dir));assert.equal(db.address,null);
  await owner.query('CREATE TABLE users(id uuid PRIMARY KEY,is_active boolean DEFAULT true,deleted_at timestamptz);CREATE TABLE jobs(id uuid PRIMARY KEY)');
  for(const f of ['697_work_agreement_records_room.sql','776_work_agreement_file_storage.sql'])await owner.query(fs.readFileSync(path.join(__dirname,'../../migrations',f),'utf8'));
  await owner.query('CREATE ROLE fixture_reader LOGIN NOSUPERUSER;GRANT SELECT ON users,work_agreements,work_agreement_documents TO fixture_reader');
  const reader=await connect('fixture_reader');
  await owner.query('INSERT INTO users(id) VALUES($1),($2),($3)',[customer,helper,foreign]);await owner.query('INSERT INTO jobs(id) VALUES($1)',[job]);
  await owner.query('INSERT INTO work_agreements(id,job_id,helper_id,customer_id) VALUES($1,$2,$3,$4)',[agreement,job,helper,customer]);
  const raw=Buffer.from('%PDF-1.4\nSynthetic document bytes only\n%%EOF\n');
  // Actual route creates this unscoped source folder; fresh fixture upload
  // and actual bytes establish synthetic receipt. Never infer historical ownership.
  const sourceKey=await storage.uploadFile(raw,'private/work-agreements/documents','fixture.pdf','application/pdf');
  const receipt={syntheticOnly:true,documentId:document,agreementId:agreement,uploaderId:customer,sourceKey,size:raw.length,sha256:digest(raw)};
  const shadow='private/encrypted-work-agreement-documents/'+'ab'.repeat(32)+'.enc';
  await owner.query("INSERT INTO work_agreement_documents(id,agreement_id,file_url,storage_key,content_type,file_name,uploaded_by) VALUES($1,$2,NULL,$3,'application/pdf','fixture.pdf',$4)",[document,agreement,sourceKey,customer]);
  async function load(id){return (await reader.query(`SELECT d.*,a.helper_id,a.customer_id FROM work_agreement_documents d JOIN work_agreements a ON a.id=d.agreement_id WHERE d.id=$1 AND $2 IN(a.helper_id,a.customer_id)`,[document,id])).rows[0];}
  const actor=async id=>(await reader.query('SELECT * FROM users WHERE id=$1',[id])).rows[0];
  assert.deepEqual(family.gate,{stage:false,strictRead:false,delete:false,retire:false});
  assert.throws(family.stage,/unavailable/);assert.equal(await load(foreign),undefined);
  const row=await load(customer),storedOriginal=await read(sourceKey);assert(storedOriginal.equals(raw));
  const envelope=seal(storedOriginal,row,receipt,shadow,env);
  assert(!envelope.includes(raw));
  assert.deepEqual(await adapter.putObjectIfAbsent(shadow,envelope,{contentType:'application/octet-stream'}),{stored:true});
  const exact={size:envelope.length,sha256:digest(envelope)};
  assert.equal((await adapter.verifyExact(shadow,exact)).exact,true);
  const stored=await adapter.readExact(shadow,exact);assert(stored.equals(envelope));
  // Test-only authenticated projection via the actual non-superuser SQL
  // reader. One joined query binds current account state and membership.
  // A second check after decrypt closes obvious stale observations, but
  // transactional delivery/revocation fencing remains an activation blocker.
  async function authorized(id,key=shadow,proof=exact){
   const scope=async()=> (await reader.query(`SELECT d.*,a.helper_id,a.customer_id,u.id AS actor_id,u.is_active,u.deleted_at
    FROM work_agreement_documents d JOIN work_agreements a ON a.id=d.agreement_id JOIN users u ON u.id=$2
    WHERE d.id=$1 AND $2 IN(a.helper_id,a.customer_id) AND u.is_active IS TRUE AND u.deleted_at IS NULL`,[document,id])).rows[0];
   const prior=await scope();if(!prior)throw Error('unavailable');
   const authenticated=open(await adapter.readExact(key,proof),prior,receipt,key,{id:prior.actor_id,is_active:prior.is_active,deleted_at:prior.deleted_at},env);
   const current=await scope();if(!current||JSON.stringify(current)!==JSON.stringify(prior))throw Error('unavailable');
   return authenticated;
  }
  for(const id of [customer,helper])assert((await authorized(id)).equals(raw));
  await assert.rejects(authorized(foreign),/unavailable/);
  await assert.rejects(authorized(customer,shadow.replace('abab','cdcd')),/unavailable/);
  await assert.rejects(authorized(customer,shadow,{...exact,sha256:'00'.repeat(32)}),/unavailable/);
  assert((await read(sourceKey)).equals(raw));
  assert.throws(()=>open(stored,row,receipt,shadow,{id:foreign,is_active:true,deleted_at:null},env),/unavailable/);
  const tampered=Buffer.from(stored);tampered[tampered.length-4]^=1;
  assert.throws(()=>open(tampered,row,receipt,shadow,{id:customer,is_active:true,deleted_at:null},env),/unavailable/);
  const a=await actor(customer);
  for(const modified of [{id:uuid(7)},{agreement_id:uuid(8)},{uploaded_by:helper},{file_name:'wrong.pdf'},{content_type:'image/png'},{file_url:'https://synthetic.invalid/file'}]){
   assert.throws(()=>open(stored,{...row,...modified},receipt,shadow,a,env),/unavailable/);
  }
  assert.throws(()=>open(stored,row,receipt,shadow.replace('abab','cdcd'),a,env),/unavailable/);
  assert.throws(()=>open(stored,row,receipt,shadow,a,{}),/unavailable/);
  // Existing source compatibility remains, but the staged shadow namespace
  // now denies generic minting and even a valid synthetic legacy HMAC.
  assert(await storage.getSignedDownloadUrl(sourceKey));
  await assert.rejects(storage.getSignedDownloadUrl(shadow),/requires authenticated download/);
  const exp=Math.floor(Date.now()/1000)+500,sig=require('node:crypto').createHmac('sha256',process.env.SIGNED_URL_SECRET).update(shadow+':'+exp).digest('hex');
  assert.equal(storage.verifyLocalDownloadSignature(shadow,exp,sig),false);
  assert.equal(storage.isPublicKeyAllowed(shadow),false);
  for(const alias of ['/'+shadow,shadow.replace('private/','private//'),shadow.replace('private/','private/./'),shadow.replace('private/','tmp/../private/'),shadow.replace(/\//g,'\\'),decodeURIComponent(encodeURIComponent(shadow))]){
   assert.equal(storage.normalizeStorageKey(alias),shadow);
   await assert.rejects(storage.getSignedDownloadUrl(alias),/requires authenticated download/);
   assert.equal(storage.verifyLocalDownloadSignature(alias,exp,sig),false);
   assert.equal(storage.isPublicKeyAllowed(alias),false);
  }
  const oldSig=require('node:crypto').createHmac('sha256',process.env.SIGNED_URL_SECRET).update(sourceKey+':'+exp).digest('hex');
  assert.equal(storage.verifyLocalDownloadSignature(sourceKey,exp,oldSig),true);
  await owner.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[helper]);
  const retired=await actor(helper);assert.throws(()=>open(stored,row,receipt,shadow,retired,env),/unavailable/);await assert.rejects(authorized(helper),/unavailable/);
  await owner.query('DELETE FROM work_agreements WHERE id=$1',[agreement]);
  assert.equal(await load(customer),undefined);await assert.rejects(authorized(customer),/unavailable/);
  // Native parent cascade does not remove either object. Keep this as
  // explicit blocking proof; synthetic cleanup is not operational retention.
  assert((await read(sourceKey)).equals(raw));assert((await read(shadow)).equals(envelope));
  assert.throws(conditional.deleteProviderObject,/unavailable/);assert((await read(sourceKey)).equals(raw));
 }finally{
  for(const c of clients.reverse())await c.end().catch(()=>{});
  if(started)run('pg_ctl',['-D',dir,'-m','fast','-w','stop']);
  fs.rmSync(root,{recursive:true,force:true});
 }
});

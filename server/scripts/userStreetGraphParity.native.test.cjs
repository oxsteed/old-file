'use strict';
// Disposable native PG only. No external DSN, credentials, provider or live data.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os'),crypto=require('node:crypto'),vm=require('node:vm');
const bin=process.env.USER_STREET_GRAPH_NATIVE_PG_BIN;
const source=fs.readFileSync(path.join(__dirname,'../services/customer360Links.js'),'utf8');
const literal=source.match(/const SWEEPS = \{\s*users: \{\s*keyType: "uuid",\s*sql: (`[\s\S]*?`)\s*,/)[1];
// The actual SQL of the existing sweep, not a simplified reimplementation.
const original=vm.runInNewContext(literal);
const candidateSql=`
 WITH batch AS (SELECT $1::uuid AS id,$2::text AS address_line1,$3::text AS zip_code),
 vals AS (SELECT id AS user_id, 'address' AS kind,
  lower(regexp_replace(btrim(address_line1), '\\s+', ' ', 'g')) || '|' || lower(btrim(zip_code)) AS raw
  FROM batch WHERE length(btrim(COALESCE(address_line1, ''))) >= 4 AND length(btrim(COALESCE(zip_code, ''))) >= 3)
 SELECT user_id, encode(hmac(convert_to(kind || ':' || raw, 'UTF8'), decode($4, 'hex'), 'sha256'), 'hex') AS value_hash FROM vals`;
test('source remains OFF; staged street parity cannot be a runtime or owner authorization',()=>{
 const activation=require('../security/userProfileStreetActivation');a(Object.values(activation).every(x=>x===false));
 a.match(original,/WHERE \(\$1::uuid IS NULL OR id > \$1::uuid\) AND deleted_at IS NULL/);
 a.match(original,/lower\(regexp_replace\(btrim\(address_line1\), '\\s\+', ' ', 'g'\)\) \|\| '\|' \|\| lower\(btrim\(zip_code\)\)/);
});
test('native original SQL graph digest versus authenticated current encrypted street, exact eligibility gaps, no signal writes by candidate', {skip:!bin,timeout:120000},async()=>{
 a(path.isAbsolute(bin));
 const {Pool}=require(process.env.USER_STREET_GRAPH_PG_MODULE||'pg');
 const prev=process.env.NODE_ENV;process.env.NODE_ENV='test';
 const {testOnly:street}=require('../security/userProfileStreetEncryption');
 const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
 // Explicit synthetic keys only; do not reuse any environment or provider key.
 const keys={OXSTEED_KEK:'71'.repeat(32),ENCRYPTION_KEY:'72'.repeat(32)};
 keys.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:keys.OXSTEED_KEK,oldEncryptionKeyHex:keys.ENCRYPTION_KEY}));
 const hmac='73'.repeat(32);
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'streetgraph-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(prog,args)=>cp.execFileSync(path.join(bin,prog),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,pool;
 try{
  run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale','--encoding=UTF8']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=10`,'-w','start']);started=true;
  pool=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:3});
  const q=(sql,args)=>pool.query(sql,args);
  await q(`CREATE EXTENSION pgcrypto;
    CREATE TABLE users(id uuid PRIMARY KEY,address_line1 varchar(255),address_line2 varchar(255),zip_code varchar(20),signup_device_fingerprint text,deleted_at timestamptz,pseudonymized_at timestamptz,is_active boolean NOT NULL DEFAULT true,deletion_scheduled_at timestamptz);
    CREATE TABLE customer_identity_signals(user_id uuid,kind text,value_hash text,source text,last_seen_at timestamptz DEFAULT NOW(),PRIMARY KEY(user_id,kind,value_hash));`);
  await q(fs.readFileSync(path.join(__dirname,'../migrations/20261227054200_user_profile_street_private.sql'),'utf8'));
  const cases=[
    ['   9  RUE\tTEST  ','unit A','  HT123 '],['9 rue test','unit B','ht123'],
    ['  10 RUE  ÉCOLE ','apt 2','ht124'],['短い住所','楼层','A1B 2C3'],
    ['abcd',null,'123'],['abc',null,'123'],['abcd',null,'12'],[null,null,'123'],['    ',null,'123'],
    ['9 rue test',null,null],['9 rue test',null,'ht124'],
  ];
  const ids=cases.map((_,i)=>`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`);
  const rows=async()=>(await q(`SELECT ${street.selectColumns},u.zip_code FROM users u LEFT JOIN user_profile_street_private p ON p.user_id=u.id ORDER BY u.id`)).rows;
  for(let i=0;i<cases.length;i++){
   const [line1,line2,zip]=cases[i],id=ids[i],client=await pool.connect();
   try{await client.query('BEGIN');await client.query('INSERT INTO users(id,address_line1,address_line2,zip_code) VALUES($1,$2,$3,$4)',[id,line1,line2,zip]);
    await street.writeInTransaction(client,{id,expected:{address_line1:line1,address_line2:line2}},keys);await client.query('COMMIT');
   }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  }
  await q(original,[null,100,hmac]);
  const old=(await q("SELECT user_id,value_hash FROM customer_identity_signals WHERE kind='address' ORDER BY user_id")).rows;
  const next=[];
  for(const row of await rows()){
   const projected=street.projectGraphStreet(row,keys);
   next.push(...(await q(candidateSql,[row.id,projected,row.zip_code,hmac])).rows);
   a.throws(()=>street.projectGraphStreet({...row,sidecar_id:ids.find(x=>x!==row.id)},keys),/unavailable/);
  }
  a.deepEqual(next,old);a.equal(old[0].value_hash,old[1].value_hash);a.notEqual(old[0].value_hash,old[old.length-1].value_hash);
  // No candidate writes or historical rewrites; parity includes no-signal cases.
  a.deepEqual((await q("SELECT user_id,value_hash FROM customer_identity_signals WHERE kind='address' ORDER BY user_id")).rows,old);
  // Existing sweeper accepts nondeleted inactive/pseudonymized/scheduled rows;
  // private sidecar contract intentionally refuses each. This is a real scope
  // blocker, not a reason to expand eligibility automatically.
  const scenarios=['is_active=false','pseudonymized_at=NOW()','deletion_scheduled_at=NOW()'];
  for(let i=0;i<scenarios.length;i++){
   const id=ids[i];await q(`UPDATE users SET ${scenarios[i]} WHERE id=$1`,[id]);
   const row=(await rows()).find(x=>x.id===id);a.throws(()=>street.projectGraphStreet(row,keys),/unavailable/);
   a.equal((await q('SELECT count(*)::int n FROM user_profile_street_private WHERE user_id=$1',[id])).rows[0].n,0);
   // Existing source still contains meaningful address and nondeleted row.
   a.equal((await q("SELECT COUNT(*)::int n FROM users WHERE id=$1 AND deleted_at IS NULL AND length(btrim(COALESCE(address_line1,'')))>=4 AND length(btrim(COALESCE(zip_code,'')))>=3",[id])).rows[0].n,1);
  }
  // Canonical address edit invalidates the encrypted mirror, no stale signal
  // candidate despite previous historical correlation remaining.
  const id=ids[3];await q("UPDATE users SET address_line1='different address' WHERE id=$1",[id]);
  const stale=(await rows()).find(x=>x.id===id);a.throws(()=>street.projectGraphStreet(stale,keys),/unavailable/);
  // ZIP remains operational and can change independently; digest must use
  // current source ZIP, not a guessed or persisted old derived ZIP.
  const zipId=ids[4];await q("UPDATE users SET zip_code='999' WHERE id=$1",[zipId]);
  const row=(await rows()).find(x=>x.id===zipId);const changed=(await q(candidateSql,[row.id,street.projectGraphStreet(row,keys),row.zip_code,hmac])).rows[0];
  a.notEqual(changed.value_hash,old.find(x=>x.user_id===zipId).value_hash);
 }finally{if(pool)await pool.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}fs.rmSync(root,{recursive:true,force:true});if(prev===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prev;}
});

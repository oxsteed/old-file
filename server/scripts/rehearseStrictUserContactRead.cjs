'use strict';
// Synthetic-only actual strict reader SQL on PG16, never routes or live users.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {Pool}=require('pg');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const {userContactRead,primarySessionContactRead}=require('../security/userContactRead');
const [mode,root,portRaw]=process.argv.slice(2),pass=process.env.SYNTHETIC_FIXTURE_PASSWORD;
const port=Number(portRaw);
assert(process.argv.length===5&&mode==='--native-strict-contact-fixture'&&Number.isInteger(port)&&port>=1024&&port<=65535&&process.env.NODE_ENV==='synthetic-owner-fixture'&&/^\/tmp\/oxsteed-owner-contact-native\.[a-zA-Z0-9]+$/.test(root)&&/^[a-f0-9]{64}$/.test(pass));
assert(fs.lstatSync(root).isDirectory()&&!fs.lstatSync(root).isSymbolicLink()&&(fs.lstatSync(root).mode&0o077)===0);
const pool=new Pool({host:'127.0.0.1',port,user:'synthetic_owner',database:'strict_user_contact_fixture',password:pass,max:1,connectionTimeoutMillis:5000,statement_timeout:15000});
const env={OXSTEED_KEK:'a'.repeat(64),OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:'a'.repeat(64),version:'strictfixture1'})),ENCRYPTION_KEY:'b'.repeat(64),OXSTEED_BLIND_INDEX_KEY:'c'.repeat(64)};
Object.assign(process.env,env); const strict=primarySessionContactRead;assert.strictEqual(strict.encrypted,true);assert.strictEqual(userContactRead.encrypted,false);
const make=(email,phone)=>userContactColumns(generateUserId(),{email,phone},env);
const a=make('alpha@example.invalid','+15550101234'),b=make('beta@example.invalid',null),deleted=make('deleted@example.invalid','+15550105678');
const cols=['id','email_encrypted','email_blind_index','phone_encrypted','phone_blind_index'];
async function lookup(value,fields=['email','phone'],alias='u',legacyDual=true){const l=strict.emailLookup(value,{alias,legacyDual});return (await pool.query(`SELECT u.id,u.role,u.phone_verified,u.phone_number,${strict.project(fields,'u')} FROM users u WHERE ${l.where}`,l.params)).rows;}
(async()=>{try{
 const {rows:[r]}=await pool.query(`SELECT current_database() db,current_user role,host(inet_server_addr()) addr,current_setting('data_directory') datadir,current_setting('server_version_num')::int version`);
 assert(r.db==='strict_user_contact_fixture'&&r.role==='synthetic_owner'&&r.addr==='127.0.0.1'&&r.datadir===root+'/data'&&r.version>=160000&&r.version<170000);
 await pool.query(`CREATE TABLE users(id uuid PRIMARY KEY,email text UNIQUE,phone text,email_encrypted text,email_blind_index text,phone_encrypted text,phone_blind_index text,role text NOT NULL,phone_verified boolean NOT NULL,phone_number text,deleted_at timestamptz);CREATE UNIQUE INDEX uq_active_email ON users(email_blind_index) WHERE deleted_at IS NULL AND email_blind_index IS NOT NULL;CREATE INDEX ix_active_phone ON users(phone_blind_index) WHERE deleted_at IS NULL AND phone_blind_index IS NOT NULL;`);
 for(const [n,u] of [a,b,deleted].entries())await pool.query('INSERT INTO users(id,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index,email,phone,role,phone_verified,phone_number,deleted_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[...cols.map(c=>u[c]),`poison-${n}@example.invalid`,'+15559999999',n===0?'admin':'customer',n===0,n===0?a.phone:null,n===2?new Date():null]);
 const pre=strict.emailLookup(' ALPHA@EXAMPLE.INVALID ');assert.deepEqual((await pool.query(`SELECT role FROM users WHERE ${pre.where}`,pre.params)).rows,[{role:'admin'}]);
 let rows=await lookup('alpha@example.invalid');assert.equal(rows.length,1);let hydrated=strict.hydrate(rows[0],['email','phone'],{matchedEmail:'ALPHA@example.invalid'});assert.equal(hydrated.id,a.id);assert.equal(hydrated.email,a.email);assert.equal(hydrated.phone,a.phone);assert.equal(strict.verifiedSmsTarget(hydrated),a.phone);assert(!Object.keys(hydrated).some(k=>k.includes('encrypted')||k.includes('blind_index')));
 assert.equal((await lookup('poison-0@example.invalid')).length,0);assert.equal((await lookup(deleted.email)).length,0);
 rows=await lookup(b.email);hydrated=strict.hydrate(rows[0],['email','phone'],{matchedEmail:b.email});assert.equal(hydrated.phone,null);assert.equal(strict.verifiedSmsTarget(hydrated),null);
 // Recovery receiver derives from authenticated stored email, not caller's alias.
 const recovery=await lookup(a.email,['email']);assert.equal(strict.hydrate(recovery[0],['email'],{matchedEmail:a.email}).email,a.email);
 assert.equal(strict.verifiedSmsTarget({...strict.hydrate((await lookup(a.email))[0],['email','phone']),phone_number:'+15550101235'}),null);
 // Admin exact private email/phone lookup with an existing bind slot. No partial contacts.
 for(const v of [a.email,'+1 (555) 010-1234']){const x=strict.exactSearch(v,{alias:'u',param:2});const got=await pool.query(`SELECT u.id FROM users u WHERE u.role=$1 AND (${x.clauses.join(' OR ')})`,['admin',...x.params]);assert.deepEqual(got.rows,[{id:a.id}]);}
 for(const v of ['alpha','55501','poison-0@example.invalid']){const x=strict.exactSearch(v,{alias:'u'});if(!x.clauses.length)continue;assert.equal((await pool.query(`SELECT u.id FROM users u WHERE ${x.clauses.join(' OR ')}`,x.params)).rows.length,0);}
 // Row-bound ciphertext tampering and index mismatch must fail before output.
 await pool.query('UPDATE users SET email_encrypted=$1 WHERE id=$2',[b.email_encrypted,a.id]);rows=await lookup(a.email);assert.throws(()=>strict.hydrate(rows[0],['email','phone']),{code:'user_contact_read_unavailable'});
 await pool.query('UPDATE users SET email_encrypted=$1,phone_blind_index=$2 WHERE id=$3',[a.email_encrypted,'f'.repeat(64),a.id]);rows=await lookup(a.email);assert.throws(()=>strict.hydrate(rows[0],['email','phone']),{code:'user_contact_read_unavailable'});
 await pool.query('UPDATE users SET phone_blind_index=$1 WHERE id=$2',[a.phone_blind_index,a.id]);rows=await lookup(a.email);assert.throws(()=>strict.hydrate(rows[0],['email','phone'],{matchedEmail:b.email}),{code:'user_contact_read_unavailable'});
 // Join a live owner, missing owner and deleted owner in one native SQL row;
 const specs=[{alias:'a',prefix:'a',fields:{email:'ownerEmail',phone:'ownerPhone'}},{alias:'b',prefix:'b',fields:{email:'missingEmail'}},{alias:'d',prefix:'d',fields:{email:'deletedEmail'},deleted:'null'}];
 const join=await pool.query(`SELECT ${strict.projectJoined(specs)} FROM users a LEFT JOIN users b ON b.id IS NULL LEFT JOIN users d ON d.id=$2 WHERE a.id=$1`,[a.id,deleted.id]);
 assert.deepEqual(strict.hydrateJoined(join.rows[0],specs),{ownerEmail:a.email,ownerPhone:a.phone,missingEmail:null,deletedEmail:null});
 const wrong=structuredClone(join.rows[0]);wrong.__uc_a_id=b.id;assert.throws(()=>strict.hydrateJoined(wrong,specs),{code:'user_contact_read_unavailable'});
 assert.equal(userContactRead.encrypted,false);console.log('PASS strict-reader native PostgreSQL synthetic matrix: exact precheck/login/recovery/lookup SQL, deleted/poison/partial denial, SMS verified-number binding, row-bound tamper refusal, actual primary-session source strict, aggregate source gate remains off; no route/provider/live data');
 }finally{await pool.end();}})().catch(e=>{console.error('synthetic strict native refused',e.code||e.name);process.exitCode=1;});

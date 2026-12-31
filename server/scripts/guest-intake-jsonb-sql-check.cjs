'use strict';
// Disposable PostgreSQL-compatible WASM fixture. Never reads a DSN.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const family=require('../security/guestIntakeJsonbEncryption');
const {capture,seal,open,parity}=family.testOnly;
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'intakefixture'}));
const id='00000000-0000-4000-8000-000000000001',parent='00000000-0000-4000-8000-000000000002',helper='00000000-0000-4000-8000-000000000003',other='00000000-0000-4000-8000-000000000004';
const fields=[{id:'Case-sensitive',label:'Synthetic personal prompt',type:'text',required:false,options:[]},
 {id:'case-sensitive',label:'Another fixture',type:'select',required:false,options:['Option text']}];
const responses={'Case-sensitive':'0','case-sensitive':''};
(async()=>{const db=new PGlite();try{
 await db.exec('CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE businesses(id int PRIMARY KEY);CREATE TABLE guest_profile_chat_inbound(id uuid PRIMARY KEY,helper_id uuid REFERENCES users(id),business_id int REFERENCES businesses(id))');
 const migration=file=>fs.readFileSync(path.join(__dirname,'../migrations',file),'utf8');
 await db.exec(migration('562_guest_chat_client_intakes.sql'));
 await db.exec(migration('20261231004120_guest_intake_jsonb_envelopes.sql'));
 await db.query('INSERT INTO users VALUES($1)',[helper]);await db.query('INSERT INTO guest_profile_chat_inbound VALUES($1,$2,NULL)',[parent,helper]);
 await db.query('INSERT INTO guest_profile_chat_intakes(id,session_id,helper_id,title,fields,responses) VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb)',[id,parent,helper,'Synthetic title',JSON.stringify(fields),JSON.stringify(responses)]);
 const client={query:async(sql,params)=>{const result=await db.query(sql,params);return {...result,rowCount:result.affectedRows??result.rows.length}}};
 const source=async()=>(await db.query('SELECT id,session_id,helper_id,business_id,fields::text fields_text,responses::text responses_text FROM guest_profile_chat_intakes WHERE id=$1',[id])).rows[0];
 const shadow=async()=>(await db.query('SELECT * FROM guest_intake_jsonb_envelopes WHERE intake_id=$1',[id])).rows[0];
 const captureInTransaction=async()=>{
   await db.exec('BEGIN');
   try{await db.query('SELECT id FROM guest_profile_chat_inbound WHERE id=$1 FOR UPDATE',[parent]);await capture(client,id,parent,env);await db.exec('COMMIT');}
   catch(e){await db.exec('ROLLBACK');throw e;}
 };
 assert.equal(family.STAGE_GUEST_INTAKE_JSONB,false);
 await family.captureIfStaged({query(){throw new Error('no query allowed while inactive')}},id,parent);
 assert.equal(await shadow(),undefined);
 await captureInTransaction();
 const original=await source(),first=await shadow();
 assert(parity(original,first,env));assert.deepEqual(JSON.parse(open(original,first,env).responses_text),responses);
 assert(!JSON.stringify(first).includes('Synthetic personal prompt'));
 assert.throws(()=>open({...original,session_id:other},first,env),/unavailable/);
 assert.throws(()=>open({...original,helper_id:other},first,env),/unavailable/);
 assert.throws(()=>open({...original,business_id:1},first,env),/unavailable/);
 assert.throws(()=>open(original,{...first,fields_encrypted:first.responses_encrypted},env),/unavailable/);
 for(const invalid of [[fields[0],fields[0]],[{...fields[0],id:'__proto__'}],[{...fields[0],password:'synthetic'}]]){
   assert.throws(()=>seal({...original,fields_text:JSON.stringify(invalid)},env));
 }
 assert.throws(()=>seal({...original,responses_text:'{"unrelated":"unexpected"}'},env));
 assert.throws(()=>seal(original,{ENCRYPTION_KEY:'32'.repeat(32)}));
 const sqlNull={...original,responses_text:null},jsonNull={...original,responses_text:'null'};
 assert.equal(open(sqlNull,seal(sqlNull,env),env).responses_text,null);
 assert.equal(open(jsonNull,seal(jsonNull,env),env).responses_text,'null');
 assert(!parity(sqlNull,seal(jsonNull,env),env));
 // A legacy parent-only role can update base but not inspect or recreate
 // private ciphertext. The trigger deletes only its derived stale snapshot.
 await db.exec('CREATE ROLE legacy_intake_writer NOLOGIN;GRANT USAGE ON SCHEMA public TO legacy_intake_writer;GRANT SELECT,UPDATE ON guest_profile_chat_intakes TO legacy_intake_writer;SET ROLE legacy_intake_writer');
 await assert.rejects(db.query('SELECT * FROM guest_intake_jsonb_envelopes'));
 await db.query("UPDATE guest_profile_chat_intakes SET responses=NULL WHERE id=$1",[id]);await db.exec('RESET ROLE');
 assert.equal(await shadow(),undefined);
 await captureInTransaction();
 assert.equal(open(await source(),await shadow(),env).responses_text,null);
 // A marker failure in the actual transaction would rollback both canonical
 // source and snapshot. Rehearse a deliberately aborted follow-up here.
 const before=await shadow();
 await db.exec('BEGIN');await db.query('SELECT id FROM guest_profile_chat_inbound WHERE id=$1 FOR UPDATE',[parent]);
 await db.query("UPDATE guest_profile_chat_intakes SET responses='{}'::jsonb WHERE id=$1",[id]);await capture(client,id,parent,env);await db.exec('ROLLBACK');
 assert.deepEqual(await shadow(),before);assert.equal((await source()).responses_text,null);
 await assert.rejects(capture(client,id,other,env),/unavailable/);
 await db.query('INSERT INTO users VALUES($1)',[other]);
 await db.query('UPDATE guest_profile_chat_inbound SET helper_id=$2 WHERE id=$1',[parent,other]);
 assert.equal(await shadow(),undefined);
 await assert.rejects(capture(client,id,parent,env),/unavailable/);
 await db.query('UPDATE guest_profile_chat_inbound SET helper_id=$2 WHERE id=$1',[parent,helper]);
 await captureInTransaction();
 await db.query('DELETE FROM guest_profile_chat_inbound WHERE id=$1',[parent]);assert.equal(await shadow(),undefined);
 console.log('PASS original migrations, exact PG text/case/empty/null semantics, row/session/helper/business/column binding, explicit key, invalid shape denial, restricted legacy update invalidation, rollback and retention cascade; stage OFF');
}finally{await db.close()}})().catch(e=>{console.error(e.code||e.name||'Synthetic intake protection failure');process.exitCode=1;});

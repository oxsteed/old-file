'use strict';
// Disposable PostgreSQL-compatible WASM fixture only, never a DSN.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const family=require('../security/careerJobAlertNotificationPrivate');
const {insertStaged,open,seal,parity}=family.testOnly;
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'alertfixture'}));
const owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const name='Synthetic private search name',title='1 new jobs for "'+name+'"';
const data={params:{alertName:name,count:1,firstTitle:'Synthetic opening',employerName:'Synthetic employer'},careers:true};
const values=(opening='9',recipient=owner)=>[recipient,'career_job_alert',title,'Synthetic body',JSON.stringify(data),'/careers/'+opening,'career_job_alert:7:'+opening];
(async()=>{const db=new PGlite();try{
 await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY,deleted_at timestamptz,pseudonymized_at timestamptz);
 CREATE TABLE career_job_alerts(id bigint PRIMARY KEY,user_id uuid REFERENCES users(id),name text);
 CREATE TABLE notifications(id bigserial PRIMARY KEY,user_id uuid REFERENCES users(id),type text,title text,body text,data jsonb,action_url text,delivery_key text,is_read boolean DEFAULT false);
 CREATE UNIQUE INDEX fixture_delivery_key ON notifications(delivery_key) WHERE delivery_key IS NOT NULL;`);
 await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261231004320_career_job_alert_notification_private.sql'),'utf8'));
 await db.query('INSERT INTO users(id) VALUES($1),($2)',[owner,other]);
 await db.query('INSERT INTO career_job_alerts VALUES(7,$1,$2)',[owner,name]);
 const client={query:async(sql,params)=>{const r=await db.query(sql,params);return {...r,rowCount:r.affectedRows??r.rows.length}}};
 const row=async(opening)=>(await db.query('SELECT id::text AS id,user_id,type,title,data,action_url,delivery_key FROM notifications WHERE delivery_key=$1',['career_job_alert:7:'+opening])).rows[0];
 const shadow=async(id)=>(await db.query('SELECT * FROM career_job_alert_notification_private WHERE notification_id=$1',[id])).rows[0];
 assert.equal(family.STAGE_CAREER_JOB_ALERT_PRIVATE,false);
 assert.equal((await family.insertCareerNotification(client,values('8'))).rowCount,1);
 assert.equal(await shadow((await row('8')).id),undefined);
 assert.equal((await insertStaged(client,values('8'),env)).rowCount,0,'legacy replay never invents shadow');
 assert.equal(await shadow((await row('8')).id),undefined);
 assert.equal((await insertStaged(client,values(),env)).rowCount,1);
 const r=await row('9'),s=await shadow(r.id);
 assert(parity(r,s,env));assert.deepEqual(open(r,s,env),{alertName:name,title});
 assert(!JSON.stringify(s).includes(name));
 assert.equal((await insertStaged(client,values(),env)).rowCount,0);assert.deepEqual(await shadow(r.id),s);
 for(const otherRow of [{...r,id:'999'},{...r,user_id:other},{...r,delivery_key:'career_job_alert:7:10',action_url:'/careers/10'}]){
   assert.throws(()=>open(otherRow,s,env),/unavailable/);
 }
 assert.throws(()=>open(r,{...s,title_encrypted:s.alert_name_encrypted},env),/unavailable/);
 assert.throws(()=>seal(r,{ENCRYPTION_KEY:'32'.repeat(32)}));
 const bad=values('10');bad[4]=JSON.stringify({...data,secret:'synthetic'});await assert.rejects(insertStaged(client,bad,env),/unavailable/);
 await assert.rejects(insertStaged(client,values('10',other),env),/unavailable/);
 assert.equal(await row('10'),undefined);
 await db.query('UPDATE career_job_alerts SET name=$1 WHERE id=7',['changed fixture name']);
 await assert.rejects(insertStaged(client,values('10'),env),/unavailable/);
 await db.query('UPDATE career_job_alerts SET name=$1 WHERE id=7',[name]);
 // Old restricted row writer may mark read without invalidation; any
 // changed source data/title/routing binding invalidates only its own shadow.
 await db.exec('CREATE ROLE legacy_alert_writer NOLOGIN;GRANT USAGE ON SCHEMA public TO legacy_alert_writer;GRANT SELECT,UPDATE ON notifications TO legacy_alert_writer;SET ROLE legacy_alert_writer');
 await assert.rejects(db.query('SELECT * FROM career_job_alert_notification_private'));
 await db.query('UPDATE notifications SET is_read=true WHERE id=$1',[r.id]);
 await db.exec('RESET ROLE');assert.deepEqual(await shadow(r.id),s);
 await db.exec('SET ROLE legacy_alert_writer');await db.query('UPDATE notifications SET title=$2 WHERE id=$1',[r.id,'changed title']);await db.exec('RESET ROLE');assert.equal(await shadow(r.id),undefined);
 assert.equal((await insertStaged(client,values('10'),env)).rowCount,1);
 const r10=await row('10');await db.query('UPDATE notifications SET data=data||$2::jsonb WHERE id=$1',[r10.id,'{"changed":true}']);assert.equal(await shadow(r10.id),undefined);
 assert.equal((await insertStaged(client,values('11'),env)).rowCount,1);
 const r11=await row('11');await db.query('DELETE FROM notifications WHERE id=$1',[r11.id]);assert.equal(await shadow(r11.id),undefined);
 assert.equal((await insertStaged(client,values('12'),env)).rowCount,1);
 const r12=await row('12');await db.query('UPDATE users SET deleted_at=NOW(),pseudonymized_at=NOW() WHERE id=$1',[owner]);assert.equal(await shadow(r12.id),undefined);
 assert.equal((await row('12')).data.params.alertName,name,'legacy row deliberately untouched; remains debt');
 await assert.rejects(insertStaged(client,values('13'),env),/unavailable/);
 console.log('PASS exact key-path/title, actual atomic CTE insert/replay, wrong alert owner/current name, strict scope/AAD, restricted old-writer invalidation, read-status preserve, erasure and retention cascade; source OFF');
}finally{await db.close()}})().catch(e=>{console.error(e.code||e.name||'Synthetic career alert protection failure');process.exitCode=1;});

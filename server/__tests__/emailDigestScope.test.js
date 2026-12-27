'use strict';
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../utils/email',()=>({sendEmail:jest.fn(async()=>({success:true})),sendEmailBatch:jest.fn()}));
jest.mock('../controllers/emailPreferencesController',()=>({generateUnsubscribeToken:jest.fn(async()=>null)}));
const fs=require('fs'),path=require('path'),db=require('../db');
const {processSingleUserDigest}=require('../jobs/emailDigestBatch');
const {sendEmail,sendEmailBatch}=require('../utils/email');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=uuid(1),other=uuid(2),modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('actual PG digest selects only exact owner and current live eligible queue; dead-letter and cross-owner rows never rendered',async()=>{
 const {PGlite}=require(modulePath),pg=new PGlite();
 try{
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,email text,first_name text,preferred_language text,deleted_at timestamptz);
    CREATE TABLE notifications(id bigserial PRIMARY KEY,user_id uuid,type text NOT NULL,title text NOT NULL,body text NOT NULL,created_at timestamptz DEFAULT NOW());
    CREATE TABLE notification_preferences(user_id uuid PRIMARY KEY,email_frequency text,unsubscribe_all bool,email_notifications bool);
    CREATE TABLE notification_type_opt_outs(user_id uuid,notification_type text,channel text);`);
  const migration=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
  const original=migration('135_email_frequency_preferences.sql');
  await pg.exec(original.slice(original.indexOf('CREATE TABLE IF NOT EXISTS email_digest_queue')));
  await pg.exec(migration('899_email_digest_payloads.sql'));await pg.exec(migration('20261114100000_email_digest_queue_dead_letter.sql'));
  await pg.query("INSERT INTO users VALUES($1,'owner@example.test','Owner','en',NULL),($2,'other@example.test','Other','en',NULL)",[owner,other]);
  await pg.query("INSERT INTO notification_preferences VALUES($1,'daily',false,true),($2,'daily',false,true)",[owner,other]);
  const {rows:[own]}=await pg.query("INSERT INTO notifications(user_id,type,title,body) VALUES($1,'new_message','Own title','Own linked body') RETURNING id",[owner]);
  const {rows:[foreign]}=await pg.query("INSERT INTO notifications(user_id,type,title,body) VALUES($1,'new_message','Foreign private title','Foreign private body') RETURNING id",[other]);
  await pg.query("INSERT INTO email_digest_queue(user_id,notification_id,digest_type,title,body) VALUES($1,$2,'daily',NULL,NULL),($1,$3,'daily','Fallback must not leak','Foreign fallback')",[owner,own.id,foreign.id]);
  await pg.query("INSERT INTO email_digest_queue(user_id,digest_type,notification_type,title,body,delivery_key,dead_lettered_at) VALUES($1,'daily','new_message','Dead title','Dead body','dead',NOW())",[owner]);
  await pg.query("INSERT INTO email_digest_queue(user_id,digest_type,notification_type,title,body,delivery_key) VALUES($1,'daily','update','Own standalone title','Own standalone body','live'),($1,'daily','opted','Opted out title','Opted out body','opted')",[owner]);
  await pg.query("INSERT INTO notification_type_opt_outs VALUES($1,'opted','email')",[owner]);
  db.query.mockImplementation(async(sql,p)=>{const result=await pg.query(sql,p);return {...result,rowCount:result.affectedRows??result.rows.length};});
  const prepared=await processSingleUserDigest(owner,'daily',{prepareOnly:true});
  expect(prepared.message.to).toBe('owner@example.test');
  expect(prepared.message.text).toContain('Own linked body');expect(prepared.message.text).toContain('Own standalone body');
  for(const bad of ['Foreign private','Foreign fallback','Dead body','Opted out body'])expect(prepared.message.text).not.toContain(bad);
  expect(prepared.queueIds).toHaveLength(2);
  await pg.query("UPDATE notification_preferences SET email_frequency='off' WHERE user_id=$1",[owner]);
  expect(await processSingleUserDigest(owner,'daily',{prepareOnly:true})).toBe(true);
  expect(sendEmail).not.toHaveBeenCalled();expect(sendEmailBatch).not.toHaveBeenCalled();
 } finally {await pg.close();}
},30000);

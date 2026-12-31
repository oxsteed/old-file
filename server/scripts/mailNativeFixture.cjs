'use strict';
// Isolated synthetic SQL harness for the protected native PostgreSQL gate.
// Use one connection with an explicit search path and a unique schema. Do
// not connect to anything other than the designated loopback test database.
const crypto=require('node:crypto');
const {Client}=require('pg');
async function openMailNativeFixture(raw){
 const url=new URL(raw);
 if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.pathname!=='/credit_statement_test'||!['postgres:','postgresql:'].includes(url.protocol))throw new Error('Disposable credit_statement_test required');
 const schema='mail_fixture_'+crypto.randomBytes(8).toString('hex');
 const client=new Client({connectionString:raw});await client.connect();
 try{await client.query('CREATE SCHEMA '+schema);await client.query('SET search_path TO '+schema+',public');}
 catch(err){await client.end();throw err;}
 return {
  query:(sql,params)=>client.query(sql,params),
  exec:sql=>client.query(sql),
  async transaction(fn){await client.query('BEGIN');try{const result=await fn(this);await client.query('COMMIT');return result;}catch(err){await client.query('ROLLBACK');throw err;}},
  async close(){try{await client.query('DROP SCHEMA '+schema+' CASCADE');}finally{await client.end();}}
 };
}
module.exports={openMailNativeFixture};

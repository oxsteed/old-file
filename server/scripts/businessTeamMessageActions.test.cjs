'use strict';
process.env.NODE_ENV='test';delete process.env.DATABASE_URL;
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const svc=require('../services/businessTeamMessageActions');
async function createFixture(){
 const url=process.env.BUSINESS_TEAM_TEST_DATABASE_URL;
 if(!url){assert.notEqual(process.env.BUSINESS_TEAM_REQUIRE_DB_TESTS,'true','Native disposable database required');const {PGlite}=require('@electric-sql/pglite');return new PGlite();}
 const {isDisposableDatabase}=require('../__tests__/helpers/statementTestDatabase');
 assert.ok(isDisposableDatabase(url),'Explicit loopback credit_statement_test database required');
 const {Pool}=require('pg'),pool=new Pool({connectionString:url}),c=await pool.connect(),schema='team_message_fixture_'+randomUUID().replaceAll('-','');
 await c.query('CREATE SCHEMA '+schema);await c.query('SET search_path TO '+schema);
 return {query:(...args)=>c.query(...args),exec:sql=>c.query(sql),transaction:async fn=>{await c.query('BEGIN');try{const result=await fn(c);await c.query('COMMIT');return result;}catch(error){await c.query('ROLLBACK');throw error;}},
 close:async()=>{try{await c.query('DROP SCHEMA '+schema+' CASCADE');}finally{c.release();await pool.end();}}};
}
test('exact live team tenant, owner edit, reaction replay and support case isolation',async()=>{
 const db=await createFixture();
 try{
 await db.exec(`CREATE TABLE users(id uuid primary key,is_active bool,deleted_at timestamptz);
 CREATE TABLE businesses(id int primary key,user_id uuid,is_active bool,deleted_at timestamptz);
 CREATE TABLE business_members(id bigserial primary key,business_id int,member_id uuid,status text,role text,access_valid_until timestamptz,expires_at timestamptz);
 CREATE TABLE team_roles(id serial primary key,code text);CREATE TABLE team_permissions(id serial primary key,code text);CREATE TABLE team_role_permissions(role_id int,permission_id int,allow bool);
 CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id int,effect text,expires_at timestamptz);
 CREATE TABLE business_conversations(id uuid primary key,business_id int,customer_id uuid,legacy_conversation_id uuid,conversation_type text,status text);
 CREATE TABLE business_messages(id uuid primary key,conversation_id uuid,sender_id uuid,sender_type text,message_type text,legacy_message_id uuid,deleted_at timestamptz,edited_at timestamptz,content text,is_edited bool,edited_by_id uuid,updated_at timestamptz);
 CREATE TABLE business_message_attachments(message_id uuid);
 CREATE TABLE user_blocks(blocker_id uuid,blocked_id uuid);
 CREATE TABLE support_conversations(id uuid primary key default gen_random_uuid(),case_number bigserial,business_id int,customer_id uuid,guest_name text,guest_email text,subject text,category text,area text,priority text,status text,sla_due_at timestamptz,linked_type text,linked_id text,metadata jsonb,client_request_id uuid,channel text,created_at timestamptz,updated_at timestamptz,last_message_at timestamptz,message_count int,customer_message_count int);
 CREATE UNIQUE INDEX support_request ON support_conversations(client_request_id) WHERE client_request_id IS NOT NULL;
 CREATE TABLE support_conversation_messages(id uuid primary key default gen_random_uuid(),conversation_id uuid,sender_id uuid,sender_name text,sender_email text,content text,is_agent bool,message_type text,created_at timestamptz,updated_at timestamptz);`);
 await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20270101113320_business_team_message_reactions.sql'),'utf8'));
 const [owner,member,other,thread,foreign,customer,msg,foreignMsg,customerMsg]=Array.from({length:9},randomUUID);
 for(const u of [owner,member,other])await db.query('INSERT INTO users VALUES($1,true,NULL)',[u]);
 await db.query('INSERT INTO businesses VALUES(1,$1,true,NULL),(2,$2,true,NULL)',[owner,other]);
 await db.query("INSERT INTO business_members(business_id,member_id,status,role) VALUES(1,$1,'active','employee')",[member]);
 await db.exec("INSERT INTO team_roles VALUES(1,'employee');INSERT INTO team_permissions VALUES(1,'business.view'),(2,'messages.view_assigned'),(3,'messages.reply');INSERT INTO team_role_permissions VALUES(1,1,true),(1,2,true),(1,3,true);");
 await db.query("INSERT INTO business_conversations VALUES($1,1,NULL,NULL,'team','active'),($2,2,NULL,NULL,'team','active'),($3,1,$4,$5,'customer','active')",[thread,foreign,customer,other,randomUUID()]);
 for(const [m,c,u] of [[msg,thread,owner],[foreignMsg,foreign,other],[customerMsg,customer,owner]])await db.query("INSERT INTO business_messages(id,conversation_id,sender_id,sender_type,message_type,content) VALUES($1,$2,$3,'team_member','text','Original')",[m,c,u]);
 const ctx={businessId:1,conversationId:thread,messageId:msg,actorId:member};
 const act=(context,action,body)=>db.transaction(c=>svc.mutate(c,{...context,action},body));
 const read=()=>db.transaction(c=>svc.readActions(c,ctx,[msg]));
 assert.equal((await read()).canWrite,true);
 await assert.rejects(act(ctx,'edit',{content:'Changed',expectedEditedAt:null}),{code:'message_not_allowed'});
 const first=await act({...ctx,actorId:owner},'edit',{content:'Changed',expectedEditedAt:null});assert.equal(first.content,'Changed');assert.ok(first.edited_at);
 await assert.rejects(act({...ctx,actorId:owner},'edit',{content:'stale',expectedEditedAt:null}),{code:'message_edit_conflict'});
 assert.deepEqual(await act(ctx,'add',{reaction:'heart'}),{allReactions:[{reaction:'heart',count:1,user_reacted:true}]});
 assert.deepEqual(await act(ctx,'add',{reaction:'heart'}),{allReactions:[{reaction:'heart',count:1,user_reacted:true}]});
 assert.equal((await read()).rows[0].reaction,'heart');
 await assert.rejects(act({...ctx,conversationId:foreign,messageId:foreignMsg},'add',{reaction:'heart'}),{code:'not_found'});
 await assert.rejects(act({...ctx,conversationId:customer,messageId:customerMsg},'add',{reaction:'heart'}),{code:'not_found'});
 const report=await act(ctx,'report',{reason:'harassment'});
 assert.equal((await act(ctx,'report',{reason:'harassment'})).reportId,report.reportId);
 assert.equal((await db.query('SELECT count(*)::int n FROM support_conversations')).rows[0].n,1);
 const {rows:[caseRow]}=await db.query('SELECT customer_id,business_id,linked_id,area FROM support_conversations');
 assert.deepEqual(caseRow,{customer_id:member,business_id:null,linked_id:msg,area:'safety'});
 await assert.rejects(act(ctx,'report',{reason:'spam'}),{code:'message_report_conflict'});
 await db.query('INSERT INTO user_blocks VALUES($1,$2)',[owner,member]);
 await assert.rejects(act(ctx,'remove',{reaction:'heart'}),{code:'message_not_allowed'});
 const blocked=await read();assert.deepEqual(blocked.allowed,[]);assert.deepEqual(blocked.reportable,[msg]);assert.equal((await act(ctx,'report',{reason:'harassment'})).reportId,report.reportId);
 await db.exec("DELETE FROM user_blocks;UPDATE business_members SET access_valid_until=NOW()-interval '1 minute'");
 await assert.rejects(act(ctx,'remove',{reaction:'heart'}),{code:'not_found'});
 await assert.rejects(read(),{code:'not_found'});
 }finally{await db.close();}
});

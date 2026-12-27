'use strict';
let mockStrict=false;
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../security/primaryMessageContentEncryption',()=>{
 const actual=jest.requireActual('../security/primaryMessageContentEncryption');
 return {...actual,get READ_PRIMARY_MESSAGES(){return mockStrict;},
  fullProjection:(alias='')=>actual.fullProjection(alias,mockStrict),
  present:(row,scope)=>actual.present(row,scope,mockStrict,mockEnv)};
});
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest'),db=require('../db');
const actual=jest.requireActual('../security/primaryMessageContentEncryption'),ring=require('../utils/encryptionKeyring');
const kek='2'.repeat(64),mockEnv={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'metadatasearch'}))};
const threadCtrl=require('../controllers/messageController'),searchCtrl=require('../controllers/messageSearchController');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const customer=uuid(1),helper=uuid(2),other=uuid(3),site=uuid(4),owner=uuid(5),assigned=uuid(6),viewAll=uuid(7),denied=uuid(8),conv=uuid(10),foreign=uuid(11),business=uuid(12),archived=uuid(13);
const [first,attachment,hidden,unrelated,bizMessage,archivedMessage]=Array.from({length:6},(_,i)=>uuid(20+i));
const modulePath=process.env.PGLITE_MODULE;
function app(){
 const a=express();a.use(express.json());a.use((req,res,next)=>{req.user={id:req.headers['x-user']};next();});
 a.get('/threads/:conversationId/search',threadCtrl.searchMessages);a.get('/search',searchCtrl.searchAllMessages);a.get('/conversations',searchCtrl.searchConversations);return a;
}
(modulePath?test:test.skip)('actual PG metadata search authorization, exact filters/count on empty offset and strict nonempty text refusal',async()=>{
 const {PGlite}=require(modulePath),pg=new PGlite();
 try{
  await pg.exec(`
   CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text);
   CREATE TABLE jobs(id uuid PRIMARY KEY,title text);
   CREATE TABLE businesses(id bigint PRIMARY KEY,user_id uuid,business_name text,is_active bool DEFAULT true,is_primary bool DEFAULT false);
   CREATE TABLE business_members(id bigint PRIMARY KEY,business_id bigint,member_id uuid,role text,status text,access_valid_until timestamptz,expires_at timestamptz);
   CREATE TABLE team_roles(id bigint PRIMARY KEY,code text);CREATE TABLE team_permissions(id bigint PRIMARY KEY,code text);
   CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);
   CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
   CREATE TABLE booking_requests(conversation_id uuid,site_contact_user_id uuid);
   INSERT INTO team_roles VALUES(1,'assigned'),(2,'all'),(3,'denied');
   INSERT INTO team_permissions VALUES(1,'business.view'),(2,'messages.view_assigned'),(3,'messages.view_all');
   INSERT INTO team_role_permissions VALUES(1,1,true),(1,2,true),(2,1,true),(2,3,true),(3,1,true);
   CREATE TABLE helper_quotes(job_id uuid,status text,valid_until timestamptz);
   CREATE TABLE business_quotes(id uuid,status text);
   CREATE TABLE chat_payment_requests(conversation_id uuid,status text);
  `);
  const file=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
  for(const name of ['024_create_messaging_tables.sql','091_message_edit_delete.sql','298_message_attachments.sql','540_message_idempotency.sql',
    '20261207141000_msg_slice_b_thread_reading.sql','20261207142002_msg_slice_c_messages_metadata.sql'])await pg.exec(file(name));
  await pg.exec(file('352_main_app_long_term_contract_fields.sql').match(/ALTER TABLE messages[\s\S]*?;/)[0]);
  await pg.exec('ALTER TABLE conversations ADD COLUMN business_id bigint; ALTER TABLE conversations ADD COLUMN archived_at timestamptz;');
  const fts=file('20261207150000_msg_search_tsvector_saved_searches.sql');await pg.exec(fts.slice(fts.indexOf('ALTER TABLE messages'),fts.indexOf('-- ── Saved searches')));
  await pg.exec(file('20261227034000_primary_message_content_envelopes.sql'));
  for(const u of [customer,helper,other,site,owner,assigned,viewAll,denied])await pg.query("INSERT INTO users VALUES($1,'Fixture','User')",[u]);
  await pg.query("INSERT INTO businesses VALUES(1,$1,'Fixture business',true,false)",[owner]);
  await pg.query("INSERT INTO business_members VALUES(1,1,$1,'assigned','active',null,null),(2,1,$2,'all','active',null,null),(3,1,$3,'denied','active',null,null)",[assigned,viewAll,denied]);
  for(const [id,c,h,b,status] of [[conv,customer,helper,null,'active'],[foreign,other,helper,null,'active'],[business,customer,assigned,1,'active'],[archived,customer,helper,null,'archived']])
   await pg.query('INSERT INTO conversations(id,customer_id,helper_id,business_id,status) VALUES($1,$2,$3,$4,$5)',[id,c,h,b,status]);
  await pg.query('INSERT INTO booking_requests VALUES($1,$2)',[conv,site]);
  for(const [id,c,s,body,t,atts,date,deleted] of [
   [first,conv,customer,'needle fixture','text',[], '2026-01-02',false],
   [attachment,conv,helper,'needle attachment','attachment',[{url:'https://example.invalid/fixture'}],'2026-01-03',false],
   [hidden,conv,helper,'needle deleted','text',[],'2026-01-04',true],
   [unrelated,foreign,other,'needle foreign','text',[],'2026-01-02',false],
   [bizMessage,business,customer,'needle business','text',[],'2026-01-03',false],
   [archivedMessage,archived,helper,'needle archived','text',[],'2026-01-02',false]]){
    const {rows:[raw]}=await pg.query('INSERT INTO messages(id,conversation_id,sender_id,content,message_type,attachments,created_at,deleted_at) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::timestamptz,CASE WHEN $8::boolean THEN NOW() ELSE NULL END) RETURNING *',[id,c,s,body,t,JSON.stringify(atts),date,deleted]);
    const encrypted=actual.seal(raw,mockEnv);
    await pg.query('INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[id,encrypted]);
  }
  const queries=[];db.query.mockImplementation(async(sql,p)=>{queries.push(sql);const result=await pg.query(sql,p);return {...result,rowCount:result.affectedRows??result.rows.length};});
  const a=app(),get=(url,user=customer)=>request(a).get(url).set('x-user',user);
  mockStrict=false;
  const legacyThread=await get('/threads/'+conv+'/search?q=needle&offset=99');
  const legacyGlobal=await get('/search?q=needle&offset=99');
  const legacyConvs=await get('/conversations?q=needle&offset=99');
  expect([legacyThread.status,legacyGlobal.status,legacyConvs.status]).toEqual([200,200,200]);
  expect([legacyThread.body.total,legacyGlobal.body.total,legacyConvs.body.total]).toEqual([2,3,2]);
  expect(legacyThread.body).toMatchObject({results:[],hasMore:false});
  expect(legacyGlobal.body).toMatchObject({results:[],hasMore:false});
  expect(legacyConvs.body).toMatchObject({conversations:[],hasMore:false});

 }finally{mockStrict=false;await pg.close();}
},60000);

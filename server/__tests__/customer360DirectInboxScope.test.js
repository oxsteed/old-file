'use strict';

const {mockQuery,resetMocks}=require('./setup');
const inbox=require('../services/customer360Inbox');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const admin=uuid(1),target=uuid(2),other=uuid(3),ordinary=uuid(4);
beforeEach(()=>resetMocks());

test('message_users timeline query is direct-admin only, distinct support and outbound channels preserved',async()=>{
 await inbox.list(target,{support:true,internal:false,messages:true});
 const [sql,params]=mockQuery.mock.calls[0];
 expect(sql).toMatch(/JOIN users a ON a.id = c.customer_id AND a.role IN \('admin', 'super_admin'\)/);
 expect(sql).toContain('WHERE c.helper_id = $1 AND c.job_id IS NULL AND c.business_id IS NULL');
 expect(sql).toContain('m.deleted_at IS NULL');
 expect(sql).toContain('FROM support_conversation_messages');
 expect(sql).toContain('FROM customer_outbound_messages');
 expect(params).toEqual([target,null,false,null,null]);
});
const modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('actual PostgreSQL UNION retains direct admin target but excludes business/job/ordinary/foreign/deleted bodies; grants and other channels unchanged',async()=>{
 const {PGlite}=require(modulePath),db=new PGlite();
 try{
  await db.exec(`
   CREATE TABLE users(id uuid PRIMARY KEY,role text,first_name text,last_name text);
   CREATE TABLE conversations(id uuid PRIMARY KEY,customer_id uuid,helper_id uuid,business_id bigint,job_id uuid,status text);
   CREATE TABLE messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid,content text,created_at timestamptz,deleted_at timestamptz);
   CREATE TABLE support_conversations(id uuid PRIMARY KEY,customer_id uuid,guest_name text,case_number bigint,status text);
   CREATE TABLE support_conversation_messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid,content text,created_at timestamptz,is_agent bool,message_type text);
   CREATE TABLE customer_outbound_messages(id uuid PRIMARY KEY,customer_id uuid,admin_id uuid,channel text,subject text,body text,body_preview text,recipient_masked text,status text,created_at timestamptz,outbox_id uuid,erased_at timestamptz);
   CREATE TABLE support_email_outbox(id uuid PRIMARY KEY,idempotency_key text,status text);
  `);
  for(const [id,role] of [[admin,'admin'],[target,'customer'],[other,'customer'],[ordinary,'customer']])
   await db.query("INSERT INTO users VALUES($1,$2,'Fixture','Person')",[id,role]);
  for(const [n,c,h,b,j,body,deleted] of [
    [10,admin,target,null,null,'direct authorized',false],
    [11,admin,target,77,null,'business private',false],
    [12,admin,target,null,uuid(90),'job private',false],
    [13,ordinary,target,null,null,'ordinary private',false],
    [14,admin,other,null,null,'other customer private',false],
    [15,admin,target,null,null,'deleted private',true],
  ]){
    const conv=uuid(n);
    await db.query("INSERT INTO conversations VALUES($1,$2,$3,$4,$5,'active')",[conv,c,h,b,j]);
    await db.query("INSERT INTO messages VALUES($1,$2,$3,$4,NOW(),$5)",[uuid(n+50),conv,c,body,deleted?new Date().toISOString():null]);
  }
  await db.query("INSERT INTO support_conversations VALUES($1,$2,'Fixture guest',1,'open'),($3,$4,'Other',2,'open')",[uuid(20),target,uuid(21),other]);
  for(const [n,c,body,type] of [[22,20,'support public','text'],[23,20,'support internal','internal_note'],[24,21,'other support','text']])
   await db.query("INSERT INTO support_conversation_messages VALUES($1,$2,$3,$4,NOW(),true,$5)",[uuid(n),uuid(c),admin,body,type]);
  await db.query("INSERT INTO customer_outbound_messages VALUES($1,$2,$3,'email','Fixture','email body','email','masked','sent',NOW()),($4,$2,$3,'sms',null,null,'sms preview','masked','sent',NOW()),($5,$6,$3,'email','Other','other email','other','masked','sent',NOW())",
    [uuid(25),target,admin,uuid(26),uuid(27),other]);
  mockQuery.mockImplementation((sql,p)=>db.query(sql,p));
  const read=can=>inbox.list(target,can);
  const mixed=await read({support:true,internal:false,messages:true});
  expect(mixed.items.map(r=>r.body).sort()).toEqual(['direct authorized','support public','email body','sms preview'].sort());
  const support=await read({support:true,internal:true,messages:false});
  expect(support.items.map(r=>r.body).sort()).toEqual(['support public','support internal'].sort());
  const messages=await read({support:false,internal:false,messages:true});
  expect(messages.items.map(r=>r.body).sort()).toEqual(['direct authorized','email body','sms preview'].sort());
  expect(await read({support:false,internal:false,messages:false})).toEqual({items:[],nextBefore:null});
 }finally{await db.close();}
},30000);

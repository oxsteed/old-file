'use strict';
jest.mock('../security/primaryMessageContentEncryption',()=>({...jest.requireActual('../security/primaryMessageContentEncryption'),STAGE_PRIMARY_MESSAGES:true,READ_PRIMARY_MESSAGES:true}));
jest.mock('../security/messageEditHistoryEncryption',()=>({...jest.requireActual('../security/messageEditHistoryEncryption'),STAGE_MESSAGE_EDIT_HISTORY:true,READ_MESSAGE_EDIT_HISTORY:true}));
jest.mock('../utils/transaction',()=>({...jest.requireActual('../utils/transaction'),withTransaction:jest.fn()}));
const express=require('express'),request=require('supertest'),path=require('path'),fs=require('fs');
const {mockQuery,resetMocks}=require('./setup');
const primary=require('../security/primaryMessageContentEncryption'),history=require('../security/messageEditHistoryEncryption');
const controller=require('../controllers/messageController'),{withTransaction}=require('../utils/transaction');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sender=uuid(1),reader=uuid(2),foreign=uuid(3),conversation=uuid(4),otherConv=uuid(5),id=uuid(6);
const main={id,conversation_id:conversation,sender_id:sender,message_type:'text',client_message_id:null,content:'Synthetic current authenticated text'};
const prior={id:uuid(7),message_id:id,conversation_id:conversation,sender_id:sender,user_id:sender,previous_content:'Synthetic prior authenticated text',edited_at:'2026-01-01T12:00:00.000Z'};
function parentProjection(r=main){
 const sealed={...r,content_encrypted:primary.seal(r),encryption_version:2};
 return {id:r.id,conversation_id:r.conversation_id,sender_id:r.sender_id,deleted_at:null,pseudonymized_at:null,
  edited_at:'2026-01-01T12:01:00.000Z',created_at:'2026-01-01T11:59:00.000Z',
  ...Object.fromEntries(['id','conversation_id','sender_id','message_type','client_message_id','content_encrypted','encryption_version'].map(k=>['_body_'+k,sealed[k]]))};
}
function historyProjection(r=prior){return {...r,previous_content_encrypted:history.seal(r),encryption_version:2};}
function app(){
 const a=express();
 a.use((req,res,next)=>{req.user={id:req.headers['x-fixture-user']||reader};next();});
 a.get('/threads/:conversationId/:messageId/edit-history',controller.getEditHistory);
 a.use((error,req,res,next)=>res.status(error.status||500).json({error:error.message,code:error.code}));
 return a;
}
const url='/threads/'+conversation+'/'+id+'/edit-history';
beforeEach(()=>{
 resetMocks();jest.clearAllMocks();
 process.env.OXSTEED_KEK='7'.repeat(64);
 process.env.OXSTEED_DEK_KEYRING=JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'historyroute'}));
 withTransaction.mockImplementation(async(pool,fn)=>fn(pool));
});
function setup({allowed=true,parent=parentProjection(),rows=[historyProjection()]}={}){
 mockQuery.mockImplementation(async(sql,p)=>{
  if(sql.includes('SELECT c.id FROM conversations c'))return {rows:allowed&&p[0]===conversation&&[sender,reader].includes(p[1])?[{id:conversation}]:[]};
  if(sql.includes('FOR SHARE OF m')){
   expect(sql).toContain('message_content_envelopes');
   expect(sql).not.toMatch(/\bm\.(content|content_tsv)\b/);
   expect(sql).toContain('m.deleted_at IS NULL');
   expect(sql).toContain('u.pseudonymized_at IS NULL');
   return {rows:parent&&p[0]===id&&p[1]===conversation?[parent]:[]};
  }
  if(sql.includes('FROM message_edit_history h')){
   expect(sql).not.toMatch(/\bh\.previous_content\b/);
   expect(sql).toContain('message_edit_history_envelopes');
   expect(p).toEqual([id,conversation,sender,history.MAX_HISTORY_ROWS+1]);
   return {rows};
  }
  return {rows:[]};
 });
}
test('actual authorized reader (both participants) returns current+prior exact DTO after parent SHARE/strict scope',async()=>{
 setup();
 const a=app();
 for(const user of [sender,reader]){
  const res=await request(a).get(url).set('x-fixture-user',user);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({messageId:id,currentContent:main.content,editedAt:'2026-01-01T12:01:00.000Z',createdAt:'2026-01-01T11:59:00.000Z',
    history:[{previous_content:prior.previous_content,edited_at:prior.edited_at}]});
  expect(JSON.stringify(res.body)).not.toContain('_body_');
  expect(JSON.stringify(res.body)).not.toContain('previous_content_encrypted');
 }
});
test('foreign viewer/admission, erased/deleted/missing parent fail before prior query',async()=>{
 setup({allowed:false});
 expect((await request(app()).get(url).set('x-fixture-user',foreign)).status).toBe(403);
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('message_edit_history_envelopes'))).toBe(false);
 resetMocks();setup({parent:null});
 expect((await request(app()).get(url)).status).toBe(404);
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('message_edit_history_envelopes'))).toBe(false);
});
test('wrong parent, tampered predecessor, missing ciphertext, oversized history yield no partial output',async()=>{
 const scenarios=[
  {parent:{...parentProjection(),_body_content_encrypted:'tamper'}},
  {rows:[historyProjection(),{...historyProjection({...prior,id:uuid(8)}),previous_content_encrypted:'tamper'}]},
  {rows:[{...historyProjection(),previous_content_encrypted:null,encryption_version:null}]},
  {rows:[{...historyProjection(),message_id:uuid(9)}]},
  {rows:[{...historyProjection(),user_id:foreign}]},
  {rows:Array(history.MAX_HISTORY_ROWS+1).fill(historyProjection())},
 ];
 for(const fixture of scenarios){
  resetMocks();setup(fixture);
  const result=await request(app()).get(url);
  expect(result.status).toBe(503);
  expect(JSON.stringify(result.body)).not.toContain(main.content);
  expect(JSON.stringify(result.body)).not.toContain(prior.previous_content);
 }
});
test('mixed primary/history read gate explicitly unavailable, never returns partial plaintext',async()=>{
 history.READ_MESSAGE_EDIT_HISTORY=false;
 try{
  expect((await request(app()).get(url)).status).toBe(503);
  expect(mockQuery).not.toHaveBeenCalled();
 }finally{history.READ_MESSAGE_EDIT_HISTORY=true;}
});

const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('actual strict HTTP handler executes live parent SHARE + bound prior join on synthetic PostgreSQL, erased parent unavailable',async()=>{
 const {PGlite}=require(mod),db=new PGlite();
 try{
  await db.exec('CREATE TABLE users(id uuid PRIMARY KEY,pseudonymized_at timestamptz,deleted_at timestamptz); CREATE TABLE jobs(id uuid PRIMARY KEY);');
  const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
  for(const n of ['024_create_messaging_tables.sql','091_message_edit_delete.sql','298_message_attachments.sql','540_message_idempotency.sql',
    '20261207141000_msg_slice_b_thread_reading.sql','20261207142002_msg_slice_c_messages_metadata.sql'])await db.exec(file(n));
  await db.exec(file('20261227034000_primary_message_content_envelopes.sql'));
  await db.exec(file('20261227040000_message_edit_history_envelopes.sql'));
  await db.query('INSERT INTO users(id) VALUES($1),($2)',[sender,reader]);
  await db.query('INSERT INTO conversations(id,customer_id,helper_id) VALUES($1,$2,$3)',[conversation,sender,reader]);
  await db.query("INSERT INTO messages(id,conversation_id,sender_id,content,message_type,edited_at) VALUES($1,$2,$3,'legacy raw sentinel','text',NOW())",[id,conversation,sender]);
  await db.query('INSERT INTO message_content_envelopes VALUES($1,$2,2,NOW())',[id,primary.seal(main)]);
  await db.query("INSERT INTO message_edit_history(id,message_id,user_id,previous_content) VALUES($1,$2,$3,'legacy prior sentinel')",[prior.id,id,sender]);
  await db.query('INSERT INTO message_edit_history_envelopes VALUES($1,$2,2,NOW())',[prior.id,history.seal(prior)]);
  // Existing canonical admission is exercised in above controller and
  // business-scope suites; actual strict body queries run same transaction.
  mockQuery.mockImplementation(async(sql,p)=>sql.includes('SELECT c.id FROM conversations c')?{rows:[{id:conversation}]}:{rows:[]});
  withTransaction.mockImplementation((_pool,fn)=>db.transaction(fn));
  const a=app();
  const response=await request(a).get(url);
  expect(response.status).toBe(200);
  expect(response.body.currentContent).toBe(main.content);
  expect(response.body.history[0].previous_content).toBe(prior.previous_content);
  expect(JSON.stringify(response.body)).not.toContain('legacy');
  await db.query('DELETE FROM message_edit_history_envelopes WHERE history_id=$1',[prior.id]);
  expect((await request(a).get(url)).status).toBe(503);
  await db.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[sender]);
  await db.query("UPDATE messages SET content='[erased]',deleted_at=NOW() WHERE id=$1",[id]);
  expect((await request(a).get(url)).status).toBe(404);
  expect((await db.query('SELECT 1 FROM message_edit_history WHERE message_id=$1',[id])).rows).toHaveLength(0);
 }finally{await db.close();}
},30000);

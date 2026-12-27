'use strict';

// Only the synthetic fixture overrides the immutable source gates. No
// actual credentials/services/messages are used.
jest.mock('../security/primaryMessageContentEncryption',()=>{
  const actual=jest.requireActual('../security/primaryMessageContentEncryption');
  return {...actual,STAGE_PRIMARY_MESSAGES:true,READ_PRIMARY_MESSAGES:true,
    fullProjection:(alias='')=>actual.fullProjection(alias,true),
    present:(row,scope)=>actual.present(row,scope,true),
    presentRows:(rows,scope)=>actual.presentRows(rows,scope,true),
  };
});
jest.mock('../utils/storage',()=>({...jest.requireActual('../utils/storage'),getSignedDownloadUrl:jest.fn()}));
const express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
const encryption=require('../security/primaryMessageContentEncryption');
const messageController=require('../controllers/messageController');
const searchController=require('../controllers/messageSearchController');
const adminController=require('../controllers/conversationsAdminController');
const socketService=require('../services/socketService');
socketService.broadcastToConversation=jest.fn();
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const customer=uuid(1),helper=uuid(2),admin=uuid(3),conv=uuid(4),other=uuid(5);
const msg={id:uuid(6),conversation_id:conv,sender_id:helper,message_type:'text',client_message_id:null,content:'Synthetic private message'};
const reply={id:uuid(7),conversation_id:conv,sender_id:customer,message_type:'text',client_message_id:null,content:'Synthetic quoted text'};
function projection(row,prefix=''){
 const sealed={...row,content_encrypted:encryption.seal(row),encryption_version:2};
 return Object.fromEntries(['id','conversation_id','sender_id','message_type','client_message_id','content_encrypted','encryption_version']
   .map(k=>['_body'+(prefix?'_'+prefix:'')+'_'+k,sealed[k]]));
}
function selected({corrupt=false,wrongReply=false,missing=false}={}){
 const selected={id:msg.id,conversation_id:conv,sender_id:helper,message_type:'text',attachments:[],is_read:false,read_at:null,delivered_at:null,
   reply_id:reply.id,reply_sender_id:customer,reply_to_message_id:reply.id,reply_created_at:new Date().toISOString(),
   ...projection(msg),...projection(wrongReply?{...reply,conversation_id:other}:reply,'reply')};
 if(corrupt)selected._body_content_encrypted='tamper';
 if(missing){selected._body_encryption_version=null;selected._body_content_encrypted=null;}
 return selected;
}
beforeEach(()=>{
 resetMocks();jest.clearAllMocks();
 process.env.OXSTEED_KEK='5'.repeat(64);
 process.env.OXSTEED_DEK_KEYRING=JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'primaryfixture'}));
});
function app(){
 const a=express();a.use(express.json());a.use((req,res,next)=>{
   if(!req.headers['x-fixture-user'])return res.sendStatus(401);
   req.user={id:req.headers['x-fixture-user'],first_name:'Fixture',last_name:'User'};next();
 });
 a.get('/threads',messageController.getConversations);
 a.get('/threads/:conversationId/search',messageController.searchMessages);
 a.get('/threads/:conversationId',messageController.getMessages);
 a.get('/search/messages',searchController.searchAllMessages);
 a.get('/search/conversations',searchController.searchConversations);
 a.get('/admin/:id',(req,res,next)=>req.user.id===admin?next():res.sendStatus(403),adminController.getThread);
 a.use((error,req,res,next)=>res.status(error.status||500).json({code:error.code,error:error.message}));
 return a;
}
function threadFixture(row,authorized=true){
 mockQuery.mockImplementation(async(sql,p)=>{
  if(sql.includes('SELECT c.customer_id, c.helper_id, c.business_id, c.status, c.archived_at FROM conversations c'))
    return {rows:authorized?[{customer_id:customer,helper_id:helper,business_id:null,status:'active',archived_at:null}]:[]};
  if(sql.includes('FROM messages m')&&sql.includes('reply_to_message_id')){
    expect(sql).toContain('message_content_envelopes');
    expect(sql).not.toMatch(/\b(m|rm)\.(content|content_tsv)\b/);
    expect(sql).toContain('rm.conversation_id=m.conversation_id');
    return {rows:[row]};
  }
  if(sql.includes('UPDATE messages SET is_read=TRUE')){
    expect(p).toEqual([conv,customer,[msg.id]]);
    return {rows:[{id:msg.id,read_at:'2026-01-01T00:00:00.000Z'}]};
  }
  if(sql.includes('UPDATE messages SET delivered_at=NOW()')){
    expect(p).toEqual([conv,customer,[msg.id]]);
    return {rows:[{id:msg.id,delivered_at:'2026-01-01T00:00:00.000Z'}]};
  }
  return {rows:[]};
 });
}
test('real thread handler returns authenticated current and same-conversation quoted bodies, receipts only after proof',async()=>{
 threadFixture(selected());
 const r=await request(app()).get('/threads/'+conv+'?mark_read=true').set('x-fixture-user',customer);
 expect(r.status).toBe(200);
 expect(r.body[0]).toMatchObject({id:msg.id,content:msg.content,reply_to:{id:reply.id,content:reply.content},is_read:true,delivered_at:'2026-01-01T00:00:00.000Z'});
 expect(JSON.stringify(r.body)).not.toContain('_body_');
 expect(JSON.stringify(r.body)).not.toContain('content_encrypted');
 const sqls=mockQuery.mock.calls.map(([sql])=>sql);
 const bodyIndex=sqls.findIndex(sql=>sql.includes('message_content_envelopes'));
 expect(sqls.findIndex(sql=>sql.includes('UPDATE messages SET is_read=TRUE'))).toBeGreaterThan(bodyIndex);
 expect(sqls.findIndex(sql=>sql.includes('UPDATE messages SET delivered_at=NOW()'))).toBeGreaterThan(bodyIndex);
});
test.each([{corrupt:true},{wrongReply:true},{missing:true}])('strict body/quoted-scope failure exposes no body and no false receipts',async flags=>{
 threadFixture(selected(flags));
 const r=await request(app()).get('/threads/'+conv+'?mark_read=true').set('x-fixture-user',customer);
 expect(r.status).toBe(503);
 expect(JSON.stringify(r.body)).not.toContain(msg.content);
 expect(mockQuery.mock.calls.some(([sql])=>/UPDATE messages/.test(sql))).toBe(false);
 expect(socketService.broadcastToConversation).not.toHaveBeenCalled();
});
test('thread admission still precedes strict body query',async()=>{
 threadFixture(selected(),false);
 const r=await request(app()).get('/threads/'+conv).set('x-fixture-user',other);
 expect(r.status).toBe(403);
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('message_content_envelopes'))).toBe(false);
});
test('real conversation list projects exact latest scope; missing message is null, wrong scope fails',async()=>{
 const latest={id:conv,_total_count:'1',...projection(msg,'latest')};
 mockQuery.mockResolvedValueOnce({rows:[latest]});
 const a=app();
 const first=await request(a).get('/threads').set('x-fixture-user',customer);
 expect(first.status).toBe(200);
 expect(first.body.conversations[0]).toMatchObject({id:conv,last_message:msg.content});
 expect(JSON.stringify(first.body)).not.toContain('_body_');
 expect(mockQuery.mock.calls[0][0]).not.toContain('lm.content AS last_message');
 mockQuery.mockResolvedValueOnce({rows:[{id:conv,_total_count:'1',_body_latest_id:null}]});
 expect((await request(a).get('/threads').set('x-fixture-user',customer)).body.conversations[0].last_message).toBeNull();
 mockQuery.mockResolvedValueOnce({rows:[{...latest,id:other}]});
 expect((await request(a).get('/threads').set('x-fixture-user',customer)).status).toBe(500);
});
test('break-glass body query requires existing persisted access audit; failed audit releases nothing',async()=>{
 let auditFailed=false,audited=false;
 mockQuery.mockImplementation(async(sql,p)=>{
  if(sql.includes('FROM conversations c')&&sql.includes('WHERE c.id = $1'))return {rows:[{id:conv,customer_id:customer,helper_id:helper}]};
  if(sql.includes('INSERT INTO admin_conversation_access_log')){
    if(auditFailed)throw new Error('synthetic audit failure');
    audited=true;return {rows:[]};
  }
  if(sql.includes('COUNT(*) AS count FROM messages'))return {rows:[{count:'1'}]};
  if(sql.includes('FROM messages m')&&sql.includes('message_content_envelopes')){
    expect(audited).toBe(true);
    return {rows:[{id:msg.id,sender_id:helper,...projection(msg)}]};
  }
  return {rows:[]};
 });
 const a=app();
 expect((await request(a).get('/admin/'+conv).set('x-fixture-user',admin)).status).toBe(400);
 auditFailed=true;
 expect((await request(a).get('/admin/'+conv).set('x-fixture-user',admin).set('x-break-glass-reason','Synthetic authorized audit reason')).status).toBe(500);
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('message_content_envelopes'))).toBe(false);
 auditFailed=false;
 const r=await request(a).get('/admin/'+conv).set('x-fixture-user',admin).set('x-break-glass-reason','Synthetic authorized audit reason');
 expect(r.status).toBe(200);
 expect(r.body.messages[0].content).toBe(msg.content);
 expect(JSON.stringify(r.body)).not.toContain('_body_');
});
test('strict search fails explicitly rather than using legacy FTS/substring or changing query meaning',async()=>{
 const a=app();
 for(const url of ['/threads/'+conv+'/search?q=fixture','/search/messages?q=fixture','/search/conversations?q=fixture']){
  const r=await request(a).get(url).set('x-fixture-user',customer);
  expect(r.status).toBe(503);
  expect(r.body.code).toBe('primary_message_encrypted_search_not_available');
 }
 expect(mockQuery).not.toHaveBeenCalled();
});

'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
const {userContactColumns,generateUserId}=require('../security/contactFields');
const {generateTokens}=require('../middleware/auth');
const {requireSuperAdmin,requireAdmin,requirePermission}=require('../middleware/adminAuth');
const express=require('express'),request=require('supertest');
const conv=require('../controllers/conversationsAdminController');
const callback=require('../controllers/supportCallbackController');
const agent=require('../controllers/supportAgentsController');
const {maskEmail}=require('../utils/directQuote');
const actorId=generateUserId(),customerId=generateUserId(),helperId=generateUserId(),convId=generateUserId();
const actor=userContactColumns(actorId,{email:'admin@example.test',phone:null});
const customer=userContactColumns(customerId,{email:'worker@example.test',phone:null});
const helper=userContactColumns(helperId,{email:'helper@example.test',phone:null});
const auth=()=>({rows:[{...actor,role:'super_admin',is_active:true,totp_enabled:true}]});
const token=()=>`Bearer ${generateTokens({id:actorId,email:actor.email,role:'super_admin'}).accessToken}`;
const joined=(prefix,c)=>({[`__uc_${prefix}_id`]:c.id,[`__uc_${prefix}_deleted_at`]:null,[`__uc_${prefix}_email_encrypted`]:c.email_encrypted,[`__uc_${prefix}_email_blind_index`]:c.email_blind_index});
const row={id:convId,customer_id:customerId,helper_id:helperId,...joined('customer',customer),...joined('helper',helper)};
function app(){const a=express();a.get('/api/admin/super/conversations',requireSuperAdmin,requirePermission('investigate_conversations'),conv.listConversations);a.get('/api/admin/super/conversations/:id',requireSuperAdmin,requirePermission('investigate_conversations'),conv.getThread);a.get('/api/admin/support/callbacks',requireAdmin,requirePermission('manage_support'),callback.listCallbacks);return a;}
beforeEach(()=>resetMocks());
test('strict super-admin list masks both owner contacts, exact email count matches list and contact query audit redacted',async()=>{
 mockQuery.mockImplementation(async sql=>{
  if(sql.includes('FROM users')&&!sql.includes('JOIN users'))return auth();
  if(sql.includes('COUNT(*) FROM conversations'))return {rows:[{count:'1'}]};
  if(sql.includes('FROM conversations c'))return {rows:[row]};
  return {rows:[]};
 });
 const r=await request(app()).get('/api/admin/super/conversations').query({search:customer.email,status:'active'}).set('Authorization',token());
 expect(r.status).toBe(200);expect(r.body.conversations[0].customer_email).toBe(maskEmail(customer.email));expect(r.body.conversations[0].helper_email).toBe(maskEmail(helper.email));expect(r.body.conversations[0]).not.toHaveProperty('__uc_customer_id');expect(r.body.contact_search.mode).toBe('exact_email');
 const qs=mockQuery.mock.calls.filter(([s])=>s.includes('FROM conversations c'));expect(qs).toHaveLength(2);
 for(const [sql,params] of qs){expect(sql).not.toMatch(/(?:cu|hu)\.email\b/);expect(sql).toContain('cu.email_blind_index = $2');expect(sql).toContain('hu.email_blind_index = $2');expect(params.slice(0,3)).toEqual(['%worker@example.test%',customer.email_blind_index,'active']);}
 const audits=mockQuery.mock.calls.filter(([s])=>s.includes('admin_audit_log'));expect(audits.length).toBeGreaterThan(0);expect(JSON.stringify(audits.map(c=>c[1]))).not.toContain(customer.email);
});
test('strict full thread still requires break glass reason and writes audit before message contact read',async()=>{
 mockQuery.mockImplementation(async sql=>{
  if(sql.includes('FROM users')&&!sql.includes('JOIN users'))return auth();
  if(sql.includes('FROM conversations c'))return {rows:[row]};
  if(sql.includes('COUNT(*) AS count FROM messages'))return {rows:[{count:'1'}]};
  if(sql.includes('FROM messages m'))return {rows:[{id:'fixture-message',...joined('sender',customer)}]};
  return {rows:[]};
 });
 let r=await request(app()).get('/api/admin/super/conversations/'+convId).query({reason:'investigation fixture reason'}).set('Authorization',token());expect(r.status).toBe(400);
 r=await request(app()).get('/api/admin/super/conversations/'+convId).set('x-break-glass-reason','Authorized synthetic support fixture').set('Authorization',token());
 expect(r.status).toBe(200);expect(r.body.conversation.customer_email).toBe(customer.email);expect(r.body.messages[0]).toEqual({id:'fixture-message',sender_email:customer.email});
 const sqls=mockQuery.mock.calls.map(([s])=>s);expect(sqls.findIndex(s=>s.includes('INSERT INTO admin_conversation_access_log'))).toBeLessThan(sqls.findIndex(s=>s.includes('FROM messages m')));
});
test('callback queue authenticates requester owner and returns no storage fields, historic deleted requester null',async()=>{
 mockQuery.mockResolvedValueOnce(auth()).mockResolvedValueOnce({rows:[{id:'c1',total_count:'2',...joined('requester',customer)},{id:'c2',total_count:'2',...joined('requester',helper),__uc_requester_deleted_at:'2026-01-01'}]});
 const r=await request(app()).get('/api/admin/support/callbacks').set('Authorization',token());expect(r.status).toBe(200);expect(r.body.callbacks).toEqual([{id:'c1',requester_email:customer.email},{id:'c2',requester_email:null}]);expect(r.body.total).toBe(2);
});
test('support agent contact not decrypted or returned before self/management grant',async()=>{
 const req={params:{agentId:'fixture-agent',businessId:'17'},user:{id:actorId,role:'customer'}};
 const res={status:jest.fn().mockReturnThis(),json:jest.fn()};
 mockQuery.mockResolvedValueOnce({rows:[{id:'fixture-agent',user_id:customerId,employer_id:1,...joined('agent',helper),__uc_agent_id:customerId}]}).mockResolvedValue({rows:[]});
 await agent.getAgent(req,res);expect(res.status).toHaveBeenCalledWith(403);
 expect(JSON.stringify(res.json.mock.calls)).not.toContain(helper.email_encrypted);
});

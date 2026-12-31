'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../services/supportChannelDeliveryService',()=>({...jest.requireActual('../services/supportChannelDeliveryService'),deliverSupportChannel:jest.fn()}));
const {deliverSupportChannel}=require('../services/supportChannelDeliveryService');
const ctrl=require('../controllers/supportConversationsController');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const id=generateUserId(),actor=generateUserId(),caseId=generateUserId(),historyId=generateUserId(),email='person@example.test';
const contact=userContactColumns(id,{email,phone:'+15550100000'});
function res(){return{status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};}
const req={user:{id:actor,role:'super_admin'},params:{conversationId:caseId},headers:{}};
function customerFields(linked){return{__uc_customer_id:linked?id:null,__uc_customer_deleted_at:null,__uc_customer_email_encrypted:linked?contact.email_encrypted:null,__uc_customer_email_blind_index:linked?contact.email_blind_index:null};}
beforeEach(()=>{resetMocks();deliverSupportChannel.mockClear();});
test.each(['linked','verified','unverified'])('strict %s case history is exact identity and not plaintext lookup',async kind=>{
 const linked=kind==='linked',verified=kind==='verified';
 const current={id:caseId,customer_id:linked?id:null,guest_email:linked?null:email,guest_verified_at:verified?'2026-01-01':null,business_id:17,agent_id:null,...customerFields(linked)};
 mockQuery.mockImplementation(async sql=>{
  if(sql.includes('WHERE sc.id = $1')&&!sql.includes('scm.'))return{rows:[current]};
  if(sql.includes('FROM users u WHERE')&&sql.includes('email_blind_index'))return{rows:[contact]};
  if(sql.includes('WHERE sc.id <> $1'))return{rows:[{id:historyId,__sc_customer_id:id,__sc_guest_email:null,...customerFields(true)}]};
  return{rows:[]};
 });
 const response=res();await ctrl.getConversation(req,response);
 const data=response.json.mock.calls[0][0].data;expect(data.customer_email).toBe(email);expect(data).not.toHaveProperty('__uc_customer_id');
 const history=mockQuery.mock.calls.find(([s])=>s.includes('WHERE sc.id <> $1'));
 if(kind==='unverified'){expect(history).toBeUndefined();expect(data).not.toHaveProperty('customerHistory');}
 else{expect(data.customerHistory.conversations[0].customer_email).toBe(email);expect(history[0]).toContain('u.email_blind_index = $5::text');expect(history[0]).not.toMatch(/u\.email\b/);expect(history[1]).toEqual([caseId,linked?'':email,linked?id:null,verified?id:null,verified?contact.email_blind_index:null]);}
 expect(mockQuery.mock.calls.some(([s])=>s.includes('FROM users u WHERE')&&s.includes('email_blind_index'))).toBe(verified);
});
test('Customer360 verified guest lookup authenticates account before profile and cross-history, binds exact owner + index',async()=>{
 mockQuery.mockImplementation(async sql=>{
  if(sql.includes('WHERE sc.id = $1')&&!sql.includes('scm.'))return{rows:[{id:caseId,customer_id:null,guest_email:email,guest_verified_at:'2026-01-01',business_id:17,agent_id:null}]};
  if(sql.includes('FROM users u WHERE')&&sql.includes('email_blind_index'))return{rows:[contact]};
  if(sql.includes('FROM users')&&sql.includes('phone_encrypted'))return{rows:[contact]};
  return{rows:[]};
 });
 const response=res();await ctrl.getCustomer360(req,response);const data=response.json.mock.calls[0][0].data;expect(data.profile.email).toBe(email);expect(data.profile).not.toHaveProperty('email_encrypted');
 const look=mockQuery.mock.calls.filter(([s])=>s.includes('email_blind_index'));
 expect(look.length).toBeGreaterThan(2);expect(look[0][1]).toEqual([contact.email_blind_index]);expect(look[1][1]).toEqual([id,contact.email_blind_index]);
 for(const [sql,params] of look.slice(2)){expect(sql).not.toMatch(/\b(?:u|cu)\.email\b/);expect(params).toEqual([null,email,id,contact.email_blind_index]);}
});
test('outbound SMS never uses changed unverified canonical phone or linked channel metadata fallback',async()=>{
 const r={...req,body:{channel:'sms',content:'Fixture text',requestId:generateUserId()}};
 mockQuery.mockResolvedValueOnce({rows:[{id:caseId,customer_id:id,agent_id:null,channel:'sms',status:'open',channel_metadata:{customerPhone:'+15550999999'}}]}).mockResolvedValueOnce({rows:[{...contact,phone_number:'+15550999999',phone_verified:true}]});
 const response=res();await ctrl.sendConversationChannelMessage(r,response);expect(response.status).toHaveBeenCalledWith(409);
 expect(deliverSupportChannel).not.toHaveBeenCalled();expect(mockQuery).toHaveBeenCalledTimes(2);expect(mockQuery.mock.calls[1][0]).toContain('phone_encrypted');expect(mockQuery.mock.calls[1][0]).not.toMatch(/\bphone\b/);
});
test.each(['verified','unverified','wrong-aad','changed-under-lock'])('strict mixed support merge %s uses actual canonical registered email and verified locked guest',async mode=>{
 const sourceId=generateUserId(),targetId=generateUserId();
 const guest={id:sourceId,customer_id:null,guest_email:email,guest_verified_at:mode==='unverified'?null:'2026-01-01',business_id:17,agent_id:null,status:'open'};
 const linked={id:targetId,customer_id:id,business_id:17,agent_id:null,status:'open'};
 const r={...req,params:{conversationId:sourceId},body:{targetConversationId:targetId,reason:'Fixture duplicate'}};
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('FROM support_conversations sc')&&sql.includes('WHERE sc.id = $1'))return{rows:[params[0]===sourceId?guest:linked]};
  if(sql.includes('FROM users WHERE')&&sql.includes('FOR SHARE'))return{rows:[{...contact,is_active:true,email_verified:true,...(mode==='wrong-aad'?{email_encrypted:userContactColumns(actor,{email,phone:null}).email_encrypted}:{})}]};
  if(sql.includes('FROM support_conversations')&&sql.includes('FOR UPDATE'))return{rows:[mode==='changed-under-lock'?{...guest,guest_verified_at:null}:guest,linked]};
  if(sql.includes('UPDATE support_conversation_messages'))return{rowCount:1,rows:[]};
  if(sql.includes('COUNT(*)::int AS message_count'))return{rows:[{message_count:1,customer_message_count:1,agent_message_count:0}]};
  if(sql.includes('UPDATE support_conversations')&&sql.includes('RETURNING'))return{rows:[{id:params[0],status:'open'}]};
  return{rows:[]};
 });
 const response=res();await ctrl.mergeConversation(r,response);
 const calls=mockQuery.mock.calls;
 if(mode==='verified'){
  expect(response.json.mock.calls[0][0].success).toBe(true);
  const account=calls.findIndex(([s])=>s.includes('FOR SHARE')),cases=calls.findIndex(([s])=>s.includes('FOR UPDATE'));
  expect(account).toBeGreaterThanOrEqual(0);expect(account).toBeLessThan(cases);
  expect(calls[account][0]).toContain('email_encrypted');expect(calls[account][0]).not.toMatch(/\bemail\b/);expect(calls[cases][0]).toContain('ORDER BY id');expect(calls.some(([s])=>s.includes('UPDATE support_conversation_messages'))).toBe(true);
 }else{expect(response.status.mock.calls[0][0]).toBeGreaterThanOrEqual(400);expect(calls.some(([s])=>s.includes('UPDATE support_conversation_messages'))).toBe(false);}
});

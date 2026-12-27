'use strict';
const {mockQuery,resetMocks}=require('./setup');
const {generateUserId}=require('../security/contactFields');
const ctrl=require('../controllers/supportConversationsController');
const id=generateUserId(),sourceId=generateUserId(),targetId=generateUserId(),email='same@example.test';
const req={user:{id:generateUserId(),role:'super_admin'},params:{conversationId:sourceId},body:{targetConversationId:targetId,reason:'Fixture duplicate'},headers:{}};
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
const linked=(caseId)=>({id:caseId,customer_id:id,customer_email:email,business_id:17,agent_id:null,status:'open'});
const guest=(caseId,verified)=>({id:caseId,customer_id:null,customer_email:email,guest_email:email,guest_verified_at:verified?'2026-01-01':null,business_id:17,agent_id:null,status:'open'});
function fixture(source,target,{lockedSource=source,lockedTarget=target,registered={id,email,email_verified:true,is_active:true}}={}){
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('FROM support_conversations sc')&&sql.includes('WHERE sc.id = $1'))return{rows:[params[0]===sourceId?source:target]};
  if(sql.includes('FROM users')&&sql.includes('FOR SHARE'))return{rows:registered?[registered]:[]};
  if(sql.includes('FROM support_conversations')&&sql.includes('FOR UPDATE'))return{rows:[lockedSource,lockedTarget]};
  if(sql.includes('UPDATE support_conversation_messages'))return{rowCount:1,rows:[]};
  if(sql.includes('COUNT(*)::int AS message_count'))return{rows:[{message_count:1,customer_message_count:1,agent_message_count:0}]};
  if(sql.includes('UPDATE support_conversations')&&sql.includes('RETURNING'))return{rows:[{id:params[0],status:params[0]===sourceId?'merged':'open'}]};
  return{rows:[]};
 });
}
beforeEach(()=>resetMocks());
test('unverified guest cannot be merged into registered history by asserted address',async()=>{
 fixture(guest(sourceId,false),linked(targetId));const res=response();await ctrl.mergeConversation(req,res);expect(res.status).toHaveBeenCalledWith(409);
 expect(mockQuery.mock.calls.some(([s])=>s.includes('UPDATE support_conversation_messages'))).toBe(false);
});
test('same linked ID, both verified guest, and mixed verified current account remain legitimate',async()=>{
 for(const pair of [[linked(sourceId),linked(targetId)],[guest(sourceId,true),guest(targetId,true)],[guest(sourceId,true),linked(targetId)]]){
  resetMocks();fixture(...pair);const res=response();await ctrl.mergeConversation(req,res);expect(res.json.mock.calls[0][0].success).toBe(true);
  expect(mockQuery.mock.calls.some(([s])=>s.includes('UPDATE support_conversation_messages'))).toBe(true);
 }
});
test('changed identity, guest verification, tenant, or current account verification before locked merge aborts without message move',async()=>{
 const source=guest(sourceId,true),target=linked(targetId);
 for(const opts of [{lockedSource:{...source,guest_verified_at:null}}, {lockedTarget:{...target,business_id:19}}, {registered:{id,email,email_verified:false,is_active:true}}, {registered:{id,email:'new@example.test',email_verified:true,is_active:true}}]){
  resetMocks();fixture(source,target,opts);const res=response();await ctrl.mergeConversation(req,res);expect(res.status).toHaveBeenCalledWith(409);expect(mockQuery.mock.calls.some(([s])=>s.includes('UPDATE support_conversation_messages'))).toBe(false);
 }
});

'use strict';
const {mockQuery,resetMocks}=require('./setup');
const ctrl=require('../controllers/supportConversationsController');
const {generateUserId}=require('../security/contactFields');
const id=generateUserId(),caseId=generateUserId(),guestEmail='claimed@example.test';
const req={user:{id:generateUserId(),role:'super_admin'},params:{conversationId:caseId},headers:{}};
function response(){return {status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};}
function fixture({customerId=null,verified=false}={}){
 const current={id:caseId,customer_id:customerId,guest_verified_at:verified?'2026-01-01':null,customer_email:guestEmail,business_id:17,agent_id:null};
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('WHERE sc.id = $1')&&!sql.includes('scm.'))return {rows:[current]};
  if(sql.includes('FROM users')&&sql.includes('ORDER BY CASE WHEN'))return {rows:params[0]||params[1]?[{id,email:guestEmail}]:[]};
  if(sql.includes('WHERE sc.id <> $1'))return {rows:[{id:'historical-case',customer_email:guestEmail}]};
  if(sql.includes('OR ($2::text')&&sql.includes('FROM support_conversations'))return {rows:params[0]||params[1]?[{id:'foreign-case'}]:[]};
  return {rows:[]};
 });
}
beforeEach(()=>resetMocks());
test('unverified guest current case cannot select history or registered profile by its asserted email',async()=>{
 fixture();let res=response();await ctrl.getConversation(req,res);expect(res.json.mock.calls[0][0].data).not.toHaveProperty('customerHistory');expect(mockQuery.mock.calls.some(([s])=>s.includes('WHERE sc.id <> $1'))).toBe(false);
 resetMocks();fixture();res=response();await ctrl.getCustomer360(req,res);const out=res.json.mock.calls[0][0].data;expect(out.profile.id).toBeNull();expect(out.supportConversations).toEqual([]);
 const look=mockQuery.mock.calls.find(([s])=>s.includes('FROM users')&&s.includes('ORDER BY CASE WHEN'));expect(look[1]).toEqual([null,'']);
});
test('linked customer history is exact ID, verified guest history may match verified active current canonical identity only',async()=>{
 for(const cfg of [{customerId:id},{verified:true}]){
  resetMocks();fixture(cfg);const res=response();await ctrl.getConversation(req,res);expect(res.json.mock.calls[0][0].data.customerHistory.previousConversationCount).toBe(1);
  const [sql,params]=mockQuery.mock.calls.find(([s])=>s.includes('WHERE sc.id <> $1'));expect(sql).toContain('sc.customer_id = $3');expect(sql).toContain('u.email_verified = TRUE');expect(sql).toContain('u.deleted_at IS NULL');expect(params).toEqual([caseId,cfg.customerId?'':guestEmail,cfg.customerId||null]);
 }
});

'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
const express=require('express'),request=require('supertest');
const {generateTokens}=require('../middleware/auth');
const {errorHandler}=require('../middleware/errorHandler');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const routes=require('../routes/support');
const employer=require('../services/supportEmployerService');
const adminId=generateUserId(),personId=generateUserId();
const admin=userContactColumns(adminId,{email:'admin@example.test',phone:null});
const person=userContactColumns(personId,{email:'person@example.test',phone:null});
const row=(prefix)=>({[`__uc_${prefix}_id`]:personId,[`__uc_${prefix}_deleted_at`]:null,[`__uc_${prefix}_email_encrypted`]:person.email_encrypted,[`__uc_${prefix}_email_blind_index`]:person.email_blind_index});
function app(){const a=express();a.use(require('../utils/requestContext').requestContextMiddleware);a.use(express.json());a.use('/api/support',routes);a.use(errorHandler);return a;}
const token=(role='super_admin')=>`Bearer ${generateTokens({id:adminId,email:admin.email,role}).accessToken}`;
const auth=(role='super_admin')=>({rows:[{...admin,role,is_active:true,totp_enabled:true}]});
beforeEach(()=>{resetMocks();jest.spyOn(employer,'businessIsDeleted').mockResolvedValue(false);});
test('platform case list searches exact canonical email, not guest cross-link, and binds current customer only',async()=>{
 mockQuery.mockResolvedValueOnce(auth()).mockResolvedValueOnce({rows:[{id:42}]}).mockResolvedValueOnce({rows:[{id:'fixture-case',customer_id:personId,guest_email:'guest-legacy@example.test',...row('customer')}]});
 const r=await request(app()).get('/api/support/conversations').query({search:person.email,limit:25,offset:50}).set('Authorization',token());expect(r.status).toBe(200);
 expect(r.body.conversations[0].customer_email).toBe(person.email);expect(r.body.conversations[0]).not.toHaveProperty('__uc_customer_id');
 const [sql,params]=mockQuery.mock.calls.find(([s])=>s.includes('FROM support_conversations sc'));
 expect(sql).toContain('cu.email_blind_index = $2');expect(sql).toContain('sc.customer_id IS NULL');expect(sql).not.toMatch(/cu\.email\b/);expect(params).toEqual(['%person@example.test%',person.email_blind_index,25,50]);
});
test('performance detail grouped aggregate uses bound actual agent owner and existing authorization; missing/wrong tenant rejects',async()=>{
 jest.spyOn(employer,'userCanManageEmployer').mockResolvedValue(true);
 mockQuery.mockResolvedValueOnce(auth()).mockImplementation(async sql=>sql.includes('GROUP BY sa.id, u.id, se.id')?{rows:[{id:'fixture-agent',user_id:personId,employer_id:1,business_id:17,kind:'business',total_chats:1,...row('agent')}]}:{rows:[]});
 let r=await request(app()).get('/api/support/performance/fixture-agent').query({business_id:17}).set('Authorization',token());expect(r.status).toBe(200);expect(r.body.agent.email).toBe(person.email);expect(r.body.agent).not.toHaveProperty('__uc_agent_id');
 const [sql,params]=mockQuery.mock.calls.find(([s])=>s.includes('GROUP BY sa.id, u.id, se.id'));expect(sql).not.toMatch(/u\.email\b/);expect(params).toEqual(['fixture-agent','17']);
 resetMocks();mockQuery.mockResolvedValueOnce(auth()).mockImplementation(async sql=>sql.includes('GROUP BY sa.id, u.id, se.id')?{rows:[{id:'fixture-agent',user_id:personId,business_id:19,kind:'business',...row('agent')}]}:{rows:[]});
 r=await request(app()).get('/api/support/performance/fixture-agent').query({business_id:17}).set('Authorization',token());expect(r.status).toBe(404);
});
test('case-linked booking detail authenticates party contacts only after audit; denied case cannot read booking',async()=>{
 const ctl=require('../controllers/supportController');const bookingId=generateUserId(),caseId=generateUserId();
 const req={user:{id:adminId,role:'customer'},params:{bookingId},query:{conversation_id:caseId},headers:{}};
 const helperId=generateUserId(),helper=userContactColumns(helperId,{email:'helper@example.test',phone:null});
 const helperRow={__uc_helper_id:helperId,__uc_helper_deleted_at:null,__uc_helper_email_encrypted:helper.email_encrypted,__uc_helper_email_blind_index:helper.email_blind_index};
 const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
 const stub=(allow)=>mockQuery.mockImplementation(async sql=>{
  if(sql.includes('FROM support_agents sa'))return {rows:[{id:'fixture-agent',user_id:adminId}]};
  if(sql.includes('FROM support_conversations sc'))return {rows:allow?[{id:caseId}]:[]};
  if(sql.includes('FROM booking_requests b'))return {rows:[{id:bookingId,customer_id:personId,helper_id:helperId,recipient_phone:'555-0100',...row('customer'),...helperRow}]};
  return {rows:[]};
 });
 stub(true);let res=response();await ctl.getSupportBooking(req,res);expect(res.json.mock.calls[0][0].booking.recipient.phone).toBe('555-0100');
 const out=res.json.mock.calls[0][0].booking;expect(JSON.stringify(out)).toContain(person.email);expect(JSON.stringify(out)).toContain(helper.email);expect(JSON.stringify(out)).not.toContain('email_encrypted');expect(mockQuery.mock.calls.some(([s])=>s.includes('INSERT INTO admin_audit_log'))).toBe(true);
 resetMocks();stub(false);res=response();await ctl.getSupportBooking(req,res);expect(res.status).toHaveBeenCalledWith(403);expect(mockQuery.mock.calls.some(([s])=>s.includes('FROM booking_requests b'))).toBe(false);
});

'use strict';
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../middleware/auth',()=>({...jest.requireActual('../middleware/auth'),authenticate:(req,_res,next)=>{req.user={id:'10000000-0000-4000-8000-000000000001',role:'customer'};next();}}));
const express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
const createRouter=require('../routes/auditRequests');
const {errorHandler}=require('../middleware/errorHandler');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const caller='10000000-0000-4000-8000-000000000001',rid='20000000-0000-4000-8000-000000000001';
const email='exact-auditor@example.test',contact=userContactColumns(generateUserId(),{email,phone:null});
const wrong=userContactColumns(generateUserId(),{email,phone:null});
const meta={__uc_audit_share_id:contact.id,__uc_audit_share_deleted_at:null,__uc_audit_share_email_encrypted:contact.email_encrypted,__uc_audit_share_email_blind_index:contact.email_blind_index};
const app=()=>{const a=express();a.use(express.json());a.use('/audit',createRouter());a.use(errorHandler);return a;};
beforeEach(()=>{resetMocks();jest.clearAllMocks();});
test('actual router owner candidate search uses exact current index, stable name/id sorting and blocks foreign request',async()=>{
 for(const q of [email,'exact-auditor']){
  resetMocks();
  mockQuery.mockResolvedValueOnce({rows:[{id:rid,requested_by:caller}]})
   .mockResolvedValueOnce({rows:[{id:contact.id,first_name:'Auditor',last_name:'Fixture',email_encrypted:contact.email_encrypted,email_blind_index:contact.email_blind_index}]});
  const out=await request(app()).get('/audit/'+rid+'/auditor-candidates').query({q});
  expect(out.status).toBe(200);expect(out.body.candidates).toEqual([{id:contact.id,name:'Auditor Fixture',email}]);
  const [sql,params]=mockQuery.mock.calls[1];expect(sql).not.toMatch(/\bemail\b/);expect(sql).toContain('id <> $2');expect(sql).toContain('LOWER(first_name), LOWER(last_name), id');expect(params[1]).toBe(caller);
  if(q===email){expect(sql).toContain('email_blind_index = $3');expect(params[2]).toBe(contact.email_blind_index);}
  else expect(params).toHaveLength(2);
  expect(JSON.stringify(out.body)).not.toContain(contact.email_encrypted);
 }
 resetMocks();mockQuery.mockResolvedValueOnce({rows:[{id:rid,requested_by:generateUserId()}]}).mockResolvedValueOnce({rows:[]});
 const deny=await request(app()).get('/audit/'+rid+'/auditor-candidates').query({q:email});
 expect(deny.status).toBe(404);expect(mockQuery.mock.calls.some(([sql])=>sql.includes('first_name ILIKE'))).toBe(false);
});
test('joined share list authenticates correct owner; malformed row cannot disclose any envelope',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{id:rid,requested_by:caller}]}).mockResolvedValueOnce({rows:[{id:rid,auditor_name:null,...meta}]});
 const good=await request(app()).get('/audit/'+rid+'/shares');
 expect(good.status).toBe(200);expect(good.body.shares[0]).toMatchObject({auditorEmail:email,auditorName:email});
 expect(JSON.stringify(good.body)).not.toContain('__uc_');
 resetMocks();mockQuery.mockResolvedValueOnce({rows:[{id:rid,requested_by:caller}]}).mockResolvedValueOnce({rows:[{id:rid,...meta,__uc_audit_share_email_encrypted:wrong.email_encrypted}]});
 const bad=await request(app()).get('/audit/'+rid+'/shares');
 expect(bad.status).toBe(500);expect(JSON.stringify(bad.body)).not.toContain(email);expect(JSON.stringify(bad.body)).not.toContain(wrong.email_encrypted);
});

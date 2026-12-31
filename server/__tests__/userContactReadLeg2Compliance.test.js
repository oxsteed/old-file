'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.unmock('../utils/transaction');
jest.mock('../utils/email',()=>({sendEmail:jest.fn()}));
const {sendEmail}=require('../utils/email');
const {generateUserId,userContactColumns}=require('../security/contactFields');
const id=generateUserId(),other=generateUserId();
const acct=userContactColumns(id,{email:'subject@example.test',phone:'+12025550123'}),wrong=userContactColumns(other,{email:'other@example.test',phone:'+12025550124'});
const joined=(prefix,user,contact,fields=['email'],deleted=null)=>Object.fromEntries(Object.entries({id:user,deleted_at:deleted,...Object.fromEntries(fields.flatMap(field=>[[field+'_encrypted',contact[field+'_encrypted']],[field+'_blind_index',contact[field+'_blind_index']]]))}).map(([k,v])=>['__uc_'+prefix+'_'+k,v]));
beforeEach(()=>{resetMocks();sendEmail.mockReset();});
test('strict lender bank linking rejects wrong owner contact before provider or profile insert',async()=>{
 const bank=require('../services/lender/bankLinkService'),stripe=require('stripe').__mockInstance;
 stripe.customers.create.mockClear();
 mockQuery.mockImplementation(async sql=>({rows:sql.includes('FROM users u')?[{...wrong,stripe_customer_id:null}]:[]}));
 await expect(bank.createFinancialConnectionsSession({userId:id})).rejects.toMatchObject({code:'user_contact_read_unavailable'});
 expect(stripe.customers.create).not.toHaveBeenCalled();expect(mockQuery.mock.calls.some(([s])=>s.includes('INSERT INTO lender_profiles'))).toBe(false);
 const [sql,p]=mockQuery.mock.calls.find(([s])=>s.includes('FROM users u'));expect(sql).not.toMatch(/u\.email\b/);expect(p).toEqual([id]);expect(mockQuery.mock.calls.map(([s])=>s)).toContain('ROLLBACK');
});
test('strict lender directory authenticates bound owner and removes incidental metadata',async()=>{
 const svc=require('../services/lender/adminOverviewService');
 mockQuery.mockResolvedValueOnce({rows:[{user_id:id,active_book_cents:'100',...joined('lender',id,acct)}]});
 expect(await svc.listLenders()).toEqual([{user_id:id,active_book_cents:'100',email:acct.email}]);expect(mockQuery.mock.calls[0][0]).not.toMatch(/u\.email\b/);
});
test('strict credit notice retains in-app trace but never sends corrupt canonical contact',async()=>{
 const notices=require('../services/creditCompliance/notices');
 mockQuery.mockImplementation(async sql=>{
  if(sql.includes('FROM users WHERE id'))return{rows:[{id,preferred_language:'en',email_encrypted:wrong.email_encrypted,email_blind_index:wrong.email_blind_index}]};
  if(sql.includes('INSERT INTO notifications'))return{rows:[{id:42}]};
  return{rows:[]};
 });
 const out=await notices.sendUserNotice({userId:id,key:'cashout_held_for_review',params:{amount:'10 HTG'},idempotencyKey:'fixture'});
 expect(out).toMatchObject({sent:false,inApp:true,notificationId:'42',error:'user_contact_read_unavailable'});
 expect(sendEmail).not.toHaveBeenCalled();
 const read=mockQuery.mock.calls.find(([s])=>s.includes('FROM users WHERE id'));expect(read[0]).not.toMatch(/\bemail\b/);expect(read[1]).toEqual([id]);
 const update=mockQuery.mock.calls.find(([s])=>s.includes('UPDATE notifications'));expect(JSON.parse(update[1][1])).toEqual({email_sent:false,email_error:'user_contact_read_unavailable'});expect(update[1][2]).toBe(false);
});
test('strict SAR pack scoped contact authenticates email and phone, no metadata in signed output',async()=>{
 const svc=require('../services/creditCompliance/sarService');
 mockQuery.mockResolvedValueOnce({rows:[{id:'report',subject_type:'customer',subject_id:id,case_ids:[],regulator:'fixture'}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{id,country:'US',...joined('subject',id,acct,['email','phone'])}]}).mockResolvedValueOnce({rows:[]});
 const pack=await svc.buildFilingPack('report');expect(JSON.parse(pack.json).subject).toEqual({id,country:'US',email:acct.email,phone:acct.phone});expect(pack.json).not.toContain('__uc_');expect(pack.sha256).toMatch(/^[a-f0-9]{64}$/);expect(mockQuery.mock.calls[2][1]).toEqual([id]);expect(mockQuery.mock.calls[2][0]).not.toMatch(/\b(email|phone)\b/);
});
test('strict review snapshot fails atomically when an admin contact has wrong AAD',async()=>{
 const svc=require('../services/creditCompliance/accessReviewService');
 mockQuery.mockImplementation(async sql=>{
  if(sql.includes('INSERT INTO credit_access_reviews'))return{rows:[{id:'review'}]};
  if(sql.includes('FROM users')&&sql.includes("role IN ('admin', 'super_admin')"))return{rows:[{id,role:'admin',email_encrypted:wrong.email_encrypted,email_blind_index:wrong.email_blind_index}]};
  return{rows:[]};
 });
 await expect(svc.ensureCurrentReview({now:new Date('2026-04-01')})).rejects.toMatchObject({code:'user_contact_read_unavailable'});
 expect(mockQuery.mock.calls.map(([s])=>s)).toContain('ROLLBACK');expect(mockQuery.mock.calls.some(([s])=>s.includes('INSERT INTO credit_access_review_items'))).toBe(false);
});
test('strict KYC open queue retains exact subject and visible contact, historical deleted subject null',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{id:'req1',user_id:id,...joined('subject',id,acct)},{id:'req2',user_id:other,...joined('subject',other,wrong,['email'],'2026-01-01')}]});
 const svc=require('../services/creditCompliance/kycRequirementsService');expect(await svc.listOpen()).toEqual([{id:'req1',user_id:id,email:acct.email},{id:'req2',user_id:other,email:null}]);
 expect(mockQuery.mock.calls[0][0]).not.toMatch(/u\.email\b/);
});

'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../growth/noticeTranslations',()=>({assertReadyToSchedule:jest.fn()}));
jest.mock('../services/auditService',()=>({logAdminAction:jest.fn()}));
jest.mock('../utils/email',()=>({sendEmail:jest.fn()}));
const {userContactColumns,generateUserId}=require('../security/contactFields');
const id=generateUserId(),other=generateUserId(),a=userContactColumns(id,{email:'owner@example.test'}),b=userContactColumns(other,{email:'other@example.test'});
beforeEach(resetMocks);
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn()});
test('strict asserted privacy request lookup authenticates exact stored contact and rejects wrong AAD before request insert or sending',async()=>{
 const ccpa=require('../controllers/ccpaController');const next=jest.fn();
 mockQuery.mockResolvedValueOnce({rows:[{id,email_encrypted:b.email_encrypted,email_blind_index:b.email_blind_index}]});
 await ccpa.createCCPARequest({body:{requestType:'access',email:a.email},user:null},res(),next);
 expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'user_contact_read_unavailable'}));
 expect(mockQuery.mock.calls).toHaveLength(1);expect(mockQuery.mock.calls[0][0]).toContain('email_blind_index = $1');expect(mockQuery.mock.calls[0][0]).not.toMatch(/\bemail\b/);
 expect(mockQuery.mock.calls[0][1]).toEqual([a.email_blind_index]);
 expect(require('../utils/email').sendEmail).not.toHaveBeenCalled();
});
test('strict policy notice complete, bounded audience census authenticates canonical contacts and preserves exact suppression and locale, no provider',async()=>{
 const policy=require('../growth/policyNotice');
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('FROM activity_tracking_rollout'))return{rows:[{state:'draft',policy_version:'fixture'}]};
  if(sql.includes('INSERT INTO policy_notice_campaigns'))return{rows:[{id:9}]};
  if(sql.includes('FROM users WHERE'))return{rows:params[0]===null?[{...a,preferred_language:'en'}]:params[0]===id?[{...b,preferred_language:'fr'}]:[]};
  return{rows:[]};
 });
 const request={user:{id},plannedLastSendAt:new Date(Date.now()+86400000*3).toISOString(),dailyCap:1,legalReviewRef:'legal-fixture',translationReviewRef:'translations-fixture',rightsReviewRef:'rights-fixture'};
 expect(await policy.schedule({query:mockQuery},request)).toEqual({id:9});
 expect(mockQuery.mock.calls[0][0]).toContain('REPEATABLE READ');
 const pageReads=mockQuery.mock.calls.filter(([sql])=>sql.includes('FROM users WHERE'));expect(pageReads.map(([,p])=>p[0])).toEqual([null,id,other]);for(const [sql] of pageReads){expect(sql).toContain('LIMIT 1000');expect(sql).not.toMatch(/\bemail\b/);}
 const writes=mockQuery.mock.calls.filter(([sql])=>sql.includes('INSERT INTO policy_notice_deliveries'));expect(writes.map(([,p])=>p)).toEqual([[9,[id],['en'],[a.email]],[9,[other],['fr'],[b.email]]]);expect(writes[0][0]).toContain("s.source IN ('hard_bounce','complaint')");expect(writes[0][0]).toContain('lower(s.email)=lower(r.email)');
 expect(require('../utils/email').sendEmail).not.toHaveBeenCalled();
});
test('strict corrupt policy audience blocks before persisting a recipient or advancing rollout',async()=>{
 const policy=require('../growth/policyNotice');
 mockQuery.mockImplementation(async sql=>{
  if(sql.includes('FROM activity_tracking_rollout'))return{rows:[{state:'draft',policy_version:'fixture'}]};
  if(sql.includes('INSERT INTO policy_notice_campaigns'))return{rows:[{id:9}]};
  if(sql.includes('FROM users WHERE'))return{rows:[{...a,email_encrypted:b.email_encrypted}]};
  return{rows:[]};
 });
 await expect(policy.schedule({query:mockQuery},{user:{id},plannedLastSendAt:new Date(Date.now()+86400000).toISOString(),legalReviewRef:'legal-fixture',translationReviewRef:'translations-fixture',rightsReviewRef:'rights-fixture'})).rejects.toMatchObject({code:'user_contact_read_unavailable'});
 expect(mockQuery.mock.calls.some(([s])=>s.includes('INSERT INTO policy_notice_deliveries')||s.includes('UPDATE activity_tracking_rollout'))).toBe(false);
});
test('strict digest recipient reads actual owner and never leaks metadata',async()=>{
 const svc=require('../services/digestDelivery');
 mockQuery.mockResolvedValueOnce({rows:[{...a,is_active:true,deleted_at:null}]}).mockResolvedValueOnce({rows:[{...a,deleted_at:'2026-01-01',is_active:false}]});
 expect(await svc.loadDigestRecipient({query:mockQuery},id)).toMatchObject({userId:id,email:a.email});const gone=await svc.loadDigestRecipient({query:mockQuery},id);expect(gone.email).toBeNull();expect(JSON.stringify(gone)).not.toContain('encrypted');expect(mockQuery.mock.calls[0][0]).not.toMatch(/u\.email\b/);
});
test('strict broadcast expansion preserves selected tenant CRM snapshot precedence and current fallback, no sends',async()=>{
 const svc=require('../services/broadcastDeliveryService');
 const row={id:2,business_id:7,customer_id:other,client_email:null,__uc_customer_id:other,__uc_customer_deleted_at:null,__uc_customer_email_encrypted:b.email_encrypted,__uc_customer_email_blind_index:b.email_blind_index};
 mockQuery.mockImplementation(async(sql)=>{
  if(sql.includes('FROM business_broadcasts WHERE id'))return{rows:[{id:9,status:'draft',channels:['email'],in_future:false}]};
  if(sql.includes('SELECT bc.id FROM business_clients'))return{rows:[{id:1},{id:2}]};
  if(sql.includes('SELECT bc.id,bc.business_id'))return{rows:[{id:1,business_id:7,customer_id:id,client_email:'crm@example.test',__uc_customer_id:null,__uc_customer_deleted_at:null,__uc_customer_email_encrypted:null,__uc_customer_email_blind_index:null},row]};
  if(sql.includes('UPDATE business_broadcasts'))return{rows:[{id:9,status:'sending'}]};
  return{rows:[]};
 });
 expect(await svc.queueBroadcast({query:mockQuery},{businessId:7,broadcastId:9,userId:id})).toMatchObject({queued:true});
 const read=mockQuery.mock.calls.find(([s])=>s.includes('SELECT bc.id,bc.business_id'));expect(read[0]).not.toMatch(/u\.email\b/);expect(read[0]).toContain("NULLIF(bc.email,'') IS NULL");expect(read[1]).toEqual([7,[1,2]]);
 const insert=mockQuery.mock.calls.find(([s])=>s.includes('INSERT INTO business_broadcast_recipients'));expect(insert[1]).toEqual([9,7,[1,2],[id,other],['crm@example.test',b.email]]);
 expect(require('../utils/email').sendEmail).not.toHaveBeenCalled();
});
test('strict CCPA queue search uses exact canonical BI across page and count, exposes only authorized shape',async()=>{
 const ccpa=require('../controllers/ccpaController'),next=jest.fn(),r=res();
 mockQuery.mockResolvedValueOnce({rows:[{total:'1'}]}).mockResolvedValueOnce({rows:[{id:3,user_id:id,request_type:'access',email:'snapshot@example.test',__uc_subject_id:id,__uc_subject_deleted_at:null,__uc_subject_email_encrypted:a.email_encrypted,__uc_subject_email_blind_index:a.email_blind_index}]}).mockResolvedValueOnce({rows:[{overdue:'0',due_soon:'0',on_track:'1'}]});
 await ccpa.listCCPARequests({query:{search:a.email,requestType:'access',page:1,limit:25}},r,next);
 expect(next).not.toHaveBeenCalled();expect(r.json.mock.calls[0][0]).toMatchObject({requests:[{id:3,userEmail:a.email,email:'snapshot@example.test'}],pagination:{total:1},contact_search:{mode:'exact_email'}});
 const [[count,cp],[list,lp]]=mockQuery.mock.calls;expect(count).toContain('u.email_blind_index = $3');expect(list).toContain('u.email_blind_index = $3');expect(list).not.toMatch(/u\.email\b/);expect(lp.slice(0,3)).toEqual(cp);expect(cp).toEqual(['access','%'+a.email+'%',a.email_blind_index]);
});

'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../services/scopeModel',()=>({...jest.requireActual('../services/scopeModel'),resolveRestaurantAccess:jest.fn(async()=>({effective_role:'owner'}))}));
jest.unmock('../utils/transaction');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const id=generateUserId(),other=generateUserId(),a=userContactColumns(id,{email:'member@example.test'}),b=userContactColumns(other,{email:'other@example.test'});
const joined=(prefix,user,contact,deleted=null)=>Object.fromEntries(Object.entries({id:user,deleted_at:deleted,email_encrypted:contact?.email_encrypted??null,email_blind_index:contact?.email_blind_index??null}).map(([k,v])=>['__uc_'+prefix+'_'+k,v]));
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn()});
beforeEach(resetMocks);
test('strict runner invite rejects wrong AAD before store/profile mutations and exact successful invite uses actual matched ID',async()=>{
 const ctrl=require('../controllers/runnerIndependentController');
 for(const bad of [true,false]){
  resetMocks();mockQuery.mockImplementation(async sql=>{
   if(sql.includes('FROM users WHERE'))return{rows:[{...a,email_encrypted:bad?b.email_encrypted:a.email_encrypted}]};
   if(sql.includes('INSERT INTO restaurant_runner_independent_store_optins'))return{rows:[{id:3,restaurant_id:7,user_id:id}]};
   return{rows:[]};
  });
  const r=res(),next=jest.fn();await ctrl.inviteIndependentRunner({user:{id:other},params:{restaurantId:'7'},body:{email:a.email}},r,next);
  const [sql,params]=mockQuery.mock.calls.find(([s])=>s.includes('FROM users WHERE'));expect(sql).not.toMatch(/\bemail\b/);expect(sql).toContain('FOR SHARE');expect(params).toEqual([a.email_blind_index]);
  const writes=mockQuery.mock.calls.filter(([s])=>s.includes('INSERT INTO restaurant_runner_independent'));
  if(bad){expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'user_contact_read_unavailable'}));expect(writes).toHaveLength(0);expect(mockQuery.mock.calls.map(([s])=>s)).toContain('ROLLBACK');}
  else {expect(next).not.toHaveBeenCalled();expect(r.status).toHaveBeenCalledWith(201);expect(writes[0][1]).toEqual([id,other]);expect(writes[1][1]).toEqual([7,id,other]);expect(mockQuery.mock.calls.map(([s])=>s)).toContain('COMMIT');}
 }
});
test('strict stale bound property invitation refuses reused member invite before assignment/refresh',async()=>{
 const portfolio=require('../services/propertyManager/portfolioService'),prop=generateUserId();
 mockQuery.mockImplementation(async sql=>{
  if(sql.includes('FROM properties WHERE id'))return{rows:[{id:prop,status:'active',business_id:7}]};
  if(sql.includes('FROM users WHERE'))return{rows:[a]};
  if(sql.includes('SELECT user_id, business_name FROM businesses'))return{rows:[{user_id:other,business_name:'Fixture'}]};
  if(sql.includes('SELECT * FROM business_members WHERE'))return{rows:[{id:55,member_id:other,expires_at:'2020-01-01'}]};
  return{rows:[]};
 });
 await expect(portfolio.assign(7,prop,other,{role:'manager',invite_email:a.email})).rejects.toMatchObject({status:409,code:'invite_target_unavailable'});
 expect(mockQuery.mock.calls.some(([s])=>s.includes('INSERT INTO property_staff_assignments')||s.includes('UPDATE business_members SET expires_at'))).toBe(false);expect(mockQuery.mock.calls.map(([s])=>s)).toContain('ROLLBACK');
});
test('strict workforce roster and delegation contact projections never emit ciphertext and keep exact scope',async()=>{
 const ctrl=require('../controllers/workforceController');
 mockQuery.mockResolvedValueOnce({rows:[{id,name:'Fixture',role:'admin',...joined('staff',id,a)}]}).mockResolvedValueOnce({rows:[{id:1,status:'active',grantee_admin_id:other,expires_at:'2090-01-01',...joined('grantee',other,b)}]});
 const r1=res(),r2=res();await ctrl.getStaff({},r1);await ctrl.listDelegations({query:{status:'active'}},r2);
 expect(r1.json.mock.calls[0][0]).toEqual({staff:[{id,name:'Fixture',role:'admin',email:a.email}]});
 expect(r2.json.mock.calls[0][0].delegations[0]).toMatchObject({grantee_email:b.email,status:'active'});expect(JSON.stringify(r2.json.mock.calls[0][0])).not.toContain('__uc_');
 expect(mockQuery.mock.calls[0][0]).not.toMatch(/u\.email\b/);expect(mockQuery.mock.calls[1][1]).toEqual(['active']);
});
test('strict Verify station queue masks bound contact while admin queue retains authorized actual address',async()=>{
 const svc=require('../services/oxsteedVerifyService');
 const row={id:9,method:'station_procedure',status:'pending',oxsteed_id:'test',requested_by_me:false,...joined('requester',id,a)};
 mockQuery.mockResolvedValueOnce({rows:[row]});
 const admin=await svc.adminRecoveryQueue();expect(admin[0]).toMatchObject({requester_email:a.email});expect(JSON.stringify(admin)).not.toContain('__uc_');expect(mockQuery.mock.calls[0][0]).not.toMatch(/u\.email\b/);
 const oxsteedId=require('../services/verifyCrypto').generateOxsteedId('person');
 mockQuery.mockResolvedValueOnce({rows:[{id:7,name:'Fixture'}]}).mockResolvedValueOnce({rows:[{...row,oxsteed_id:oxsteedId}]});
 const station=await svc.stationRecoveryQueue({operatorUserId:other,oxsteedId});
 expect(station.requests).toHaveLength(1);expect(station.requests[0].requesterEmailMasked).not.toBe(a.email);expect(JSON.stringify(station)).not.toContain(a.email);expect(JSON.stringify(station)).not.toContain('__uc_');
});
test('strict Media verification admin queue authenticates exact requester; preserves existing entity status and strips metadata',async()=>{
 const ctrl=require('../controllers/mediaVerificationAdminController');
 const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
 const {encodeBoundDetails}=require('../security/mediaVerificationDetails').testOnly;
 const original=process.env,kek='63'.repeat(32);
 const keys={OXSTEED_KEK:kek,
  OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:original.ENCRYPTION_KEY,version:'mediafixture'}))};
 // Other contact tests already loaded the frozen reader and it holds
 // original env by reference. Synchronize the exact fixture keys before
 // providing a non-proxied env for strict JSONB, then restore both.
 const saved=Object.fromEntries(Object.keys(keys).map(k=>[k,original[k]]));
 Object.assign(original,keys);
 const fixture={...original};process.env=fixture;
 try{
  const requestId='10000000-0000-4000-8000-000000000003',scope={id:requestId,requester_user_id:id,entity_type:'business',entity_id:'7'};
  const notes={notes:'Synthetic verification note'},details=encodeBoundDetails(notes,scope,fixture);
  const current=userContactColumns(id,{email:a.email},fixture);
  mockQuery.mockResolvedValueOnce({rows:[{...scope,status:'pending',requester_name:null,details,...joined('requester',id,current)}]});
  const r=res();await ctrl.listVerificationRequests({query:{status:'pending'}},r);
  expect(r.json).toHaveBeenCalledWith({requests:[{...scope,status:'pending',requester_name:a.email,requester_email:a.email,details:notes}]});
  expect(mockQuery.mock.calls[0][0]).not.toMatch(/u\.email\b/);expect(mockQuery.mock.calls[0][1]).toEqual(['pending']);
  expect(JSON.stringify(r.json.mock.calls)).not.toMatch(/\$enc|__uc_|v2\./);
 }finally{
  process.env=original;
  for(const [k,v] of Object.entries(saved))if(v===undefined)delete original[k];else original[k]=v;
 }
});
test('strict Learn review detail actual scoped submitter AAD, corrupt contact never DTO',async()=>{
 const ctrl=require('../controllers/learnController'),r=res(),next=jest.fn();
 mockQuery.mockResolvedValueOnce({rows:[{id:3,title:'Fixture',...joined('submitter',id,b)}]});
 await ctrl.adminGetSubmission({params:{id:'3'}},r,next);expect(r.json).not.toHaveBeenCalled();expect(next).toHaveBeenCalled();expect(mockQuery.mock.calls[0][1]).toEqual(['3']);expect(mockQuery.mock.calls[0][0]).not.toMatch(/u\.email\b/);
});

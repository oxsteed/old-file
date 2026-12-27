'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
const features=require('../services/access/featureAccessService'),sectors=require('../services/access/sectorAccessService');
const registry=require('../services/access/featureRegistry');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const id=generateUserId(),other=generateUserId(),inviteId=generateUserId(),email='current@example.test';
const account=userContactColumns(id,{email,phone:null}),otherContact=userContactColumns(other,{email,phone:null});
const code='ABCDE-FGHJK',sectorCode='ABCD-EFGH-JKLM';
function fixture({bound=null,verified=false,corrupt=false,inviteEmail=email}={}){
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('FROM users WHERE id')&&sql.includes('FOR SHARE'))return {rows:[{...account,email_verified:verified,is_active:true,...(corrupt?{email_encrypted:otherContact.email_encrypted}:{})}]};
  if(sql.includes('FROM platform_feature_invites')&&sql.includes('WHERE feature_key')){
   const allowed=bound===params[1]||bound===null&&params[2]===inviteEmail;
   return {rows:allowed?[{id:inviteId,code_hash:features.hashCode('franchise',code),email:inviteEmail,user_id:bound,attempts:0}]:[]};
  }
  if(sql.includes('FROM platform_sector_invites')&&sql.includes('FOR UPDATE')){
   const auto=sql.includes('WHERE id = $1'),userId=params[auto?1:0],address=params[auto?2:1];
   const allowed=bound===userId||bound===null&&address===inviteEmail;
   return {rows:allowed?[{id:inviteId,code_hash:sectors.hashSectorCode(sectorCode),sector_keys:['media'],email:inviteEmail,user_id:bound}]:[]};
  }
  return {rows:[]};
 });
}
beforeEach(()=>{resetMocks();registry._resetForTests();});
test.each(['manual-matching','bound-other','corrupt','bound-id-changed'])('strict feature code %s exact current owner before one-time redemption',async type=>{
 fixture({bound:type==='bound-other'?other:type==='bound-id-changed'?id:null,corrupt:type==='corrupt',inviteEmail:type==='bound-id-changed'?'old@example.test':email});
 const action=features.redeemInvite({key:'franchise',code,user:{id,email:'stale@example.test'}});
 if(['bound-other','corrupt'].includes(type)) await expect(action).rejects.toMatchObject({code:'invite_invalid'});
 else await expect(action).resolves.toMatchObject({redeemed:true});
 const [query,params]=mockQuery.mock.calls.find(([s])=>s.includes('FROM users WHERE id')&&s.includes('FOR SHARE'));expect(query).toContain('email_encrypted');expect(query).not.toMatch(/\bemail\b/);expect(params).toEqual([id]);
 const writes=mockQuery.mock.calls.filter(([s])=>s.includes('INSERT INTO platform_feature_grants'));
 expect(writes).toHaveLength(['bound-other','corrupt'].includes(type)?0:1);
 const bind=mockQuery.mock.calls.find(([s])=>s.includes('UPDATE platform_country_exceptions'));
 expect(Boolean(bind)).toBe(type==='manual-matching');
 if(type!=='corrupt'){const select=mockQuery.mock.calls.find(([s])=>s.includes('FROM platform_feature_invites')&&s.includes('FOR UPDATE'));expect(select[0]).toContain('user_id IS NULL');expect(select[1]).toEqual(['franchise',id,email]);}
});
test.each(['unverified','verified','bound-other','bound-id'])('strict automatic sector invite %s keeps account and verification authority',async type=>{
 fixture({verified:type==='verified'||type==='bound-other',bound:type==='bound-other'?other:type==='bound-id'?id:null});
 await sectors.claimSectorInvite({inviteId,userId:id,email:'stale@example.test'});
 const select=mockQuery.mock.calls.find(([s])=>s.includes('FROM platform_sector_invites')&&s.includes('FOR UPDATE'));expect(select[0]).toContain('user_id IS NULL');expect(select[1]).toEqual([inviteId,id,['verified','bound-other'].includes(type)?email:'']);
 expect(mockQuery.mock.calls.some(([s])=>s.includes('UPDATE platform_sector_invites SET status'))).toBe(['verified','bound-id'].includes(type));
});
test('batch invite targets use exact current blind index; unknown typed address remains separate invite snapshot; corrupt mapped row stops batch',async()=>{
 const {selectInviteTargets}=require('../services/access/inviteContact');
 const query=jest.fn().mockResolvedValueOnce({rows:[account]}).mockResolvedValueOnce({rows:[account]});
 const out=await selectInviteTargets({query},[id],[email,'new@example.test']);
 expect(out).toEqual([{email,userId:id,language:undefined},{email:'new@example.test',userId:null,language:null}]);
 expect(query.mock.calls[0][0]).not.toMatch(/\bemail\b/);expect(query.mock.calls[1][0]).toContain('email_blind_index = ANY');expect(query.mock.calls[1][1][0][0]).toBe(account.email_blind_index);
 const corrupt={query:jest.fn().mockResolvedValueOnce({rows:[{...account,email_encrypted:otherContact.email_encrypted}]})};
 await expect(selectInviteTargets(corrupt,[],[email])).rejects.toBeTruthy();
});
test('feature request invite status uses only scoped authenticated owner and own/unbound separate snapshot',async()=>{
 const requestId=generateUserId();
 mockQuery.mockResolvedValueOnce({rows:[{id:requestId,user_id:id,feature_key:'franchise',__uc_grantee_id:id,__uc_grantee_deleted_at:null,__uc_grantee_email_encrypted:account.email_encrypted,__uc_grantee_email_blind_index:account.email_blind_index}]}).mockResolvedValueOnce({rows:[{request_id:requestId,invite_status:'sent'}]});
 const rows=await features.listRequests({featureKey:'franchise'});expect(rows).toEqual([{id:requestId,user_id:id,feature_key:'franchise',email,invite_status:'sent'}]);
 expect(mockQuery.mock.calls[0][0]).not.toMatch(/u\.email\b/);expect(mockQuery.mock.calls[1][0]).toContain('i.user_id IS NULL');expect(mockQuery.mock.calls[1][1]).toEqual([[requestId],['franchise'],[id],[email]]);
});

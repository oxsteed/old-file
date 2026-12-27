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

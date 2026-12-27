'use strict';
const {mockQuery,resetMocks}=require('./setup');
const features=require('../services/access/featureAccessService'),sectors=require('../services/access/sectorAccessService');
const registry=require('../services/access/featureRegistry');
const {generateUserId}=require('../security/contactFields');
const id=generateUserId(),other=generateUserId(),inviteId=generateUserId(),email='current@example.test';
const code='ABCDE-FGHJK',sectorCode='ABCD-EFGH-JKLM';
function fixture({bound=other,verified=true,accountEmail=email,active=true}={}){
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('FROM users WHERE id')&&sql.includes('FOR SHARE'))return {rows:[{id,email:accountEmail,email_verified:verified,is_active:active}]};
  if(sql.includes('FROM platform_feature_invites')&&sql.includes('WHERE feature_key')){
   const allowed=bound===params[1]||(!sql.includes('user_id IS NULL')||bound===null)&&params[2]===email;
   return {rows:allowed?[{id:inviteId,code_hash:features.hashCode('franchise',code),email,user_id:bound,attempts:0}]:[]};
  }
  if(sql.includes('FROM platform_sector_invites')&&sql.includes('FOR UPDATE')){
   const auto=sql.includes('WHERE id = $1'),userId=params[auto?1:0],address=params[auto?2:1];
   const allowed=bound===userId||(!sql.includes('user_id IS NULL')||bound===null)&&address===email;
   return {rows:allowed?[{id:inviteId,code_hash:sectors.hashSectorCode(sectorCode),sector_keys:['media'],email,user_id:bound}]:[]};
  }
  return {rows:[]};
 });
}
beforeEach(()=>{resetMocks();registry._resetForTests();});
test('feature code tied to another user ID cannot redeem by same asserted address',async()=>{
 fixture();await expect(features.redeemInvite({key:'franchise',code,user:{id,email}})).rejects.toMatchObject({code:'invite_invalid'});
 expect(mockQuery.mock.calls.some(([s])=>s.includes('INSERT INTO platform_feature_grants'))).toBe(false);
});
test('automatic claim requires current verified address and exact target precedence, stale address denied',async()=>{
 for(const opts of [{bound:other},{bound:null,verified:false},{bound:null,accountEmail:'changed@example.test'}]){
  resetMocks();registry._resetForTests();fixture(opts);
  const r=await sectors.claimSectorInvite({inviteId,userId:id,email});expect(r.sectors).toEqual([]);
  expect(mockQuery.mock.calls.some(([s])=>s.includes('UPDATE platform_sector_invites SET status'))).toBe(false);
 }
});
test('manual code proof for matching unbound current email and ID-bound target preserve existing behavior',async()=>{
 for(const bound of [null,id]){resetMocks();fixture({bound,verified:false});
 await expect(features.redeemInvite({key:'franchise',code,user:{id,email:'stale@example.test'}})).resolves.toMatchObject({redeemed:true});
 const account=mockQuery.mock.calls.findIndex(([s])=>s.includes('FROM users WHERE id')&&s.includes('FOR SHARE'));const invite=mockQuery.mock.calls.findIndex(([s])=>s.includes('FROM platform_feature_invites')&&s.includes('FOR UPDATE'));expect(account).toBeGreaterThanOrEqual(0);expect(account).toBeLessThan(invite);
 }
});

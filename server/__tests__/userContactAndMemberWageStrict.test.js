'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../security/businessMemberWageActivation',()=>Object.freeze({dualWrite:true,strictRead:true}));
const mockTeamAccess=jest.fn();
jest.mock('../utils/businessOwnership',()=>({...jest.requireActual('../utils/businessOwnership'),canAccessBusinessTeam:(...args)=>mockTeamAccess(...args)}));
jest.mock('../services/restaurantWorkforceScope',()=>({context:jest.fn().mockResolvedValue({}),staffClause:jest.fn().mockReturnValue('')}));
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {userContactColumns}=require('../security/contactFields');
const wage=require('../security/businessMemberWage');
const controller=require('../controllers/businessMembersController');
const OWNER='00000000-0000-4000-8000-000000000001',SELF='00000000-0000-4000-8000-000000000002',OTHER='00000000-0000-4000-8000-000000000003';
const ownId='9007199254740993',otherId='9007199254740994';
const env={OXSTEED_KEK:'32'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'33'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));
let prior;
beforeEach(()=>{
 resetMocks();prior=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
 mockTeamAccess.mockResolvedValue({id:7,owner_id:OWNER});
});
afterEach(()=>{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
function row(id,user,cents,projectContact=true){
 const binding={id,business_id:7},email=user===SELF?'self@fixture.invalid':'other@fixture.invalid';
 const contact=userContactColumns(user,{email,phone:null},env);
 return {id,user_id:user,wage_business_id:7,wage_membership_id:id,role:'employee',status:'active',invite_email:email,pay_rate_period:'hour',
  hourly_wage_cents_encrypted:wage.encode(binding,'hourly_wage_cents',null,env),pay_rate_cents_encrypted:wage.encode(binding,'pay_rate_cents',cents,env),
  __uc_member_id:projectContact?user:null,__uc_member_deleted_at:null,__uc_member_email_encrypted:projectContact?contact.email_encrypted:null,__uc_member_email_blind_index:projectContact?contact.email_blind_index:null};
}
async function list(viewer,permissions){
 const res={statusCode:200,status(c){this.statusCode=c;return this;},json(body){this.body=body;return this;}};
 await controller.listMembers({user:{id:viewer},params:{id:'7'},permissions:new Set(permissions)},res);return res;
}
test('joint strict contact and pay roster preserves independent own/payroll/team visibility and no legacy field projections',async()=>{
 mockQuery.mockResolvedValue({rows:[row(ownId,SELF,0),row(otherId,OTHER,3100,false)]});
 const self=await list(SELF,['business.view']);
 expect(self.statusCode).toBe(200);
 expect(self.body.members[0]).toMatchObject({member_email:'self@fixture.invalid',pay_rate_cents:0,restricted:{email:false,pay_rate:false}});
 expect(self.body.members[1]).toMatchObject({member_email:null,pay_rate_cents:null,restricted:{email:true,pay_rate:true}});
 const payroll=await list(SELF,['business.view','payroll.view']);
 expect(payroll.body.members[1]).toMatchObject({member_email:null,pay_rate_cents:3100,restricted:{email:true,pay_rate:false}});
 mockQuery.mockResolvedValue({rows:[row(ownId,SELF,0),row(otherId,OTHER,3100)]});
 const owner=await list(OWNER,['business.view']);
 expect(owner.body.members[1]).toMatchObject({member_email:'other@fixture.invalid',pay_rate_cents:3100});
 for(const res of [self,payroll,owner])expect(JSON.stringify(res.body)).not.toMatch(/__uc_|_encrypted|wage_business_id|wage_membership_id|hourly_wage_cents/);
 const [sql,params]=mockQuery.mock.calls[0];
 expect(sql).toContain('CASE WHEN u.id=$3 THEN u.email_encrypted');
 expect(sql).toContain('bm.business_id AS wage_business_id');
 expect(sql).not.toMatch(/u\.email\b|bm\.pay_rate_cents\b/);
 expect(params).toEqual([7,OWNER,SELF]);
});
test('joint strict forbidden row never decrypts corrupt wages; authorized corrupt contact or wage fails closed',async()=>{
 const own=row(ownId,SELF,0),denied={...row(otherId,OTHER,3100,false),pay_rate_cents_encrypted:'corrupt'};
 mockQuery.mockResolvedValue({rows:[own,denied]});
 expect((await list(SELF,['business.view'])).body.members[1].pay_rate_cents).toBeNull();
 expect((await list(SELF,['business.view','payroll.view'])).statusCode).toBe(500);
 mockQuery.mockResolvedValue({rows:[{...own,__uc_member_email_encrypted:'corrupt'}]});
 expect((await list(SELF,['business.view'])).statusCode).toBe(500);
});

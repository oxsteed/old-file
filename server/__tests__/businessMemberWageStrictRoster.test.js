'use strict';
const {mockQuery,resetMocks}=require('./setup');
// Use actual transaction wrapper around the synthetic pg client; setup's
// default transaction shortcut intentionally skips BEGIN/COMMIT/ROLLBACK.
jest.doMock('../utils/transaction',()=>jest.requireActual('../utils/transaction'));
jest.mock('../security/businessMemberWageActivation',()=>Object.freeze({dualWrite:true,strictRead:true}));
const mockTeamAccess=jest.fn();
jest.mock('../utils/businessOwnership',()=>({...jest.requireActual('../utils/businessOwnership'),canAccessBusinessTeam:(...args)=>mockTeamAccess(...args)}));
jest.mock('../services/restaurantWorkforceScope',()=>({context:jest.fn().mockResolvedValue({}),staffClause:jest.fn().mockReturnValue('')}));
const controller=require('../controllers/businessMembersController');
const wage=require('../security/businessMemberWage');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));
const OWNER='00000000-0000-4000-8000-000000000001',SELF='00000000-0000-4000-8000-000000000002',OTHER='00000000-0000-4000-8000-000000000003';
function row(id,user,pay){
 const r={id,business_id:7};
 return {id,user_id:user,wage_business_id:7,wage_membership_id:id,role:'employee',status:'active',invite_email:'fixture@example.invalid',member_email:'fixture@example.invalid',pay_rate_period:'hour',
 hourly_wage_cents_encrypted:wage.encode(r,'hourly_wage_cents',null,env),pay_rate_cents_encrypted:wage.encode(r,'pay_rate_cents',pay,env)};
}
let prior;
beforeEach(()=>{
 resetMocks();prior={OXSTEED_KEK:process.env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:process.env.OXSTEED_DEK_KEYRING};Object.assign(process.env,env);
 mockTeamAccess.mockResolvedValue({id:7,owner_id:OWNER});
 mockQuery.mockResolvedValue({rows:[row('9007199254740993',SELF,0),row('9007199254740994',OTHER,3100)]});
});
afterEach(()=>{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
async function list(viewer,perms){
 const res={statusCode:200,status(c){this.statusCode=c;return this;},json(b){this.body=b;return this;}};
 await controller.listMembers({user:{id:viewer},params:{id:'7'},permissions:new Set(perms)},res);return res;
}
test('actual strict roster controller preserves self/payroll/owner scope and DTO, excludes legacy SELECT',async()=>{
 const self=await list(SELF,['business.view']);expect(self.statusCode).toBe(200);
 expect(self.body.members[0].pay_rate_cents).toBe(0);expect(self.body.members[1].pay_rate_cents).toBeNull();
 expect(JSON.stringify(self.body)).not.toMatch(/encrypted|wage_business_id|wage_membership_id|3100/);
 const payroll=await list(SELF,['business.view','payroll.view']);expect(payroll.body.members[1].pay_rate_cents).toBe(3100);
 expect(payroll.body.members[1].member_email).toBeNull();
 const owner=await list(OWNER,['business.view']);expect(owner.body.members[1].pay_rate_cents).toBe(3100);
 expect(owner.body.members[1].hourly_wage_cents).toBeUndefined();
 const sql=mockQuery.mock.calls[0][0];expect(sql).toContain('bm.business_id AS wage_business_id');expect(sql).not.toMatch(/bm\.pay_rate_cents\b/);
});
test('corrupt unauthorized rate stays redacted, authorized read fails closed without returning values',async()=>{
 mockQuery.mockResolvedValue({rows:[row('9007199254740993',SELF,0),{...row('9007199254740994',OTHER,3100),pay_rate_cents_encrypted:'corrupt'}]});
 const self=await list(SELF,['business.view']);expect(self.statusCode).toBe(200);expect(self.body.members[1].pay_rate_cents).toBeNull();
 const owner=await list(OWNER,['business.view']);expect(owner.statusCode).toBe(500);expect(owner.body).toEqual({error:'Failed to load members'});
});
test('actual staged invite and rehire controller write exact derived fields within existing transaction and retain redaction',async()=>{
 require('../services/restaurantWorkforceScope').context.mockResolvedValue(null);
 const priorId='9007199254740993',newId='9007199254740999';
 const prior={id:priorId,business_id:7,role:'employee',invite_email:'fixture@example.invalid',job_role:null,pay_rate_period:'hour',hourly_wage_cents:2500,pay_rate_cents:3100,wage_membership_id:priorId};
 for(const field of wage.FIELDS)prior[field+'_encrypted']=wage.encode(prior,field,prior[field],env);
 let created,corrupt=false;
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('FROM users WHERE'))return {rows:[{id:OTHER,email:'fixture@example.invalid',first_name:'Fixture'}]};
  if(sql.includes('SELECT id, status FROM business_members'))return {rows:[]};
  if(sql.includes('SELECT id,business_id,role,invite_email,job_role,pay_rate_period FROM business_members'))return {rows:[{id:priorId,business_id:7,role:'employee',invite_email:'fixture@example.invalid',job_role:null,pay_rate_period:'hour'}]};
  if(sql.includes('FROM business_members bm LEFT JOIN business_member_wage_private')){
    if(params[0]===priorId)return {rows:[corrupt?{...prior,pay_rate_cents_encrypted:'bad'}:prior]};
    return {rows:[{...created,wage_membership_id:null,hourly_wage_cents_encrypted:null,pay_rate_cents_encrypted:null}]};
  }
  if(sql.includes('INSERT INTO business_members')){
    const rehire=sql.includes('hourly_wage_cents');
    created={id:newId,business_id:7,member_id:OTHER,role:'employee',status:'pending',invite_email:'fixture@example.invalid',job_role:null,
     pay_rate_cents:params[6],pay_rate_period:params[7],hourly_wage_cents:rehire?params[8]:null};
    return {rows:[created]};
  }
  if(sql.includes('FROM staff_offboarding_records')||sql.includes('FROM restaurant_training_completions'))return {rows:[]};
  return {rows:[{id:'fixture'}],rowCount:1};
 });
 const run=async(handler,body,perms)=>{
  const res={statusCode:200,status(c){this.statusCode=c;return this;},json(b){this.body=b;return this;}};
  await handler({user:{id:SELF,email:'self@example.invalid'},params:{id:'7'},business:{id:7,owner_id:OWNER,business_name:'Fixture',effective_role:'manager'},body,permissions:new Set(perms)},res);return res;
 };
 // resolveActorRole consumes access role supplied by business middleware
 const invite=await run(controller.inviteMember,{email:'fixture@example.invalid',role:'employee',pay_rate_cents:0,pay_rate_period:'hour'},['team.invite']);
 expect(invite.statusCode).toBe(201);
 expect(invite.body.member.pay_rate_cents).toBeNull();
 const inviteCipher=mockQuery.mock.calls.find(([sql])=>sql.includes('INSERT INTO business_member_wage_private'))[1];
 expect(wage.decode({id:newId,business_id:7,hourly_wage_cents_encrypted:inviteCipher[1]},'hourly_wage_cents',env)).toBeNull();
 expect(wage.decode({id:newId,business_id:7,pay_rate_cents_encrypted:inviteCipher[2]},'pay_rate_cents',env)).toBe(0);
 mockQuery.mockClear();
 const rehire=await run(controller.rehireMember,{user_id:OTHER},['team.invite','payroll.view']);
 expect(rehire.statusCode).toBe(201);expect(rehire.body.member.pay_rate_cents).toBe(3100);
 const rehireCipher=mockQuery.mock.calls.find(([sql])=>sql.includes('INSERT INTO business_member_wage_private'))[1];
 expect(wage.decode({id:newId,business_id:7,pay_rate_cents_encrypted:rehireCipher[2]},'pay_rate_cents',env)).toBe(3100);
 expect(()=>wage.decode({id:priorId,business_id:7,pay_rate_cents_encrypted:rehireCipher[2]},'pay_rate_cents',env)).toThrow();
 expect(mockQuery.mock.calls.some(([sql])=>sql==='COMMIT')).toBe(true);
 corrupt=true;mockQuery.mockClear();
 const denied=await run(controller.rehireMember,{user_id:OTHER},['team.invite']);
 expect(denied.statusCode).toBe(500);
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO business_members'))).toBe(false);
 expect(mockQuery.mock.calls.some(([sql])=>sql==='ROLLBACK')).toBe(true);
});

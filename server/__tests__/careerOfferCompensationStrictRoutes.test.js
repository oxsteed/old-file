'use strict';
require('./setup');
jest.mock('../security/careerOfferCompensationActivation',()=>({dualWrite:true,strictRead:true}));
jest.mock('../services/careers/access',()=>({
 ...jest.requireActual('../services/careers/access'),
 assertCanManageOpening:jest.fn(),
 resolveHiringAccess:jest.fn(),
}));
jest.mock('../services/team/membership',()=>({activateHireMembership:jest.fn()}));
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
process.env.OXSTEED_KEK='31'.repeat(32);
process.env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'fixture'}));
const compensation=require('../security/careerOfferCompensation');
const common=require('../controllers/careers/common');
const privacy=require('../services/careers/privacy');
const onboarding=require('../services/careers/onboardingRun');
const access=require('../services/careers/access');
const membership=require('../services/team/membership');
const id='9007199254740993',app='9007199254740995',owner='00000000-0000-4000-8000-000000000001',worker='00000000-0000-4000-8000-000000000002';
function row(){
 const r={id,application_id:app,compensation_offer_id:id,compensation_snapshot_shape:'object',compensation_snapshot_rest:{title:'Synthetic'},status:'accepted',currency_code:'JPY',pay_period:'hourly'};
 for(const [f,v] of [['compensation','20.00'],['pay_cents','1999'],['snapshot_pay',{kind:'number',value:1998}]])r[f+'_encrypted']=compensation.encode(r,f,v);
 return r;
}
beforeEach(()=>jest.clearAllMocks());
test('authorized employer lock hydrates exact terms after application access; denies unauthorized even corrupt shadow',async()=>{
 const r=row(),a={id:app,opening_id:'2',employer_type:'business',business_id:7,preferred_location_ids:[11],opening_location_ids:[11]};
 const query=jest.fn().mockResolvedValueOnce({rows:[r]}).mockResolvedValueOnce({rows:[a]});
 access.assertCanManageOpening.mockResolvedValueOnce({kind:'business',scope:{mode:'store',locationIds:[11]}});
 const result=await common.offerWithAccess({query},{user:{id:owner}},id);
 expect(result.offer).toEqual({id,application_id:app,status:'accepted',currency_code:'JPY',pay_period:'hourly',compensation:'20.00',pay_cents:'1999',accepted_terms_snapshot:{title:'Synthetic',pay_cents:1998}});
 expect(query.mock.calls[0][0]).toContain('FOR UPDATE OF of');
 expect(query.mock.calls[0][0]).not.toMatch(/\bof\.(compensation|pay_cents)\b/);
 expect(query.mock.calls[1][1]).toEqual([app]);
 const denied=jest.fn().mockResolvedValueOnce({rows:[{...r,pay_cents_encrypted:'corrupt'}]}).mockResolvedValueOnce({rows:[a]});
 access.assertCanManageOpening.mockResolvedValueOnce({kind:'business',scope:{mode:'store',locationIds:[12]}});
 await expect(common.offerWithAccess({query:denied},{user:{id:owner}},id)).rejects.toMatchObject({statusCode:404});
});
test('privacy export selects exact owned applications and omits internal offer id and ciphertext; corrupt own terms fail',async()=>{
 const r=row();
 const db={query:jest.fn(async(sql,args)=>{
   if(sql.includes('FROM career_applications a JOIN career_openings'))return {rows:[{id:app}]};
   if(sql.includes('FROM career_offers of'))return {rows:[r]};
   return {rows:[]};
 })};
 const result=await privacy.exportData(db,worker);
 expect(result.careers.offers).toEqual([{application_id:app,status:'accepted',currency_code:'JPY',pay_period:'hourly',pay_cents:'1999',accepted_terms_snapshot:{title:'Synthetic',pay_cents:1998}}]);
 const call=db.query.mock.calls.find(([sql])=>sql.includes('FROM career_offers of'));
 expect(call[0]).toContain("of.status <> 'awaiting_approval'");expect(call[1]).toEqual([[app]]);
 expect(call[0]).not.toMatch(/\bof\.(compensation|pay_cents)\b/);
 r.snapshot_pay_encrypted='corrupt';
 await expect(privacy.exportData(db,worker)).rejects.toThrow('Career offer compensation encryption unavailable');
});
test('onboarding handler preserves exact hourly member rate after current creator grant, rejects cross-application/corrupt before member activation',async()=>{
 const r=row(),ctx={...r,id:'5',offer_id:id,compensation_application_id:app,offer_created_by:owner,business_id:7,owner_id:owner,user_id:worker,email:'fixture@example.invalid',team_role:'employee',path_stage:'part_time'};
 const db={query:jest.fn().mockResolvedValue({rows:[]})};
 access.resolveHiringAccess.mockResolvedValue({isOwner:true,canHire:true});
 membership.activateHireMembership.mockResolvedValue({member:{id:'6'},created:false,rehired:false});
 await expect(onboarding.handlers.membership(db,ctx)).resolves.toMatchObject({status:'done'});
 expect(membership.activateHireMembership).toHaveBeenCalledWith(db,expect.objectContaining({businessId:7,userId:worker,careerOfferId:id,payRateCents:1999,payRatePeriod:'hour'}));
 membership.activateHireMembership.mockClear();
 await expect(onboarding.handlers.membership(db,{...ctx,compensation_application_id:'8'})).rejects.toThrow('Offer compensation unavailable');
 await expect(onboarding.handlers.membership(db,{...ctx,pay_cents_encrypted:'corrupt'})).rejects.toThrow('Career offer compensation encryption unavailable');
 access.resolveHiringAccess.mockResolvedValue({canHire:false});
 await expect(onboarding.handlers.membership(db,{...ctx,pay_cents_encrypted:'corrupt'})).rejects.toThrow('can no longer hire');
 expect(membership.activateHireMembership).not.toHaveBeenCalled();
});

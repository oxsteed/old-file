'use strict';
require('./setup');
jest.mock('../security/careerOfferCompensationActivation',()=>({dualWrite:true,strictRead:true}));
jest.mock('../security/careerOpeningBackgroundActivation',()=>Object.freeze({dualWrite:true,strictRead:true}));
jest.mock('../services/careers/access',()=>({
 ...jest.requireActual('../services/careers/access'),assertCanManageOpening:jest.fn(),
}));
const compensation=require('../security/careerOfferCompensation'),bg=require('../security/careerOpeningBackground');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'29'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'jointfixture'}));
const common=require('../controllers/careers/common'),checks=require('../services/careers/backgroundChecks');
const access=require('../services/careers/access');
const id='9007199254740993',app='9007199254740995',opening='9007199254740997',owner='00000000-0000-4000-8000-000000000001',worker='00000000-0000-4000-8000-000000000002';
let prior;
beforeEach(()=>{jest.clearAllMocks();prior=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);});
afterEach(()=>{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
function fixture(){
 const o={id,application_id:app,compensation_offer_id:id,compensation_snapshot_shape:null,compensation_snapshot_rest:null,status:'pending',currency_code:'JPY',pay_period:'hourly'};
 for(const [f,v] of [['compensation','20.00'],['pay_cents','1999'],['snapshot_pay',{kind:'sql-null'}]])o[f+'_encrypted']=compensation.encode(o,f,v);
 const a={id:app,opening_id:opening,opening_row_id:opening,bg_opening_id:opening,employer_type:'business',business_id:7,preferred_location_ids:[11],opening_location_ids:[11],background_check_required:true,opening_country:'US',user_id:worker,stage:'offer',applicant_email:'fixture@example.invalid'};
 a.background_check_package_encrypted=bg.encode(opening,bg.FIELDS[0],'synthetic/package',env);
 a.background_check_reason_encrypted=bg.encode(opening,bg.FIELDS[1],'synthetic private reason',env);
 return {o,a};
}
test('joint offer and opening private config stage: employer scope first; strict terms and nonenumerable config preserve exact provider request contract',async()=>{
 const {o,a}=fixture();
 const query=jest.fn().mockResolvedValueOnce({rows:[o]}).mockResolvedValueOnce({rows:[a]})
 .mockResolvedValueOnce({rows:[{id,status:'pending'}]}).mockResolvedValueOnce({rows:[]});
 access.assertCanManageOpening.mockResolvedValueOnce({kind:'business',scope:{mode:'store',locationIds:[11]}});
 const result=await common.offerWithAccess({query},{user:{id:owner}},id);
 expect(result.offer).toMatchObject({compensation:'20.00',pay_cents:'1999',currency_code:'JPY'});
 expect(JSON.stringify(result)).not.toMatch(/_encrypted|synthetic\/package|synthetic private reason/);
 expect(Object.getOwnPropertySymbols(result.app)).toHaveLength(1);
 expect(query.mock.calls[0][0]).not.toMatch(/of\.(compensation|pay_cents)\b/);
 expect(query.mock.calls[1][0]).not.toMatch(/o\.background_check_(package|reason)\b/);
 const inviteImpl=jest.fn(async()=>({candidateId:'fixture',invitationId:'fixture',invitationUrl:null}));
 await expect(checks.requestCheck({query},{app:result.app,settings:{background_checks_enabled:true,permissible_purpose_certified_at:'fixture',checkr_account_ref:'fixture'},actor:{id:owner},inviteImpl})).rejects.toMatchObject({code:'background_check_invitation_unavailable'});
 expect(inviteImpl).toHaveBeenCalledWith(expect.objectContaining({packageSlug:'synthetic/package'}));
 expect(query.mock.calls[2][0]).toContain('SELECT id,status FROM career_offers');
 expect(query.mock.calls[2][0]).not.toMatch(/pay_cents|compensation|SELECT\s+\*/);
 expect(query.mock.calls[2][1]).toEqual([app]);
});
test('foreign employer scope refuses before authenticating corrupted offer or private config',async()=>{
 const {o,a}=fixture();
 const query=jest.fn().mockResolvedValueOnce({rows:[{...o,pay_cents_encrypted:'corrupt'}]}).mockResolvedValueOnce({rows:[{...a,background_check_package_encrypted:'corrupt'}]});
 access.assertCanManageOpening.mockResolvedValueOnce({kind:'business',scope:{mode:'store',locationIds:[12]}});
 await expect(common.offerWithAccess({query},{user:{id:owner}},id)).rejects.toMatchObject({statusCode:404});
 expect(query).toHaveBeenCalledTimes(2);
});

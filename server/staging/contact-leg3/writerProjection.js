'use strict';
// Unmounted, non-operational successor to #1487. No DB connection, SQL,
// provider, activation path, or production writer. Only authenticated
// canonical tuples supplied by explicit isolated synthetic fixtures.
const {createUserContactReader}=require('../../security/userContactRead');
const {keyringStatus,validateKeyringOrThrow,bootstrapKeyId,classifyCiphertext}=require('../../utils/encryptionKeyring');
const {blindIndexKeySource}=require('../../utils/blindIndex');

const ACTIVATION=Object.freeze({encryptedWrites:false,productionProjectionAuthorized:false});
const ORDINARY='ordinary', PRACTICE='isolated_practice';
const define=(source,lines,kind,scope=ORDINARY)=>Object.freeze({source,lines:Object.freeze(lines),kind,scope});
const SITES=Object.freeze({
  'admin-self-profile':define('controllers/adminSelfSettingsController.js',[134],'optional_phone'),
  'agent-create':define('controllers/agentOnboardingController.js',[465],'insert_both'),
  'registration-verify':define('controllers/authController.js',[1940],'insert_both'),
  'auth-profile':define('controllers/authController.js',[2629],'optional_phone'),
  'email-change-confirm':define('controllers/authController.js',[2987],'email'),
  'helper-register':define('controllers/helperRegistrationController.js',[413],'insert_both'),
  'helper-onboarding-profile':define('controllers/helperRegistrationController.js',[606],'phone'),
  'mobile-profile':define('controllers/mobileController.js',[1083],'optional_phone'),
  'super-admin-create':define('controllers/superAdminController.js',[1743],'insert_email'),
  'super-admin-profile':define('controllers/superAdminController.js',[5347],'dynamic'),
  'super-admin-user-create':define('controllers/superAdminUserController.js',[393],'insert_both'),
  'super-admin-user-edit':define('controllers/superAdminUserController.js',[764],'dynamic'),
  'ordinary-user-create':define('models/userModel.js',[148],'insert_both'),
  'retained-restoration':define('security/userContactRestoration.js',[99],'blocked'),
  'admin-request-create':define('services/adminAccountRequestService.js',[256],'insert_email'),
  'admin-phone-otp':define('services/adminPhoneVerificationService.js',[196,249],'verified_phone'),
  'station-provisional-create':define('services/creditStationsService.js',[1130],'insert_both'),
  'broad-legacy-sweeper':define('services/encryptionRotationSweeper.js',[701],'blocked'),
  'investor-invite-create':define('services/investorInvitationService.js',[303],'insert_both'),
  'lender-invite-create':define('services/lender/inviteService.js',[276],'insert_email'),
  'sms-phone-otp':define('services/smsNotificationService.js',[390,427],'verified_phone'),
  'practice-world-create':define('services/practiceWorldService.js',[258],'insert_email',PRACTICE),
});
const FIELDS=Object.freeze({email:'is_internal_contact_domain',phone:'contact_phone_us_shape'});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRACTICE_EMAIL=/^practice-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(?:customer|helper|business_owner|restaurant_owner|restaurant_manager|restaurant_staff|consultant|tool_owner|logistics|restaurant_runner|investor|lender)@users\.invalid$/;
const own=(obj,k)=>Object.hasOwn(obj,k);
function refuse(){ const e=Error('Contact leg3 staged projection unavailable');e.code='contact_leg3_projection_unavailable';throw e; }
function assert(ok){if(!ok)refuse();}
function metadata(field,value) {
  return field==='email'?value.toLowerCase().endsWith('@oxsteed.internal'):
    /^\+1[0-9]{10}$/.test(String(value??'').replace(/[^0-9+]/g,''));
}
function keyPosture(env){
  try{
    assert(env&&typeof env==='object');
    const status=keyringStatus(env);
    assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&
      typeof status.activeKeyIds?.contact==='string'&&status.activeKeyIds.contact!==bootstrapKeyId('contact')&&
      blindIndexKeySource(env)==='dedicated');
    validateKeyringOrThrow(env);
    return status.activeKeyIds.contact;
  }catch{refuse();}
}
function fieldsFor(kind,tuple){
  const present=Object.keys(FIELDS).filter(f=>own(tuple,f));
  switch(kind){
    case 'insert_both':assert(present.join(',')==='email,phone');break;
    case 'insert_email':
    case 'email':assert(present.join(',')==='email');break;
    case 'phone':
    case 'verified_phone':assert(present.join(',')==='phone');break;
    case 'optional_phone':assert(present.length===0||present.join(',')==='phone');break;
    case 'dynamic':assert(present.length>0);break;
    default:refuse();
  }
  return present;
}
// Always refuses, regardless of source input, environment or supplied proof.
// A future independently reviewed writer must establish actual authority.
function projectRuntimeWrite(){refuse();}
function projectSyntheticWrite(input){
  try{
    assert(input&&Object.getPrototypeOf(input)===Object.prototype&&Object.keys(input).length===5&&
      ['site','scope','rowId','tuple','env'].every(k=>own(input,k)));
    const {site,scope,rowId,tuple,env}=input;
    assert(typeof site==='string'&&own(SITES,site));
    const contract=SITES[site];
    assert(contract.scope===scope&&contract.kind!=='blocked');
    assert(typeof rowId==='string'&&UUID.test(rowId)&&tuple&&Object.getPrototypeOf(tuple)===Object.prototype&&tuple.id===rowId);
    const fields=fieldsFor(contract.kind,tuple);
    const allowed=['id',...fields.flatMap(f=>[f,f+'_encrypted',f+'_blind_index'])];
    assert(Object.keys(tuple).length===allowed.length&&allowed.every(k=>own(tuple,k)));
    // No source-only proposal can infer a real key posture from a fixture;
    // explicit, isolated fixture key material only. Never defaults to env.
    const expectedKeyId=keyPosture(env);
    const reader=createUserContactReader({encrypted:true,env});
    const columns={};
    for(const field of fields){
      const plain=tuple[field];
      assert(plain===null||(typeof plain==='string'&&plain.length>0));
      if(field==='email')assert(typeof plain==='string'&&plain.trim().toLowerCase()===plain);
      if(field==='phone'&&plain!==null)assert(plain.trim()===plain);
      const hydrated=reader.hydrate(tuple,[field],{rowId})[field];
      assert(hydrated===plain);
      if(plain!==null)assert(classifyCiphertext(tuple[field+'_encrypted']).keyId===expectedKeyId);
      // Optional update's null is the preexisting omitted/keep sentinel,
      // never a request to clear. Explicit dynamic phone NULL remains clear.
      if(contract.kind==='optional_phone'&&plain===null)continue;
      if(contract.kind==='verified_phone'||contract.kind==='phone')assert(plain!==null);
      columns[FIELDS[field]]=metadata(field,plain);
      columns[field+'_encrypted']=tuple[field+'_encrypted'];
      columns[field+'_blind_index']=tuple[field+'_blind_index'];
    }
    if(contract.kind==='insert_email'){
      columns.contact_phone_us_shape=false;
      columns.phone_encrypted=null;
      columns.phone_blind_index=null;
    }
    if(scope===PRACTICE)assert(PRACTICE_EMAIL.test(tuple.email));
    return Object.freeze({
      syntheticOnly:true,site,scope,columns:Object.freeze(columns),
      canWrite:false,canActivate:false,operationalCoverageProven:false,
      // Canonical projection excludes verified aliases. OTP's existing
      // authorized alias write must be tested separately; no alias widened.
      verifiedAliasPolicy:contract.kind==='verified_phone'?'preserve_existing_otp_only':'unchanged',
    });
  }catch{refuse();}
}
module.exports={ACTIVATION,SITES,projectRuntimeWrite,projectSyntheticWrite};

'use strict';
// Actual Career service adapters with disposable fixture-only dependencies.
// Compile exact local source with two named literals changed only inside
// this process. Repository/runtime source remains hard OFF.
const assert=require('node:assert/strict'),Module=require('node:module'),path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
process.env.NODE_ENV='test';
const root=fs.realpathSync(path.join(__dirname,'..'));
const appfile=path.join(root,'services/careers/applications.js'),privfile=path.join(root,'services/careers/privacy.js'),retentionfile=path.join(root,'services/careers/retention.js');
const coverfile=path.join(root,'security/careerApplicationCoverLetter.js'),pending=require(path.join(root,'security/careerGuestApplicationPayload.js'));
const off=require(coverfile),ring=require(path.join(root,'utils/encryptionKeyring.js'));
const env={OXSTEED_KEK:'91'.repeat(32),ENCRYPTION_KEY:'92'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'careercover'}));
process.env={...process.env,...env};
assert.deepEqual([off.COMPATIBLE_READ_ACTIVE,off.WRITE_ACTIVE,off.STRICT_READ_ACTIVE,off.CUTOVER_APPROVED],[false,false,false,false]);
const raw=fs.readFileSync(coverfile,'utf8');
function fixtureFamily(strict){
 let source=raw;
 for(const flag of ['COMPATIBLE_READ_ACTIVE','WRITE_ACTIVE',...(strict?['STRICT_READ_ACTIVE','CUTOVER_APPROVED']:[])]){
  const literal='const '+flag+'=false;';assert.equal(source.split(literal).length,2);
  source=source.replace(literal,'const '+flag+'=true;');
 }
 const fixture=new Module(coverfile,module);fixture.filename=coverfile;fixture.paths=module.paths;fixture._compile(source,coverfile);return fixture.exports;
}
const writer=fixtureFamily(false),strict=fixtureFamily(true);
let active=off,notices=0;
const original=Module._load;
const screenerActors=[];
const dummyAsync=async()=>{},fixtureAppError=class extends Error{constructor(message,status,code){super(message);this.status=status;this.code=code;}};
Module._load=function(request,parent,...rest){
 if(parent?.filename===appfile){
  if(request==='../../security/careerApplicationCoverLetter')return active;
  if(request==='../../security/careerGuestApplicationPayload')return pending;
  if(request==='../../security/careerScreenerAnswers')return original.call(this,request,parent,...rest);
  if(request==='../../security/careerOpeningBackground'||request==='../../security/careerOfferCompensation')return {mode:{strictRead:false}};
  if(request==='../../security/userContactRead')return {userContactRead:{project:()=> 'email,phone',hydrate:v=>v}};
  if(request==='../../utils/logger')return {warn(){},info(){}};
  if(request==='../../middleware/errorHandler')return {AppError:fixtureAppError};
  if(request==='./resumeReferences')return {loadResumeSnapshotProfile:async()=>null};
  if(request==='./ageGate')return {assertAdult:dummyAsync};
  if(request==='./profileFacts')return {factsForViewer:async()=>({facts:[]})};
  if(request==='./shareLedger')return {shareWithApplication:async()=>({id:'1'})};
  if(request==='./notify')return {notifyApplicant:async()=>{notices++;},notifyHiringTeam:async()=>{notices++;},hiringWorkspaceUrl:()=>'/fixture'};
  if(request==='./marketplace/screeners')return {evaluateAnswers:async()=>({answers:null,passed:true}),prepareOutcomeIfActive:async(_db,o)=>{screenerActors.push({phase:'prepare',actor:o.actor});return null;},applyOutcome:async(_db,o)=>{screenerActors.push({phase:'apply',actor:o.actor});return {autoRejected:false};}};
  if(['./validation','../careerCatalog','crypto'].includes(request))return original.call(this,request,parent,...rest);
  return {};
 }
 if(parent?.filename===privfile){
  if(request==='../../security/careerApplicationCoverLetter')return active;
  if(request==='../../security/careerScreenerAnswers')return original.call(this,request,parent,...rest);
  if(request==='../../security/careerOfferCompensation')return {mode:{strictRead:false}};
  return {};
 }
 if(parent?.filename===retentionfile)return {};
 if(parent?.filename===path.join(root,'services/careers/validation.js')&&request==='../../middleware/errorHandler')return {AppError:fixtureAppError};
 return original.call(this,request,parent,...rest);
};
const id='9007199254740993',uid='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002';
const opening={id:'7',is_accepting:true,allow_guest_applications:true,location_ids:[],title:'Synthetic opening',country_code:'US'};
const text='Synthetic private cover letter مثال',token='synthetic-token-fixture',tokenHash=crypto.createHash('sha256').update(token).digest('hex');
const payload={first_name:'Synthetic',last_name:'Guest',phone:null,resume_url:null,city:null,authorized_to_work:true,needs_sponsorship:false,
 preferred_location_ids:[],languages:[],cover_letter:text,accommodation_requested:false,ai_notice_shown:false,screener:null};
function services(family){
 active=family;delete require.cache[appfile];delete require.cache[privfile];
 return {apps:require(appfile),privacy:require(privfile)};
}
function dbFixture({guest=false,protectedWrite=false,drift=false,afterDrift=false,lateDrift=false}={}){
 let row=null,privateWrites=0;
 const request={id:'9007199254740994',opening_id:'7',email:'fixture@example.invalid',token_hash:tokenHash,locale:'en',expires_at:new Date(Date.now()+60000),confirmed_at:null,
  payload:pending.testOnly.encodePrivateText(payload,'9007199254740994',{openingId:'7',tokenHash},env)};
 const query=async(sql,params=[])=>{
  if(sql.includes('WHERE token_hash = $1 AND opening_id = $2 FOR UPDATE'))return {rows:params[0]===tokenHash&&String(params[1])==='7'?[request]:[]};
  if(sql.includes('pg_advisory_xact_lock'))return {rows:[]};
  if(sql.includes('SELECT COUNT(*)::int AS n FROM career_applications'))return {rows:[{n:0}]};
  if(sql.includes('preferred_language FROM users'))return {rows:[{id:uid,first_name:'Synthetic',last_name:'User',email:'fixture@example.invalid',preferred_language:'en'}]};
  if(sql.includes('SELECT id,status,moderation_status'))return {rows:[{id:'7',status:'open',moderation_status:'ok',in_window:true,allow_guest_applications:true}]};
  if(sql.includes('COALESCE(MAX(applicant_number)'))return {rows:[{n:1}]};
  if(sql.includes('INSERT INTO career_applications')){
   const initial=guest?params[8]:params[12];assert.equal(initial,protectedWrite?null:text);
   row={id,opening_id:'7',user_id:guest?null:uid,is_guest:guest,anonymized_at:null,cover_letter:initial,stage:'received',created_text:'synthetic',updated_text:'synthetic',transaction_id:'123'};
   return {rows:[{...row}],rowCount:1};
  }
  if(sql.includes('UPDATE career_guest_apply_requests SET confirmed_at')){assert.deepEqual(params,[request.id,id]);request.confirmed_at=new Date();request.application_id=id;return {rowCount:1,rows:[]};}
  if(sql.includes('FROM public.career_applications WHERE id=$1 AND opening_id=$2 FOR UPDATE'))return {rows:[{...row}],rowCount:1};
  if(sql.includes('SELECT id FROM public.career_openings'))return {rows:[{id:'7'}],rowCount:1};
  if(sql.includes('SELECT 1 FROM public.users')){assert.deepEqual(params,[uid]);return {rows:[{}],rowCount:1};}
  if(sql.includes('SELECT 1 FROM public.career_guest_apply_requests')){assert.deepEqual(params,[request.id,'7',id,tokenHash]);assert(request.confirmed_at);return {rows:[{}],rowCount:1};}
  if(sql.includes('UPDATE public.career_applications SET cover_letter=$3')){
   assert.equal(params[5],'123');assert.match(params[2],/^oxsteed-cover-letter-v1:v2\.jsonb-careercover\./);
   assert(!JSON.stringify(params).includes(text));privateWrites++;row.cover_letter=params[2];
   const returned={...row,...(drift?{cover_letter:'not the persisted envelope'}:{})};
   if(afterDrift)row.cover_letter='not the persisted envelope';
   return {rowCount:1,rows:[returned]};
  }
  if(sql.includes('UPDATE career_applications SET share_event_id')||sql.includes('INSERT INTO career_application_events')){if(lateDrift)row.cover_letter='not the persisted envelope';return {rows:[],rowCount:1};}
  throw Error('Unexpected synthetic query');
 };
 return {query,stored:()=>row,writes:()=>privateWrites};
}
(async()=>{
 const legacy=services(off),legacyDB=dbFixture();
 const input={opening,user:{id:uid},body:{authorized_to_work:true,needs_sponsorship:false,cover_letter:text}};
 assert.equal((await legacy.apps.applyAsUser(legacyDB,input)).cover_letter,text);assert.equal(legacyDB.writes(),0);
 const {apps,privacy}=services(writer);
 const userDB=dbFixture({protectedWrite:true});
 const applied=await apps.applyAsUser(userDB,input);assert.equal(applied.cover_letter,text);assert.equal(userDB.writes(),1);
 assert.deepEqual(screenerActors.slice(-2),[{phase:'prepare',actor:{kind:'user',userId:uid}},{phase:'apply',actor:{kind:'user',userId:uid}}]);
 assert.equal(writer.readCoverLetter(userDB.stored().cover_letter,id,{openingId:'7'}),text);
 const guestDB=dbFixture({guest:true,protectedWrite:true});
 assert.deepEqual(await apps.confirmGuestApplication(guestDB,{opening,token}),{application_id:id,replayed:false});assert.equal(guestDB.writes(),1);
 const guestActor={kind:'guest',requestId:'9007199254740994',tokenHash};
 assert.deepEqual(screenerActors.slice(-2),[{phase:'prepare',actor:guestActor},{phase:'apply',actor:guestActor}]);
 const actorCount=screenerActors.length;
 assert.deepEqual(await apps.confirmGuestApplication(guestDB,{opening,token}),{application_id:id,replayed:true});assert.equal(guestDB.writes(),1);assert.equal(screenerActors.length,actorCount);
 await assert.rejects(apps.confirmGuestApplication(guestDB,{opening:{...opening,id:'8'},token}),/expired/);
 const noticeBefore=notices;
 await assert.rejects(apps.applyAsUser(dbFixture({protectedWrite:true,drift:true}),input),/unauthenticated/);
 assert.equal(notices,noticeBefore);
 for(const anomaly of [{afterDrift:true},{lateDrift:true}]){
  await assert.rejects(apps.applyAsUser(dbFixture({protectedWrite:true,...anomaly}),input),/unauthenticated/);
  assert.equal(notices,noticeBefore);
 }
 const row={...userDB.stored(),hide_identity_until_offer:true,stage:'offer'},hidden={...row,stage:'screening',cover_letter:'oxsteed-cover-letter-v1:invalid'};
 assert.equal(apps.presentForEmployer(hidden).cover_letter,null);
 assert.equal(apps.presentForEmployer(row).cover_letter,text);
 assert.throws(()=>apps.presentForEmployer({...row,opening_id:'8'}),/unauthenticated/);
 const exported=await privacy.exportData({query:async(sql,params)=>{
  if(sql.includes('FROM career_applications a JOIN career_openings')){assert(sql.includes('WHERE a.user_id = $1'));assert.deepEqual(params,[uid]);return {rows:[row]};}
  return {rows:[]};
 }},uid);
 assert.equal(exported.careers.applications[0].cover_letter,text);
 assert(!exported.careers.applications[0].cover_letter.includes('v2.'));
 const strictServices=services(strict);
 assert.equal(strictServices.apps.presentForEmployer(row).cover_letter,text);
 assert.equal(strictServices.apps.presentForEmployer(hidden).cover_letter,null);
 assert.throws(()=>strictServices.apps.presentForEmployer({...row,cover_letter:'legacy'}),/unauthenticated/);
 assert.throws(()=>strictServices.apps.presentForEmployer({...row,anonymized_at:new Date()}),/unauthenticated/);
 const otherExport=await strictServices.privacy.exportData({query:async(sql,params)=>{
  if(sql.includes('FROM career_applications a JOIN career_openings')){assert(sql.includes('WHERE a.user_id = $1'));assert.deepEqual(params,[other]);}
  return {rows:[]};
 }},other);
 assert.deepEqual(otherExport.careers.applications,[]);
 const retention=require(retentionfile);
 let eraseWrites=0,guestDeleted=false;
 const retentionDB=held=>({query:async(sql,params)=>{
  assert.deepEqual(params,[id]);
  if(sql.includes('SELECT resume_storage_key,legal_hold,anonymized_at'))return {rows:[{resume_storage_key:null,legal_hold:held,anonymized_at:null}]};
  eraseWrites++;
  if(sql.includes('UPDATE career_applications')&&sql.includes('anonymized_at = NOW()')){assert(sql.includes('cover_letter = NULL'));assert(sql.includes('legal_hold=FALSE'));return {rows:[{id}]};}
  if(sql.includes('DELETE FROM career_guest_apply_requests'))guestDeleted=true;
  return {rows:[]};
 }});
 assert.deepEqual(await retention.anonymizeApplication(retentionDB(true),id),{anonymized:false,resumeKey:null});
 assert.equal(eraseWrites,0);assert.equal(guestDeleted,false);
 assert.deepEqual(await retention.anonymizeApplication(retentionDB(false),id),{anonymized:true,resumeKey:null});assert(eraseWrites>0);assert.equal(guestDeleted,true);

 console.log('PASS actual Career user apply and token-confirm service with private cover writer, replay/no-notify-on-drift, hidden/visible employer and applicant DSR projections, literal OFF and strict/compatibility boundary (synthetic adapters only)');
})().catch(e=>{console.error('Synthetic confirmed-career cover service proof failed:',e.code||e.name);process.exitCode=1;}).finally(()=>{Module._load=original;});

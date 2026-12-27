'use strict';
require('./setup');
jest.mock('../security/careerOpeningBackgroundActivation',()=>Object.freeze({dualWrite:true,strictRead:true}));
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const bg=require('../security/careerOpeningBackground');
const checks=require('../services/careers/backgroundChecks');
const openings=require('../services/careers/openings');
const applications=require('../services/careers/applications');
const id='9007199254740993',businessId=7;
const env={OXSTEED_KEK:'31'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));
let old;
beforeEach(()=>{old={OXSTEED_KEK:process.env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:process.env.OXSTEED_DEK_KEYRING};Object.assign(process.env,env);});
afterEach(()=>{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
const app={id:41,opening_id:id,employer_type:'business',business_id:businessId,background_check_required:true,opening_country:'US',user_id:'worker-1',stage:'offer'};
const settings={background_checks_enabled:true,permissible_purpose_certified_at:new Date().toISOString(),checkr_account_ref:'fixture'};
function config(pkg='opaque/package',reason='reason'){
 return { id,bg_opening_id:id,background_check_required:true,
 background_check_package_encrypted:bg.encode(id,bg.FIELDS[0],pkg,env),background_check_reason_encrypted:bg.encode(id,bg.FIELDS[1],reason,env)};
}
test('strict authorized request preserves original application snapshot and exact package; no actual provider',async()=>{
 const calls=[];const db={query:jest.fn(async(sql,params)=>{
  calls.push([sql,params]);
  if(sql.includes('FROM career_applications a'))return {rows:[{...config(),...app,opening_row_id:id}]};
  if(sql.includes('FROM career_offers'))return {rows:[{id:9}]};
  if(sql.includes('FROM career_background_checks'))return {rows:[]};
  throw Error('Unexpected call');
 })};
 const loaded=await applications.loadApplicationForEmployer(db,41,{lock:true});
 expect(JSON.stringify(loaded)).not.toContain('encrypted');
 expect(Object.getOwnPropertySymbols(loaded)).toHaveLength(1);
 expect({...loaded}).toEqual(loaded); // no enumerable sidecar metadata
 const inviteImpl=jest.fn(async()=>({candidateId:'fixture',invitationId:'fixture',invitationUrl:null}));
 await expect(checks.requestCheck(db,{app:loaded,settings,actor:{id:'manager'},inviteImpl})).rejects.toMatchObject({code:'background_check_invitation_unavailable'});
 expect(inviteImpl).toHaveBeenCalledWith(expect.objectContaining({packageSlug:'opaque/package'}));
 expect(calls[0][1]).toEqual([41]);
 expect(calls[0][0]).toContain('FOR UPDATE OF a');
 expect(calls[0][0]).not.toMatch(/FOR UPDATE OF o/);
 expect(calls[0][0]).not.toMatch(/o\.background_check_package\b/);
 expect(calls[0][0]).not.toMatch(/o\.background_check_reason\b/);
 expect(calls).toHaveLength(3);
});
test.each([{bg_opening_id:null},{...config(),background_check_package_encrypted:'bad'}])('strict missing/corrupt scoped config refuses before provider',async(row)=>{
 const loaded=bg.attachApplicationConfig({...app,...row,opening_row_id:id});
 const db={query:jest.fn()};const inviteImpl=jest.fn();
 await expect(checks.requestCheck(db,{app:loaded,settings,actor:{id:'manager'},inviteImpl})).rejects.toThrow();
 expect(inviteImpl).not.toHaveBeenCalled();expect(db.query).not.toHaveBeenCalled();
});
const body={title:'Line cook',department:'restaurant',path_stage:'part_time',employment_type:'part_time',workplace_type:'onsite',country_code:'US',region:'FL',city:'Miami',timezone:'America/New_York',currency_code:'USD',compensation_min:15,compensation_max:19,compensation_period:'hourly',work_authorization:'local_authorized',description:'Grill and prep.',background_check_required:true,background_check_package:'opaque/package',background_check_reason:'Role-specific reason'};
const access={kind:'business',businessId,isOwner:true,scope:{mode:'business'}};
test('canonical staged create writes authenticated matching fields after returned exact BIGINT id',async()=>{
 const db={query:jest.fn(async(sql,params)=>{
   if(sql.includes('INSERT INTO career_openings'))return {rows:[{id,status:'draft',title:body.title}]};
   if(sql.includes('INSERT INTO career_opening_background_private'))return {rows:[],rowCount:1};
   return {rows:[]};
 })};
 const result=await openings.saveOpening(db,{access,user:{id:'manager'},body,employerType:'business',businessId});
 const writer=db.query.mock.calls.find(([sql])=>sql.includes('INSERT INTO career_opening_background_private'));
 expect(writer[1][0]).toBe(id);
 expect(bg.decode(id,bg.FIELDS[0],writer[1][1],env)).toBe(body.background_check_package);
 expect(bg.decode(id,bg.FIELDS[1],writer[1][2],env)).toBe(body.background_check_reason);
 expect(result.opening).toEqual(expect.objectContaining({background_check_package:body.background_check_package,background_check_reason:body.background_check_reason}));
 expect(Object.keys(result.opening)).not.toContain('background_check_package_encrypted');
 const [sql]=db.query.mock.calls.find(([sql])=>sql.includes('INSERT INTO career_openings'));
 expect(sql.split('RETURNING')[1]).not.toMatch(/background_check_(package|reason)\b/);
});
test('canonical staged update validates existing ciphertext before replacement or other edit',async()=>{
 const row={...config(),background_check_package:'opaque/package',background_check_reason:'reason',background_check_reason_encrypted:'bad'};
 const db={query:jest.fn(async()=>({rows:[row]}))};
 await expect(openings.saveOpening(db,{access,user:{id:'manager'},body:{background_check_reason:'replacement'},existing:{id,status:'draft'},employerType:'business',businessId})).rejects.toThrow();
 expect(db.query).toHaveBeenCalledTimes(1);expect(db.query.mock.calls[0][0]).toContain('FOR UPDATE OF o');
});

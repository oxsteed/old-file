'use strict';
jest.mock('../security/featureLicenseActivation',()=>({dualWrite:true,strictRead:true}));
const mockQuery=jest.fn();
const mockClient={query:(...a)=>mockQuery(...a),release:jest.fn()};
jest.mock('../db',()=>({query:(...a)=>mockQuery(...a),connect:jest.fn(async()=>mockClient)}));
jest.mock('../utils/email',()=>({sendEmail:jest.fn()}));
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const fields=require('../security/featureLicenseFields');
const {upsertFeatureLicense}=require('../services/access/featureLicenseStore');
const registry=require('../services/access/featureRegistry');
const feature=require('../services/access/featureAccessService');
const sectors=require('../services/access/sectorAccessService');
const controller=require('../controllers/accessControlController');
const readiness=require('../services/featureLicenseReadiness');
const KEK='42'.repeat(32);
const env={OXSTEED_KEK:KEK,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:KEK,version:'licensefixture'}))};
const A1='11111111-1111-4111-8111-111111111111',A2='22222222-2222-4222-8222-222222222222';
const number='LIC-0001/A';
const encrypted=(key='lender',overrides={})=>({key,access_level:'invite_only',requires_license:true,legal_hold:false,license_type:'Private license',region:'FL',expires_at:'2099-01-01',__license_feature_key:key,license_number_encrypted:fields.encryptLicenseNumber(key,number,env),...overrides});
const absent=(key='lender',overrides={})=>({key,access_level:'invite_only',requires_license:true,legal_hold:false,__license_feature_key:null,license_number_encrypted:null,...overrides});
let oldKek,oldRing,oldLender;
beforeAll(()=>{oldKek=process.env.OXSTEED_KEK;oldRing=process.env.OXSTEED_DEK_KEYRING;oldLender=process.env.LENDER_ENABLED;Object.assign(process.env,env,{LENDER_ENABLED:'1'});});
afterAll(()=>{for(const [k,v] of Object.entries({OXSTEED_KEK:oldKek,OXSTEED_DEK_KEYRING:oldRing,LENDER_ENABLED:oldLender}))if(v===undefined)delete process.env[k];else process.env[k]=v;});
beforeEach(()=>{mockQuery.mockReset();registry._resetForTests();});
function route(handlers=[]){
 const calls=[];
 mockQuery.mockImplementation(async(sql,params)=>{
  calls.push({sql,params});
  for(const [re,response] of handlers)if(re.test(sql))return typeof response==='function'?response(sql,params):response;
  if(/INSERT INTO platform_feature_level_changes/.test(sql))return{rows:[{id:'pending-fixture'}]};
  return{rows:[]};
 });
 return calls;
}
function noOpenMutation(calls){expect(calls.some(c=>/UPDATE platform_(?:features|sectors) SET access_level/.test(c.sql))).toBe(false);}
function noPlainProjection(calls){
 for(const c of calls.filter(c=>/LEFT JOIN platform_feature_licenses/.test(c.sql))){
  expect(c.sql).not.toMatch(/\bl\.license_number[\s,]/);
  expect(c.sql).toContain('l.feature_key AS __license_feature_key');
  expect(c.sql).toContain('l.license_number_encrypted');
 }
}
test.each(['LIC-0001/A','', '  existing spacing  ','许可证-٠١٢٣','quoted " punctuation / +'])('exact authenticated TEXT without normalization: %s',value=>{
 const cipher=fields.encryptLicenseNumber('lender',value,env);
 expect(cipher).toMatch(/^v2\.identity-licensefixture\./);
 expect(fields.decryptLicenseNumber('lender',cipher,env)).toBe(value);
 expect(fields.encryptLicenseNumber('lender',value,env)).not.toBe(cipher);
 expect(()=>fields.decryptLicenseNumber('invest',cipher,env)).toThrow('review required');
});
test('requires dedicated KEK and explicit active wrapped identity key, rejects invalid payload and no plaintext fallback',()=>{
 expect(()=>fields.encryptLicenseNumber('lender',number,{ENCRYPTION_KEY:KEK})).toThrow('review required');
 expect(()=>fields.encryptLicenseNumber('lender',number,{...env,OXSTEED_KEK:'43'.repeat(32)})).toThrow('review required');
 expect(()=>fields.encryptLicenseNumber('',number,env)).toThrow('review required');
 expect(()=>fields.encryptLicenseNumber('lender',null,env)).toThrow('review required');
 const tampered=fields.hydrateFeatureLicenseRow(encrypted('lender',{license_number:number,license_number_encrypted:'bogus'}));
 expect(tampered).toMatchObject({license_number:null,license_number_unavailable:true});
 expect(tampered).not.toHaveProperty('license_number_encrypted');expect(tampered).not.toHaveProperty('__license_feature_key');
 expect(fields.hydrateFeatureLicenseRow(absent())).not.toHaveProperty('license_number_unavailable');
 expect(fields.hydrateFeatureLicenseRow(encrypted('lender',{license_number_encrypted:null}))).toMatchObject({license_number_unavailable:true,license_number:null});
 expect(fields.hydrateFeatureLicenseRow(encrypted('lender',{__license_feature_key:'invest'}))).toMatchObject({license_number_unavailable:true,license_number:null});
 expect(fields.hydrateFeatureLicenseRow(encrypted('lender',{license_number:'legacy'}),{strict:false})).toHaveProperty('license_number','legacy');
});
test('actual sole current UPSERT retains exact old values and authenticated shadow on same statement when isolated writer mode injected',async()=>{
 const client={query:jest.fn().mockResolvedValue({rows:[]})};
 const license={type:'Fixture',number,region:'FL',expiresAt:null,documentRef:'doc:fixture',notes:'Fixture note'};
 await upsertFeatureLicense(client,'lender',license,A1,{dualWrite:true,env});
 const [sql,args]=client.query.mock.calls[0];expect(sql).toContain('license_number_encrypted = EXCLUDED.license_number_encrypted');
 expect(args.slice(0,8)).toEqual(['lender','Fixture',number,'FL',null,'doc:fixture','Fixture note',A1]);
 expect(fields.decryptLicenseNumber('lender',args[8],env)).toBe(number);
 await upsertFeatureLicense(client,'lender',license,A1,{dualWrite:false,env:{}});
 expect(client.query.mock.calls[1][0]).not.toContain('license_number_encrypted');
 expect(client.query.mock.calls[1][1]).toHaveLength(8);
});
test('actual record/remove endpoint handlers fail closed before SQL or raw audit mirror while staged strict/writer flags are simulated',async()=>{
 route();
 for(const [handler,body] of [[controller.recordLicense,{type:'private',number,region:'FL',reason:'fixture record'}],[controller.removeLicense,{reason:'fixture removal'}]]){
  const res={status:jest.fn(),json:jest.fn()};res.status.mockReturnValue(res);
  await handler({params:{key:'lender'},body,user:{id:A1}},res);
  expect(res.status).toHaveBeenCalledWith(503);expect(res.json.mock.calls[0][0]).toMatchObject({code:'feature_license_audit_protection_required'});
 }
 expect(mockQuery).not.toHaveBeenCalled();
 expect(jest.requireActual('../security/featureLicenseActivation')).toEqual({dualWrite:false,strictRead:false});
 expect(fields.auditMirrorProtected()).toBe(false);
});
test('strict registry preserves valid license, failed refresh cannot retain cached public opening, keeps other restrictions',async()=>{
 let calls=route([[/FROM platform_features f\s+LEFT JOIN platform_feature_licenses l ON l.feature_key = f.key\s*$/, {rows:[encrypted('lender',{access_level:'public'}),absent('templates',{access_level:'off',requires_license:false,legal_hold:true})]}]]);
 let data=await registry.getRegistry();
 expect(data.get('lender').license.number).toBe(number);expect(registry.featureLevelFrom(data,'lender')).toBe('public');
 expect(data.get('lender').license).not.toHaveProperty('license_number_encrypted');noPlainProjection(calls);
 registry.invalidate();calls=route([[/FROM platform_features f\s+LEFT JOIN platform_feature_licenses l ON l.feature_key = f.key\s*$/,()=>{throw Error('Synthetic query failed');}]]);
 data=await registry.getRegistry();
 expect(data.get('lender')).toMatchObject({level:'public',license:null,licenseUnavailable:true});
 expect(registry.featureLevelFrom(data,'lender')).toBe('invite_only');
 expect(data.get('templates')).toMatchObject({level:'off',legalHold:true});
 noPlainProjection(calls);
});
test('observed corrupt replacement of previously valid cached license cannot widen public opening; admin summary names unavailable',async()=>{
 route([[/FROM platform_features f\s+LEFT JOIN platform_feature_licenses l ON l.feature_key = f.key\s*$/, {rows:[encrypted('lender',{access_level:'public'})]}]]);
 expect(registry.featureLevelFrom(await registry.getRegistry(),'lender')).toBe('public');
 registry.invalidate();const calls=route([[/FROM platform_features f\s+LEFT JOIN platform_feature_licenses l ON l.feature_key = f.key\s*$/, {rows:[encrypted('lender',{access_level:'public',license_number_encrypted:'bad',license_number:number})]}]]);
 const result=await feature.listFeatures();const license=result.features.find(f=>f.key==='lender');
 expect(license.license).toEqual({status:'unavailable'});expect(license.effectiveLevel).toBe('invite_only');expect(JSON.stringify(license)).not.toContain(number);
 expect((await registry.getRegistry()).get('lender').license).toBeNull();noPlainProjection(calls);
});
const pending={id:'pending-fixture',feature_key:'lender',from_level:'invite_only',to_level:'public',status:'pending_second_approval',requested_by:A1,first_approved_by:A1,reason:'fixture approval',expires_at:new Date(Date.now()+3600000)};
test('actual feature proposal and distinct approval keep exact license and maker-checker rules',async()=>{
 let calls=route([[/FOR UPDATE OF f/,{rows:[encrypted()]}]]);
 expect(await feature.requestLevelChange({key:'lender',level:'public',reason:'fixture opening',adminId:A1})).toMatchObject({status:'pending_second_approval'});
 noOpenMutation(calls);noPlainProjection(calls);
 calls=route([[/FROM platform_feature_level_changes WHERE id/,{rows:[pending]}],[/FOR UPDATE OF f/,{rows:[encrypted()]}]]);
 await expect(feature.approveChange({changeId:pending.id,adminId:A1})).rejects.toMatchObject({code:'access_control_self_approval_forbidden'});noOpenMutation(calls);
 calls=route([[/FROM platform_feature_level_changes WHERE id/,{rows:[pending]}],[/FOR UPDATE OF f/,{rows:[encrypted()]}]]);
 expect(await feature.approveChange({changeId:pending.id,adminId:A2})).toEqual({status:'applied',featureKey:'lender'});
 expect(calls.find(c=>/UPDATE platform_features SET access_level/.test(c.sql)).params).toEqual(['lender','public',A2]);noPlainProjection(calls);
});
test.each([absent(),encrypted('lender',{license_number_encrypted:null}),encrypted('lender',{license_number_encrypted:'bad'}),encrypted('lender',{expires_at:'2020-01-01'}),encrypted('lender',{legal_hold:true})])('strict second approval rechecks absent, missing, corrupt, expired and held license before opening',async(row)=>{
 const calls=route([[/FROM platform_feature_level_changes WHERE id/,{rows:[pending]}],[/FOR UPDATE OF f/,{rows:[row]}]]);
 await expect(feature.approveChange({changeId:pending.id,adminId:A2})).rejects.toMatchObject({code:row.legal_hold?'legal_hold_blocks_graduation':'license_required'});
 noOpenMutation(calls);noPlainProjection(calls);
});
test('legal-held/corrupt license does not block existing safe off demotion or change dual-approval policy',async()=>{
 const calls=route([[/FOR UPDATE OF f/,{rows:[encrypted('lender',{access_level:'public',legal_hold:true,license_number_encrypted:'bad'})]}]]);
 expect(await feature.requestLevelChange({key:'lender',level:'off',reason:'fixture demotion',adminId:A1})).toMatchObject({status:'pending_second_approval'});
 noOpenMutation(calls);noPlainProjection(calls);
});
test('strict bulk feature reads hold corrupt license back while preserving actual other distinct-admin proposal',async()=>{
 const calls=route([[/FOR UPDATE OF f/,{rows:[encrypted('lender',{license_number_encrypted:'bad'}),encrypted('invest')]}]]);
 const result=await sectors.applyFeatureBulk({keys:['lender','invest'],level:'public',reason:'fixture bulk',adminId:A1});
 expect(result.items.find(r=>r.key==='lender')).toMatchObject({action:'held_back',skip:'license_required'});
 expect(result.items.find(r=>r.key==='invest')).toMatchObject({action:'pending_second_approval'});
 noOpenMutation(calls);noPlainProjection(calls);
});
test('strict held sector approval rechecks current feature license and existing legal hold rule',async()=>{
 const change={id:'sector-fixture',sector_key:'investor',from_level:'invite_only',to_level:'public',status:'pending_second_approval',requested_by:A1,first_approved_by:A1,reason:'fixture sector',expires_at:new Date(Date.now()+3600000)};
 const calls=route([[/FROM platform_sector_level_changes WHERE id/,{rows:[change]}],[/FROM platform_sectors WHERE key/,{rows:[{key:'investor',access_level:'invite_only'}]}],[/f\.legal_hold,\s+l\.license_type/,{rows:[encrypted('lender',{access_level:'public',legal_hold:true})]}]]);
 await expect(sectors.approveSectorChange({changeId:change.id,adminId:A2})).rejects.toMatchObject({code:'legal_hold_blocks_graduation'});
 noOpenMutation(calls);noPlainProjection(calls);
});
test('production readiness apply refuses before accessing any DB while immutable mirror blocker remains',async()=>{
 const db={query:jest.fn(),connect:jest.fn()};
 await expect(readiness.backfillFeatureLicenses(db,{apply:true,env})).rejects.toThrow('audit mirror protection');
 expect(db.query).not.toHaveBeenCalled();expect(db.connect).not.toHaveBeenCalled();
});
test('rotation context and exact legacy debt remain registered; sole runtime writer pinned',()=>{
 const e=require('../security/encryptedColumns').ENCRYPTED_COLUMNS.find(e=>e.table==='public.platform_feature_licenses');
 expect(require('../security/encryptedColumns').contextFor(e,{feature_key:'lender'})).toEqual({...fields.CONTEXT,rowId:'lender'});
 const r=require('../security/dataClassificationRegistry.json').tables['public.platform_feature_licenses'];
 expect(r.license_number.slice(0,2)).toEqual(['S2','plaintext-debt']);expect(r.license_number_encrypted.slice(0,2)).toEqual(['S2','encrypted']);
 const fs=require('fs'),path=require('path'),root=path.resolve(__dirname,'..'),writers=[];
 const walk=dir=>{for(const e of fs.readdirSync(dir,{withFileTypes:true})){const f=path.join(dir,e.name);if(e.isDirectory())walk(f);else if(/\.[jt]s$/.test(e.name)&&/INSERT\s+INTO\s+(?:public\.)?platform_feature_licenses\b/i.test(fs.readFileSync(f,'utf8')))writers.push(path.relative(root,f));}};
 for(const dir of ['services','controllers','routes','jobs','security','utils'])walk(path.join(root,dir));
 expect(writers).toEqual(['services/access/featureLicenseStore.js']);
});
test('readiness census counts matching retired, wrong-AAD, missing and drift separately; no record keys or numbers disclosed',async()=>{
 const oldIdentity=JSON.parse(env.OXSTEED_DEK_KEYRING).find(entry=>entry.purpose==='identity');
 const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...generateExplicitKeyring({newKekHex:KEK,version:'licensenew'}),{...oldIdentity,status:'retired'}])};
 const rows=[
  {feature_key:'a-private',license_number:'exact',license_number_encrypted:fields.encryptLicenseNumber('a-private','exact',env)},
  {feature_key:'b-private',license_number:'missing',license_number_encrypted:null},
  {feature_key:'c-private',license_number:'invalid',license_number_encrypted:fields.encryptLicenseNumber('different','invalid',rotated)},
  {feature_key:'d-private',license_number:'current',license_number_encrypted:fields.encryptLicenseNumber('d-private','drift',rotated)},
 ];
 const query=jest.fn(async(sql,params)=>{
  if(sql.includes('SELECT feature_key,license_number'))return{rows:rows.filter(r=>params[0]===null||r.feature_key>params[0]).slice(0,params[1])};
  if(sql.includes('COUNT(*)'))return{rows:[{count:'4'}]};
  return{rows:[]};
 });
 const db={connect:async()=>({query,release(){}})};
 const result=await readiness.verifyFeatureLicenses(db,{batchSize:1,env:rotated});
 expect(result).toMatchObject({checked:4,matching:1,missing:1,invalid:1,mismatch:1,retired:1,coverageComplete:false,activationCandidate:false,auditMirrorProtected:false});
 expect(query.mock.calls[0][0]).toBe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 expect(query.mock.calls.at(-1)[0]).toBe('COMMIT');
 expect(JSON.stringify(result)).not.toContain('a-private');expect(JSON.stringify(result)).not.toContain('exact');
});

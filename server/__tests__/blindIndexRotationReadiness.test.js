'use strict';
const fs=require('node:fs'),path=require('node:path');
const {FAMILIES,CANDIDATE_CACHE,REQUIRED_OWNER_EVIDENCE,sourceReport}=require('../security/blindIndexRotationReadiness');
const {scan}=require('../scripts/blindIndexSourceInventory.cjs');
const root=path.resolve(__dirname,'..'),repo=path.resolve(root,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const readRepo=name=>fs.readFileSync(path.join(repo,name),'utf8');
test('eleven legacy columns, eight staged candidate columns, and distinct support AI candidate cache; registry cannot silently expand',()=>{
  const registry=JSON.parse(read('security/dataClassificationRegistry.json'));
  const legacy=FAMILIES.flatMap(f=>f.legacy),candidate=FAMILIES.flatMap(f=>f.successor);
  expect(legacy).toHaveLength(11);expect(new Set(legacy.map(c=>c.split('.').slice(0,2).join('.'))).size).toBe(9);
  expect(candidate).toHaveLength(8);expect(new Set([...legacy,...candidate,CANDIDATE_CACHE.column]).size).toBe(20);
  expect(sourceReport()).toMatchObject({legacyTables:9,legacyColumns:11,stagedSuccessorColumns:8,candidateCacheColumns:1});
  const listed=[];
  for(const [table,columns] of Object.entries(registry.tables))for(const [column,classification] of Object.entries(columns)){
    if(!column.endsWith('_blind_index'))continue;
    expect(classification[1]).toBe('hashed');listed.push(table+'.'+column);
  }
  expect(listed.sort()).toEqual([...legacy,...candidate,CANDIDATE_CACHE.column].sort());
  for(const f of FAMILIES){
    if(!f.migration)continue;
    const names=fs.readdirSync(path.join(root,'migrations')).filter(name=>name.startsWith(f.migration+'_'));
    expect(names).toHaveLength(1);
    expect(read('migrations/'+names[0])).not.toMatch(/DROP\s+(?:TABLE|COLUMN)\s+(?!IF\s+EXISTS\s+trg_)/i);
  }
  expect(FAMILIES.find(f=>f.name==='booking-delivery-evidence')).toMatchObject({successor:[],migration:null,gates:null});
});
test('exact static source inventory detects new consumers, direct key references, SQL names and central helper call count changes',()=>{
  const reviewed=JSON.parse(readRepo('docs/blind-index-source-inventory.json'));
  expect(reviewed.version).toBe(1);
  expect(scan(root)).toEqual(reviewed.files);
  expect(Object.values(reviewed.files).every(f=>!f.imports.includes('blindIndexRotationReadiness'))).toBe(true);
  expect(reviewed.files['controllers/oneTruthController.js']).toMatchObject({calls:{blindIndex:1}});
  expect(reviewed.files['security/supportAiDraftBodyEncryption.js']).toMatchObject({calls:{indexPair:1}});
  expect(reviewed.files['security/backgroundCheckIdentity.js']).toMatchObject({calls:{blindIndex:1,insertBackgroundCheck:1,completeBackgroundCheck:1}});
  expect(reviewed.files['services/encryptionRotationSweeper.js'].calls.userContactColumns).toBeGreaterThan(0);
  expect(reviewed.files['services/practiceWorldService.js']).toMatchObject({calls:{userContactColumns:1,finishUserContactSuccessorWrite:1}});
  expect(reviewed.files['security/sessionDeviceContextEncryption.js'].env).toContain('OXSTEED_BLIND_INDEX_KEY');
  // Reviewed separation-only references; none is a shared-root index helper/column consumer.
  for(const file of ['security/lastLoginIpEncryption.js','security/mailDigitalUploadsKeyPolicy.js','scripts/mail-digital-uploads-key-policy.native.test.cjs']){
    expect(reviewed.files[file]).toEqual({imports:[],env:['OXSTEED_BLIND_INDEX_KEY'],calls:{},columns:[]});
  }
});
test('source literals hard OFF; synthetic reported successes and env flags cannot authorize anything',()=>{
  const initial={...process.env};
  try{
    Object.assign(process.env,{BLIND_INDEX_ROTATION_APPROVED:'true',OXSTEED_BLIND_INDEX_NEXT_KEY:'9'.repeat(64),OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-fixture',BACKGROUND_CHECK_STRICT_READ:'true'});
    const synthetic={ready:true,writerCoverageComplete:true,allSuccessorReadersComplete:true,ownerEvidenceVerified:true,
      currentRootComplete:true,successorCoverageComplete:true,freshEncryptedRestoreVerified:true,sourceCutoverApproved:true};
    expect(sourceReport(synthetic)).toMatchObject({ready:false,rotationAuthorized:false,legacyRootRetirementAuthorized:false,
      ownerEvidenceVerified:false,freshEncryptedRestoreVerified:false,sourceCutoverApproved:false,sourceRetirementApproved:false,
      candidateGenerationEnabled:false,strictUserReadsEnabled:false,strictPrimarySessionReadsEnabled:true,strictBackgroundReadsEnabled:false,
      legacyTables:9,legacyColumns:11,stagedSuccessorColumns:8,candidateCacheColumns:1,
      allFamilyWriterCoverageComplete:false,allSuccessorReadersComplete:false,usersStagedLogicalWriters:21,usersKnownLogicalWriters:22});
    for(const f of FAMILIES){if(f.gates)expect(Object.values(f.gates).every(v=>v===false)).toBe(true);}
    const support=read('security/supportAiDraftBodyEncryption.js');
    for(const gate of CANDIDATE_CACHE.sourceGates)expect(support).toMatch(new RegExp('const '+gate+'\\s*=\\s*false\\s*;'));
    expect(support).toContain("require('./blindIndexGenerationActivation').candidateGenerationEnabled");
    expect( readRepo('docker-compose.coolify.yml')).not.toMatch(/OXSTEED_BLIND_INDEX_NEXT_(?:KEY|GENERATION_ID)/);
    expect(REQUIRED_OWNER_EVIDENCE).toContain('fresh-encrypted-backup-and-authenticated-restore-proven-for-the-exact-target-environment-and-fenced-release');
    expect(REQUIRED_OWNER_EVIDENCE).toContain('independently-pinned-active-and-historical-root-generation-and-fixed-public-probes');
  }finally{process.env=initial;}
});

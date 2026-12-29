'use strict';

// A source accounting contract, NOT an assertion that a candidate writer
// is operational or that a complete census proves writer coverage.
const fs=require('node:fs'),path=require('node:path');
const inventory=require('../../docs/blind-index-source-inventory.json').files;
const {sourceReport,FAMILIES}=require('../security/blindIndexRotationReadiness');
const gates=require('../security/userContactSuccessorActivation');
const candidate=require('../security/userContactSuccessor');
const repair=require('../services/userContactMissingPairRepair');

// [lexical canonical helper occurrences, lexical successor hook occurrences,
// logical product sites, staged logical sites]. The OTP paths have separate
// source-off and synthetic candidate bodies, and the sweeper has one comment
// reference. Do not interpret an occurrence count as verified transactional
// writer coverage. A new writer/import requires an explicit source review.
const product=Object.freeze({
  'controllers/adminSelfSettingsController.js':[1,1,1,1],
  'controllers/agentOnboardingController.js':[1,1,1,1],
  'controllers/authController.js':[3,3,3,3],
  'controllers/helperRegistrationController.js':[2,2,2,2],
  'controllers/mobileController.js':[1,1,1,1],
  'controllers/superAdminController.js':[2,2,2,2],
  'controllers/superAdminUserController.js':[2,2,2,2],
  'models/userModel.js':[1,1,1,1],
  'security/userContactRestoration.js':[1,1,1,1], // strict-only candidate
  'services/adminAccountRequestService.js':[1,1,1,1],
  'services/adminPhoneVerificationService.js':[2,1,1,1], // legacy + candidate
  'services/creditStationsService.js':[1,1,1,1],
  'services/encryptionRotationSweeper.js':[2,0,1,0], // broad writer + comment
  'services/investorInvitationService.js':[1,1,1,1],
  'services/lender/inviteService.js':[1,1,1,1],
  'services/smsNotificationService.js':[2,1,1,1], // legacy + candidate
});
// Isolated practice runtime has its own database and source-off successor
// hook. Count its lexical/logical site separately: it is not another
// ordinary production writer and must never be used as proof of coverage.
const isolatedPractice=Object.freeze({
  'services/practiceWorldService.js':[1,1,1,1],
});
const notProduct=Object.freeze({
  'security/contactFields.js':[3,0], // definition/documentation
  'security/userContactSuccessor.js':[0,1], // hook definition
  'services/userContactMissingPairRepair.js':[1,0], // isolated synthetic apply only
});
function counts(file){
  const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
  return [(source.match(/\buserContactColumns\s*\(/g)||[]).length,
    (source.match(/\bfinishUserContactSuccessorWrite\s*\(/g)||[]).length];
}
test('ordinary 20 of 21 staged canonical sites and isolated practice 1 of 1 are tied to reviewed lexical source accounting',()=>{
  const reviewed={...product,...isolatedPractice,...notProduct};
  const discovered=Object.entries(inventory).filter(([file,entry])=>!file.startsWith('scripts/')
    &&(entry.calls.userContactColumns||entry.calls.finishUserContactSuccessorWrite)).map(([file])=>file).sort();
  expect(discovered).toEqual(Object.keys(reviewed).sort());
  for(const [file,expected] of Object.entries(reviewed)){
    expect(counts(file)).toEqual(expected.slice(0,2));
    expect([inventory[file].calls.userContactColumns||0,inventory[file].calls.finishUserContactSuccessorWrite||0])
      .toEqual(expected.slice(0,2));
  }
  const actual=Object.values(product).reduce((s,v)=>[s[0]+v[2],s[1]+v[3]], [0,0]);
  expect(actual).toEqual([21,20]);
  expect(Object.entries(product).filter(([,v])=>v[2]!==v[3]).map(([file])=>file))
    .toEqual(['services/encryptionRotationSweeper.js']);
  const isolated=Object.values(isolatedPractice).reduce((s,v)=>[s[0]+v[2],s[1]+v[3]],[0,0]);
  expect(isolated).toEqual([1,1]);
  // Aggregate source census includes the synthetic practice writer; the
  // production denominator and uncovered broad sweeper above stay exact.
  expect([actual[0]+isolated[0],actual[1]+isolated[1]]).toEqual([22,21]);
  expect(sourceReport()).toMatchObject({usersKnownLogicalWriters:22,usersStagedLogicalWriters:21,
    allFamilyWriterCoverageComplete:false,allSuccessorReadersComplete:false,ready:false});
  const user=FAMILIES.find(f=>f.name==='users-contact');
  expect(user).toMatchObject({knownLogicalWriters:22,stagedLogicalWriters:21});
  expect(user.successor).toEqual(['public.user_contact_successor_indexes.email_blind_index',
    'public.user_contact_successor_indexes.phone_blind_index']);
  expect(user.blockers).toContain('missing-only-sweeper');
  expect(user.blockers).toContain('legacy-restore');
});
test('zero missing pairs, full read-only census, and staged writer count are never operational proof',async()=>{
  const invented={censusComplete:true,scopeVerified:true,strictReadiness:true,
    counts:{activeRows:16,missingPairs:0,missingIndexes:0,verifiedRows:16},
    writerCoverageComplete:true,allSuccessorReadersComplete:true,ownerEvidenceVerified:true,
    currentRootComplete:true,successorCoverageComplete:true,freshEncryptedRestoreVerified:true};
  expect(sourceReport(invented)).toMatchObject({ready:false,rotationAuthorized:false,
    legacyRootRetirementAuthorized:false,ownerEvidenceVerified:false,freshEncryptedRestoreVerified:false,
    allFamilyWriterCoverageComplete:false,allSuccessorReadersComplete:false});
  expect(Object.values(gates).every(v=>v===false)).toBe(true);
  const poison={connect:jest.fn(()=>{throw Error('unexpected pool access');}),
    query:jest.fn(()=>{throw Error('unexpected query');})};
  expect(candidate.finishUserContactSuccessorWrite(poison,{},'fixture')).toBeUndefined();
  await expect(candidate.verifyUserContactSuccessor(poison,invented)).rejects
    .toMatchObject({code:'contact_successor_proof_inactive'});
  expect(()=>candidate.applyUserContactSuccessor(poison,invented)).toThrow(expect.objectContaining({code:'contact_successor_apply_inactive'}));
  await expect(repair.repairMissingUserContacts(poison,invented)).rejects
    .toMatchObject({code:'contact_missing_pair_owner_maintenance_inactive'});
  const legacy=jest.fn(()=> 'legacy-result'),successor=jest.fn(()=>{throw Error('candidate called');});
  expect(candidate.runUserContactVerificationBoundary(poison,legacy,successor,'fixture')).toBe('legacy-result');
  expect(candidate.runUserContactStrictRestorationBoundary(legacy,successor)).toBe('legacy-result');
  expect(successor).not.toHaveBeenCalled();expect(poison.connect).not.toHaveBeenCalled();expect(poison.query).not.toHaveBeenCalled();
});

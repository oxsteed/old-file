'use strict';
// Pure contract for a future separately reviewed trusted local owner adapter.
// No network, runtime configuration, DB, file, key, provider or CLI access in this
// module. Synthetic attestations are NOT actual production evidence.
const INTERNAL=Symbol('census-contract-error');
const SHA=/^[a-f0-9]{40}$/,DIGEST=/^sha256:[a-f0-9]{64}$/;
const ID=/^[a-z][a-z0-9-]{15,80}$/;
const ACTION='read-only-users-contact-integrity-census';
const INTENT_KEYS=['action','operationId','approvalId','releaseSha','releaseTree','imageDigest','schemaCount','dbScopeId','roleClass'];
const PROOF_FIELDS=['protectedDefaultExact','requiredChecksGreen','verifiedReleaseReceipt','allFiveReadinessExact',
 'currentImageAndPointersExact','soleWorkerVerified','noUnexpectedAppRoles','ownerPackageAuthenticated',
 'authoritativeConfigExact','actualRoleEffectiveEnvExact','currentContactKeyContextExact','legacyBlindIndexRootExact',
 'legacyV1AndTinUnchanged','activationGatesOff','directAuthoritativeDbIdentityExact','directSessionRoleExact',
 'readOnlyRoleScopeExact','schemaCatalogExact','noCompetingReleaseOrConfigWriter'];
const COUNT_FIELDS=['activeRows','deletedRows','deletedWithContactMaterial','erasedOrRetiring','classificationMismatch',
 'invalidCanonical','missingPairs','missingIndexes','nonCurrentCipher','invalidCipher','plaintextMismatch',
 'indexMismatch','missingCipherWithIndex','inconsistentNull','repairableRows','verifiedRows'];
const DIAGNOSTIC_FIELDS=['activeTombstoneRows','lifecycleExcludedRows','classificationExcludedRows','legacyV1Cipher',
 'knownRetiredCipher','retiredAuthenticatedContactCipher','retiredUnverifiedCipher','retiredPlaintextMismatch',
 'retiredIndexMismatch','unknownGenerationCipher','wrongPurposeCipher','malformedCipher','currentAuthenticationFailure','malformedIndex'];
const BLOCKERS=['erasedOrRetiring','classificationMismatch','invalidCanonical','nonCurrentCipher','invalidCipher',
 'plaintextMismatch','indexMismatch','missingCipherWithIndex','inconsistentNull'];
const REPORT_KEYS=['version','readOnly','scopeVerified','censusComplete','counts','diagnostics','blockersPresent',
 'strictReadiness','activationChanged','productionAuthorized'];
const usedOperations=new Set();
function fail(code){const e=Error('Trusted contact census invocation refused');e.code='contact_census_invocation_'+code;e[INTERNAL]=true;throw e;}
function must(ok,code){if(ok!==true)fail(code);}
function exactObject(o,keys){
  if(!o||typeof o!=='object'||Array.isArray(o))return false;
  const proto=Object.getPrototypeOf(o);if(proto!==Object.prototype&&proto!==null)return false;
  const actual=Reflect.ownKeys(o);if(actual.some(k=>typeof k!=='string'))return false;
  if(actual.length!==keys.length||actual.some(k=>!keys.includes(k)))return false;
  return actual.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(o,k),'value'));
}
function verifyIntent(raw){
  must(exactObject(raw,INTENT_KEYS),'intent');
  must(raw.action===ACTION&&[raw.operationId,raw.approvalId,raw.dbScopeId].every(v=>typeof v==='string'&&ID.test(v))
    &&[raw.releaseSha,raw.releaseTree].every(v=>typeof v==='string'&&SHA.test(v))&&typeof raw.imageDigest==='string'&&DIGEST.test(raw.imageDigest)
    &&Number.isSafeInteger(raw.schemaCount)&&raw.schemaCount>0&&raw.schemaCount<=10000
    &&['existing-restricted-read-only','existing-owner-approved-app-role-ro'].includes(raw.roleClass),'intent');
  return Object.freeze({...raw});
}
function matchesIntent(value,intent){return INTENT_KEYS.every(k=>value[k]===intent[k]);}
function approval(proof,intent,clock){
  const keys=[...INTENT_KEYS,'evidenceKind','approved','notBefore','expiresAt','repairAuthorized','keyChangeAuthorized','writeAuthorized'];
  must(exactObject(proof,keys)&&matchesIntent(proof,intent)&&proof.evidenceKind==='synthetic-owner-approval'
    &&proof.approved===true&&proof.repairAuthorized===false&&proof.keyChangeAuthorized===false&&proof.writeAuthorized===false,'owner_approval');
  const iso=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)
    &&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
  must(iso(proof.notBefore)&&iso(proof.expiresAt),'owner_approval_expiry');
  const start=Date.parse(proof.notBefore),end=Date.parse(proof.expiresAt),now=clock();
  must(Number.isFinite(start)&&Number.isFinite(end)&&Number.isFinite(now)&&end>start&&end-start<=30*60*1000
    &&now>=start&&now<end,'owner_approval_expiry');
}
function scope(proof,intent,phase,contextId){
  const keys=[...INTENT_KEYS,'evidenceKind','phase','contextId',...PROOF_FIELDS];
  must(exactObject(proof,keys)&&matchesIntent(proof,intent)&&proof.evidenceKind==='synthetic-scope-attestation'
    &&proof.phase===phase&&typeof proof.contextId==='string'&&ID.test(proof.contextId)&&(!contextId||contextId===proof.contextId)
    &&PROOF_FIELDS.every(k=>proof[k]===true),'scope_attestation');
  return proof.contextId;
}
function claim(result,intent,contextId){
  const keys=['evidenceKind','operationId','approvalId','contextId','claimedOnce'];
  must(exactObject(result,keys)&&result.evidenceKind==='synthetic-approval-claim'
    &&result.operationId===intent.operationId&&result.approvalId===intent.approvalId
    &&result.contextId===contextId&&result.claimedOnce===true,'approval_claim');
}
function boundedCounts(raw,fields){
  must(exactObject(raw,fields)&&fields.every(k=>Number.isSafeInteger(raw[k])&&raw[k]>=0),'count_shape');
  return Object.freeze(Object.fromEntries(fields.map(k=>[k,raw[k]])));
}
function sanitizeReport(raw){
  must(exactObject(raw,REPORT_KEYS)&&raw.version==='users-contact-configured-census-v1'
    &&raw.readOnly===true&&raw.scopeVerified===true&&raw.censusComplete===true
    &&typeof raw.blockersPresent==='boolean'&&raw.strictReadiness===false
    &&raw.activationChanged===false&&raw.productionAuthorized===false,'report_shape');
  const c=boundedCounts(raw.counts,COUNT_FIELDS),d=boundedCounts(raw.diagnostics,DIAGNOSTIC_FIELDS);
  const rows=c.activeRows;
  const rowCounts=['erasedOrRetiring','classificationMismatch','repairableRows','verifiedRows'];
  const fieldCounts=COUNT_FIELDS.filter(k=>!['activeRows','deletedRows','deletedWithContactMaterial',...rowCounts].includes(k));
  must(rows<=1000&&c.deletedWithContactMaterial<=c.deletedRows&&rowCounts.every(k=>c[k]<=rows)
    &&c.repairableRows+c.verifiedRows<=rows&&fieldCounts.every(k=>c[k]<=2*rows)
    &&c.missingPairs+c.missingIndexes<=2*rows
    &&DIAGNOSTIC_FIELDS.every(k=>d[k]<=2*rows)
    &&['activeTombstoneRows','lifecycleExcludedRows','classificationExcludedRows'].every(k=>d[k]<=rows)
    &&d.retiredAuthenticatedContactCipher+d.retiredUnverifiedCipher===d.knownRetiredCipher
    &&d.retiredPlaintextMismatch<=d.retiredAuthenticatedContactCipher&&d.retiredIndexMismatch<=d.retiredAuthenticatedContactCipher
    &&raw.blockersPresent===BLOCKERS.some(k=>c[k]>0),'count_inconsistent');
  if(!raw.blockersPresent)must(DIAGNOSTIC_FIELDS.every(k=>d[k]===0)&&c.verifiedRows+c.repairableRows===rows
    &&c.missingPairs+c.missingIndexes>=c.repairableRows
    &&c.missingPairs+c.missingIndexes<=2*c.repairableRows,'count_inconsistent');
  // Reconstruct only explicitly allowed numeric/scalar fields. Never echo
  // the adapter envelope, proof token, IDs, hash, environment or error.
  return Object.freeze({version:raw.version,readOnly:true,scopeVerified:true,censusComplete:true,
    counts:c,diagnostics:d,blockersPresent:raw.blockersPresent,strictReadiness:false,
    activationChanged:false,productionAuthorized:false});
}
async function syntheticProtocol(rawIntent,{adapters,clock=Date.now}={}){
  let release=null,report;
  try{
    const intent=verifyIntent(rawIntent);
    must(adapters&&['acquireExclusiveProof','verifyOwnerApproval','proveScope','claimApprovalOnce','takeExactlyOneSnapshot']
      .every(k=>typeof adapters[k]==='function'),'adapter');
    must(!usedOperations.has(intent.operationId),'operation_replay');
    release=await adapters.acquireExclusiveProof(intent);
    must(typeof release==='function','lock');
    must(!usedOperations.has(intent.operationId),'operation_replay');
    approval(await adapters.verifyOwnerApproval(intent),intent,clock);
    const ctx=scope(await adapters.proveScope(intent,'before'),intent,'before');
    // The production trusted adapter must claim the authenticated approval
    // durably under the original release/config mutex. No automatic retry.
    claim(await adapters.claimApprovalOnce(intent,ctx),intent,ctx);
    usedOperations.add(intent.operationId);
    // A single call to the approved read-only aggregate snapshot. No
    // re-run on malformed report, stale scope, post-check or cleanup error.
    const envelope=await adapters.takeExactlyOneSnapshot(intent,ctx);
    const keys=['evidenceKind','operationId','contextId','report'];
    must(exactObject(envelope,keys)&&envelope.evidenceKind==='synthetic-read-only-snapshot'
      &&envelope.operationId===intent.operationId&&envelope.contextId===ctx,'snapshot_binding');
    report=sanitizeReport(envelope.report);
    scope(await adapters.proveScope(intent,'after'),intent,'after',ctx);
    approval(await adapters.verifyOwnerApproval(intent),intent,clock);
  }catch(e){
    if(e?.[INTERNAL]===true)throw e;
    fail('adapter_refused');
  }finally{
    if(typeof release==='function')try{await release();}catch(_){fail('lock_release_failed');}
  }
  // This cannot be forwarded as actual owner or fleet proof.
  return Object.freeze({evidenceKind:'synthetic-contract-only',actualOwnerEvidenceVerified:false,
    actualFleetEvidenceVerified:false,liveInvocation:false,...report});
}
// This source release deliberately has NO operational entrypoint. A later
// independently reviewed local adapter, after deployment and explicit owner
// approval, must authenticate actual proof/claim callbacks and not use the
// synthetic export or NODE_ENV=test to access production.
async function runTrustedCensusInvocation(){fail('owner_live_inactive');}
module.exports=Object.freeze({runTrustedCensusInvocation,...(process.env.NODE_ENV==='test'?{
  testOnly:Object.freeze({run:syntheticProtocol,intentKeys:Object.freeze([...INTENT_KEYS]),
    proofFields:Object.freeze([...PROOF_FIELDS]),countFields:Object.freeze([...COUNT_FIELDS]),
    diagnosticFields:Object.freeze([...DIAGNOSTIC_FIELDS])})}: {})});

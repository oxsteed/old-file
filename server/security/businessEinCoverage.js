'use strict';

// Code-only, owner maintenance checkpoint. No runtime reader/writer imports
// this module. Neither the legacy reader nor the migration is activated.
const EIN_READ_MIGRATION_ACTIVE = false;
const EIN_AUTOMATIC_MUTATION_ACTIVE = false;
const { keyringStatus, classifyCiphertext, decryptValue } = require('../utils/encryptionKeyring');
const { blindIndexKeySource } = require('../utils/blindIndex');
const { EIN_CONTEXT, normalizeEinInput, einValidationError, einBlindIndex, encryptEin } = require('./businessEin');

function requireExplicitEinKeys(env = process.env) {
  const ring = keyringStatus(env);
  const activeKeyId = ring.activeKeyIds?.tax;
  const normal = name => String(env[name] || '').trim().toLowerCase();
  const kek = normal('OXSTEED_KEK'), old = normal('ENCRYPTION_KEY'), blind = normal('OXSTEED_BLIND_INDEX_KEY');
  let indexSource;
  try { indexSource = blindIndexKeySource(env); } catch { throw new Error('Explicit EIN proof keys required'); }
  if (!ring.configured || ring.mode !== 'explicit-wrapped' || ring.kekSource !== 'OXSTEED_KEK'
      || !activeKeyId || activeKeyId.includes('bootstrap') || indexSource !== 'dedicated'
      || (old && (old === kek || old === blind)) || kek === blind) {
    throw new Error('Explicit EIN proof keys required');
  }
  return activeKeyId;
}
// Match the existing SERIAL primary key, including a possible historical
// explicitly assigned zero/negative value. No positive-ID assumption or
// floating-point conversion of arbitrary string identifiers.
function businessId(value) {
  const id = String(value);
  if (!/^(0|-?[1-9][0-9]{0,9})$/.test(id) || !Number.isInteger(Number(id))
      || Number(id) < -2147483648 || Number(id) > 2147483647) throw new Error('Invalid EIN proof row binding');
  return id;
}
const fields = ['id','ein','ein_encrypted','ein_blind_index','ein_last4'];
const last4 = value => String(value).replace(/[^a-zA-Z0-9]/g,'').slice(-4);
const counts = () => ({
  legacyNull:0, legacyEmpty:0, legacyWhitespace:0, legacyNonempty:0,
  absent:0, missingCiphertext:0, orphanMetadata:0, malformed:0, invalidLegacy:0,
  invalidCiphertext:0, legacyMismatch:0, indexMissing:0, indexMismatch:0,
  last4Missing:0, last4Mismatch:0, activeGeneration:0, retiredGeneration:0,
  planRows:0, planLegacyOnly:0, planBlankOnly:0, planRetainedLegacy:0,
  planMetadataRepair:0, planGenerationRotation:0, manualReview:0,
});

// No secrets returned in aggregate findings. Internal value is held only for
// the offline synthetic CAS planner, never a runtime handler or report.
function inspectRow(row, activeKeyId, env) {
  const out=counts();
  const actions={};
  const manual=()=>{out.manualReview=1;return {out,actions:{},value:null};};
  if (!row || fields.some(k=>!Object.hasOwn(row,k))) {out.malformed++;return manual();}
  let id;
  try { id=businessId(row.id); } catch {out.malformed++;return manual();}
  const legacy=row.ein;
  if (legacy===null) out.legacyNull++;
  else if (typeof legacy!=='string') {out.invalidLegacy++;return manual();}
  else if (legacy==='') out.legacyEmpty++;
  else if (!legacy.trim()) out.legacyWhitespace++;
  else out.legacyNonempty++;
  const normalized=normalizeEinInput(legacy);
  if (normalized!==null && einValidationError(normalized)) {out.invalidLegacy++;return manual();}
  const cipher=row.ein_encrypted;
  if (cipher===null) {
    if (row.ein_blind_index!==null||row.ein_last4!==null) {out.orphanMetadata++;return manual();}
    if (legacy===null) {out.absent++;return {out,actions,value:null};}
    if (normalized===null) {out.planRows++;out.planBlankOnly++;actions.blankOnly=true;return {out,actions,value:null};}
    out.missingCiphertext++;out.planRows++;out.planLegacyOnly++;actions.legacyOnly=true;
    return {out,actions,value:normalized};
  }
  if (typeof cipher!=='string'||!cipher.startsWith('v2.')) {out.invalidCiphertext++;return manual();}
  let value;
  try {
    value=decryptValue(cipher,{...EIN_CONTEXT,rowId:id},env);
    if (!value||normalizeEinInput(value)!==value||einValidationError(value)) throw new Error();
  } catch {out.invalidCiphertext++;return manual();}
  if (classifyCiphertext(cipher).keyId===activeKeyId) out.activeGeneration++;
  else out.retiredGeneration++;
  // A nonnull legacy value is existing evidence. Never plan to erase a
  // disagreement, including a blank retained value paired with a tax ID.
  if (legacy!==null && normalized!==value) {out.legacyMismatch++;return manual();}
  const expectedIndex=einBlindIndex(value,env),expectedLast4=last4(value);
  if (row.ein_blind_index===null) out.indexMissing++;
  else if (row.ein_blind_index!==expectedIndex) out.indexMismatch++;
  if (row.ein_last4===null) out.last4Missing++;
  else if (row.ein_last4!==expectedLast4) out.last4Mismatch++;
  if (legacy!==null) {out.planRetainedLegacy++;actions.retainedLegacy=true;}
  if (out.indexMissing||out.indexMismatch||out.last4Missing||out.last4Mismatch) {
    out.planMetadataRepair++;actions.metadataRepair=true;
  }
  if (out.retiredGeneration) {out.planGenerationRotation++;actions.generationRotation=true;}
  if (Object.keys(actions).length) out.planRows++;
  return {out,actions,value};
}

// Future owner review only. Produce a CAS statement for a validated candidate,
// preserving its current cipher unless it is missing or a retired generation.
// No production entrypoint executes this statement, and it is NEVER printed.
function buildEinCasPlan(row, env=process.env) {
  const activeKeyId=requireExplicitEinKeys(env);
  const {out,actions,value}=inspectRow(row,activeKeyId,env);
  if (out.manualReview||!out.planRows) return null;
  const oldCipher=row.ein_encrypted;
  let nextCipher=oldCipher,nextIndex=row.ein_blind_index,nextLast4=row.ein_last4;
  if (actions.legacyOnly||actions.generationRotation) {
    const encrypted=encryptEin(businessId(row.id),value,env);
    nextCipher=encrypted.ein_encrypted;
    nextIndex=encrypted.ein_blind_index;nextLast4=encrypted.ein_last4;
    if (classifyCiphertext(nextCipher).keyId!==activeKeyId) throw new Error('EIN plan generation mismatch');
  } else if (actions.metadataRepair) {
    nextIndex=einBlindIndex(value,env);nextLast4=last4(value);
  }
  return {
    sql:`UPDATE businesses SET ein=NULL,ein_encrypted=$2,ein_blind_index=$3,ein_last4=$4
      WHERE id=$1::int AND ein IS NOT DISTINCT FROM $5 AND ein_encrypted IS NOT DISTINCT FROM $6
        AND ein_blind_index IS NOT DISTINCT FROM $7 AND ein_last4 IS NOT DISTINCT FROM $8`,
    params:[businessId(row.id),nextCipher,nextIndex,nextLast4,row.ein,row.ein_encrypted,row.ein_blind_index,row.ein_last4],
  };
}

// A full bounded proof/plan scan begins at the lowest database key, includes
// soft-deleted rows, and does not expose IDs or cursors. Abort incomplete scans.
async function verifyBusinessEinCoverage(db,{mode='verify',batchSize=100,maxBatches=100,env=process.env}={}) {
  if (!['verify','plan'].includes(mode)||!Number.isSafeInteger(batchSize)||batchSize<1||batchSize>500||
      !Number.isSafeInteger(maxBatches)||maxBatches<1||maxBatches>100) throw new Error('Invalid EIN proof bounds');
  const activeKeyId=requireExplicitEinKeys(env);
  const report={mode,activeKeyId,keyringMode:'explicit-wrapped',blindIndexSource:'dedicated',
    checked:0,batches:0,complete:false,zeroCoverageDebt:false,...counts()};
  let after=null;
  for(let batch=0;batch<maxBatches;batch++){
    const {rows}=await db.query(
      `SELECT id,ein,ein_encrypted,ein_blind_index,ein_last4 FROM businesses
       WHERE ($1::int IS NULL OR id>$1::int) ORDER BY id LIMIT $2`,[after,batchSize]);
    if(!rows.length){report.complete=true;break;}
    report.batches++;
    for(const row of rows){
      report.checked++;
      const {out}=inspectRow(row,activeKeyId,env);
      for(const key of Object.keys(out)) report[key]+=out[key];
    }
    after=businessId(rows.at(-1).id);
    if(rows.length<batchSize){report.complete=true;break;}
  }
  report.zeroCoverageDebt=report.complete&&report.legacyNull===report.checked&&
    report.manualReview===0&&report.planRows===0&&report.activeGeneration+report.absent===report.checked;
  return report;
}
function applyBusinessEinMigration() { throw new Error('EIN migration is inactive'); }
module.exports={EIN_READ_MIGRATION_ACTIVE,EIN_AUTOMATIC_MUTATION_ACTIVE,requireExplicitEinKeys,verifyBusinessEinCoverage,applyBusinessEinMigration,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({buildEinCasPlan,inspectRow})}:{})};

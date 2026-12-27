'use strict';

// Explicit bounded owner action. Refuses before DB/storage imports while
// source gate OFF. No scheduler or automatic activation.
const encryption=require('../security/creditDisputeEvidenceUploadEncryption');
async function main(args) {
  if(!encryption.STAGE_CREDIT_DISPUTE_EVIDENCE)throw Object.assign(new Error('disabled'),{code:'credit_evidence_encryption_stage_disabled'});
  const [operation,confirmation,afterFlag,afterValue,limitFlag,rawLimit]=args;
  const limit=Number(rawLimit), scan=['--scan-orphan-page','--scan-orphan-source-page'].includes(operation);
  if(args.length!==6 || !['--backfill','--verify','--rotate','--scan-orphan-page','--scan-orphan-source-page'].includes(operation)
    || confirmation!=='--owner-approved-bounded-run'
    || (scan ? afterFlag!=='--cursor'||!afterValue||afterValue.length>4099 :
      afterFlag!=='--after-id'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(afterValue))
    || limitFlag!=='--limit'||!Number.isSafeInteger(limit)||limit<1||limit>10)
    throw Object.assign(new Error('usage'),{code:'credit_evidence_encryption_usage'});
  const db=require('../db'), storage=require('../utils/storage');
  const {withTransaction}=require('../utils/transaction');
  const {enqueueStorageDeletion,sweepEncryptedCreditEvidenceShadows,sweepCreditEvidenceSourceOrphans}=require('../services/storageCleanupService');
  try {
    const result=scan?await (operation==='--scan-orphan-source-page'?sweepCreditEvidenceSourceOrphans:sweepEncryptedCreditEvidenceShadows)({limit,cursor:afterValue==='START'?null:afterValue})
      :await encryption.ownerBatch({db,transaction:withTransaction,storage,queue:enqueueStorageDeletion,
        afterId:afterValue,limit,mode:operation.slice(2)});
    console.log(JSON.stringify({operation,...result,activationApproved:false}));
    if(result.failed||result.missing||result.activeKeyMismatch||result.skipped===true)process.exitCode=1;
  } finally {await db.end();}
}
if(require.main===module)main(process.argv.slice(2)).catch(error=>{
  const code=String(error.code||'');
  console.error(JSON.stringify({success:false,code:code.startsWith('credit_evidence_encryption_')?code:'credit_evidence_encryption_failed'}));
  process.exitCode=1;
});
module.exports={main};

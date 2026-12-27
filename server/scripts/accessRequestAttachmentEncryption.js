'use strict';
// No scheduler or runtime activation. Refuse before importing DB/storage.
const encryption=require('../security/accessRequestAttachmentEncryption');
async function main(args) {
  if(!encryption.STAGE_ACCESS_REQUEST_ATTACHMENT)throw Error('access_attachment_encryption_stage_disabled');
  const [operation,confirmation,afterFlag,afterValue,limitFlag,rawLimit]=args;
  const limit=Number(rawLimit),scan=operation==='--scan-shadow-page';
  if(args.length!==6||!['--backfill','--verify','--rotate','--scan-shadow-page'].includes(operation)
    ||confirmation!=='--owner-approved-bounded-run'
    ||(scan? afterFlag!=='--cursor'||!afterValue||afterValue.length>4099 : afterFlag!=='--after-id'||!/^(0|[1-9][0-9]{0,18})$/.test(afterValue))
    ||limitFlag!=='--limit'||!Number.isSafeInteger(limit)||limit<1||limit>10)throw Error('access_attachment_encryption_usage');
  const db=require('../db'),storage=require('../utils/storage');
  const {withTransaction}=require('../utils/transaction');
  const {enqueueStorageDeletion,sweepAccessAttachmentShadows}=require('../services/storageCleanupService');
  try {
    const result=scan?await sweepAccessAttachmentShadows({limit,cursor:afterValue==='START'?null:afterValue})
      :await encryption.ownerBatch({db,transaction:withTransaction,storage,queue:enqueueStorageDeletion,afterId:afterValue,limit,mode:operation.slice(2)});
    console.log(JSON.stringify({operation,...result,activationApproved:false}));
    if(result.failed||result.missing||result.activeKeyMismatch||result.skipped===true)process.exitCode=1;
  }finally{await db.end();}
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{console.error(JSON.stringify({success:false,code:'access_attachment_encryption_unavailable'}));process.exitCode=1;});
module.exports={main};

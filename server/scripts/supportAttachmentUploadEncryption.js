'use strict';
// Explicit owner-run. Source OFF rejects before importing DB/provider.
const e=require('../security/restaurantSupportAttachmentEncryption');
async function main(args){
  if(!e.STAGE_SUPPORT_ATTACHMENT_ENCRYPTION)throw new Error('stage_disabled');
  const [operation,confirmation,flag,cursor,limitFlag,rawLimit]=args,limit=Number(rawLimit);
  if(args.length!==6||!['--backfill','--verify','--scan-orphan-page'].includes(operation)
    ||confirmation!=='--owner-approved-bounded-run'||limitFlag!=='--limit'||!Number.isSafeInteger(limit)||limit<1||limit>10
    ||(operation==='--scan-orphan-page'?(flag!=='--cursor'||!cursor||cursor.length>4099):(flag!=='--after-id'||!/^(0|[1-9][0-9]{0,18})$/.test(cursor))))throw Error('invalid_arguments');
  const db=require('../db'),storage=require('../utils/storage'),readiness=require('../services/supportAttachmentReadiness');
  const {enqueueStorageDeletion,sweepEncryptedSupportAttachmentShadows}=require('../services/storageCleanupService');
  const {withTransaction}=require('../utils/transaction');
  try{
    const result=operation==='--scan-orphan-page'?await sweepEncryptedSupportAttachmentShadows({cursor:cursor==='START'?null:cursor,limit}):
      await (operation==='--backfill'?readiness.backfillBatch:readiness.verifyBatch)({db,storage,transaction:withTransaction,queue:enqueueStorageDeletion,afterId:cursor,limit});
    console.log(JSON.stringify({operation,...result,activationApproved:false}));
    if(result.failed||result.blocked||result.missing||result.invalid||result.mismatch||result.retired||result.changed||result.skipped)process.exitCode=1;
  }finally{await db.end();}
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{console.error('Support attachment encryption operation unavailable; check owner stage and explicit inputs.');process.exitCode=1;});
module.exports={main};

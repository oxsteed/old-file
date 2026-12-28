'use strict';
const encryption=require('../security/franchiseApplicationDocumentEncryption');
async function main(args){
  if(!encryption.STAGE_FRANCHISE_APPLICATION_DOCUMENT)throw Error('franchise_document_encryption_stage_disabled');
  const [operation,confirmation,afterFlag,afterValue,limitFlag,rawLimit]=args;
  const limit=Number(rawLimit),scan=operation==='--scan-shadow-page';
  if(args.length!==6||!['--backfill','--verify','--rotate','--scan-shadow-page'].includes(operation)
    ||confirmation!=='--owner-approved-bounded-run'
    ||(scan?afterFlag!=='--cursor'||!afterValue||afterValue.length>4099:afterFlag!=='--after-id'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(afterValue))
    ||limitFlag!=='--limit'||!Number.isSafeInteger(limit)||limit<1||limit>10)throw Error('franchise_document_encryption_usage');
  const db=require('../db'),storage=require('../utils/storage');
  const {withTransaction}=require('../utils/transaction');
  const {enqueueStorageDeletion,sweepFranchiseDocumentShadows}=require('../services/storageCleanupService');
  try{
    const result=scan?await sweepFranchiseDocumentShadows({limit,cursor:afterValue==='START'?null:afterValue})
      :await encryption.ownerBatch({db,transaction:withTransaction,storage,queue:enqueueStorageDeletion,afterId:afterValue,limit,mode:operation.slice(2)});
    console.log(JSON.stringify({operation,...result,activationApproved:false}));
    if(result.failed||result.missing||result.activeKeyMismatch||result.skipped===true)process.exitCode=1;
  }finally{await db.end();}
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{console.error(JSON.stringify({success:false,code:'franchise_document_encryption_unavailable'}));process.exitCode=1;});
module.exports={main};

'use strict';
const ownerGates=require('../security/messageOwnerMaintenanceGates');
async function main(args){
  if(!ownerGates.SCHEDULED_MESSAGE_OWNER_MAINTENANCE_APPROVED)
    throw Object.assign(new Error('disabled'),{code:'scheduled_message_encryption_owner_maintenance_disabled'});
  const encryption=require('../security/scheduledMessageContentEncryption');
  if(!encryption.STAGE_SCHEDULED_MESSAGES)throw Object.assign(new Error('disabled'),{code:'scheduled_message_encryption_stage_disabled'});
  const [operation,confirmation,afterFlag,rawId,limitFlag,rawLimit]=args;
  const limit=Number(rawLimit);
  if(args.length!==6||!['--backfill','--verify','--rotate','--redact-erased'].includes(operation)
    ||confirmation!=='--owner-approved-bounded-run'||afterFlag!=='--after-id'
    ||(rawId!=='START'&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId))
    ||limitFlag!=='--limit'||!Number.isSafeInteger(limit)||limit<1||limit>100)
    throw Object.assign(new Error('usage'),{code:'scheduled_message_encryption_usage'});
  const db=require('../db'),{withTransaction}=require('../utils/transaction');
  try{
    const result=await encryption.ownerBatch({db,transaction:withTransaction,afterId:rawId==='START'?null:rawId,limit,mode:operation.slice(2)});
    console.log(JSON.stringify({operation,...result,activationApproved:false}));
    if(result.failed||result.missing||result.activeKeyMismatch||result.erasedBlocked||result.ambiguousErasure)process.exitCode=1;
  }finally{await db.end();}
}
if(require.main===module)main(process.argv.slice(2)).catch(error=>{
  const code=String(error.code||'');
  console.error(JSON.stringify({success:false,code:code.startsWith('scheduled_message_encryption_')?code:'scheduled_message_encryption_failed'}));
  process.exitCode=1;
});
module.exports={main};

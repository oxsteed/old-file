'use strict';
const ownerGates=require('../security/messageOwnerMaintenanceGates');
async function main(args){
  if(!ownerGates.MESSAGE_NOTIFICATION_OUTBOX_OWNER_MAINTENANCE_APPROVED)
    throw Object.assign(new Error('disabled'),{code:'message_notification_outbox_owner_maintenance_disabled'});
  const encryption=require('../security/messageNotificationOutboxEncryption');
  if(!encryption.STAGE_MESSAGE_NOTIFICATION_OUTBOX)throw Object.assign(new Error('disabled'),{code:'message_notification_outbox_stage_disabled'});
  const [op,confirmation,afterFlag,rawId,limitFlag,rawLimit]=args;
  const limit=Number(rawLimit);
  if(args.length!==6||!['--backfill','--verify','--rotate','--redact-erased'].includes(op)
    ||confirmation!=='--owner-approved-bounded-run'||afterFlag!=='--after-id'
    ||(rawId!=='START'&&(!/^[1-9][0-9]{0,18}$/.test(rawId)||BigInt(rawId)>9223372036854775807n))
    ||limitFlag!=='--limit'||!Number.isSafeInteger(limit)||limit<1||limit>100)
    throw Object.assign(new Error('usage'),{code:'message_notification_outbox_usage'});
  const db=require('../db'),{withTransaction}=require('../utils/transaction');
  try{
    const result=await encryption.ownerBatch({db,transaction:withTransaction,afterId:rawId==='START'?null:rawId,limit,mode:op.slice(2)});
    console.log(JSON.stringify({operation:op,...result,activationApproved:false}));
    if(result.failed||result.missing||result.activeKeyMismatch||result.erasedBlocked||result.ambiguousErasure)process.exitCode=1;
  }finally{await db.end();}
}
if(require.main===module)main(process.argv.slice(2)).catch(error=>{
  const code=String(error.code||'');
  console.error(JSON.stringify({success:false,code:code.startsWith('message_notification_outbox_')?code:'message_notification_outbox_failed'}));process.exitCode=1;
});
module.exports={main};

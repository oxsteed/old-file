'use strict';
const queue=require('../security/guestMessageQueueEncryption');
async function main(args){
  if(!queue.STAGE_GUEST_MESSAGE_QUEUE)
    throw Object.assign(new Error('disabled'),{code:'guest_message_queue_encryption_stage_disabled'});
  const [operation,confirmation,afterFlag,rawId,limitFlag,rawLimit]=args;
  const limit=Number(rawLimit);
  if(args.length!==6||!['--backfill','--verify','--rotate'].includes(operation)
    ||confirmation!=='--owner-approved-bounded-run'||afterFlag!=='--after-id'
    ||!/^(0|[1-9][0-9]{0,18})$/.test(rawId)||BigInt(rawId)>9223372036854775807n
    ||limitFlag!=='--limit'||!Number.isSafeInteger(limit)||limit<1||limit>100)
    throw Object.assign(new Error('usage'),{code:'guest_message_queue_encryption_usage'});
  const db=require('../db'),{withTransaction}=require('../utils/transaction');
  try{
    const result=await queue.ownerBatch({db,transaction:withTransaction,afterId:rawId,limit,mode:operation.slice(2)});
    console.log(JSON.stringify({operation,...result,activationApproved:false}));
    if(result.failed||result.missing||result.activeKeyMismatch||result.oversizeBlocked||result.erasedBlocked||result.nonpositiveIdBlocked!=='0')process.exitCode=1;
  }finally{await db.end();}
}
if(require.main===module)main(process.argv.slice(2)).catch(error=>{
  const code=String(error.code||'');
  console.error(JSON.stringify({success:false,code:code.startsWith('guest_message_queue_encryption_')?code:'guest_message_queue_encryption_failed'}));
  process.exitCode=1;
});
module.exports={main};

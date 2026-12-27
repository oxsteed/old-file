'use strict';
const encryption=require('../security/supportTranscriptContentEncryption');
async function main(args){
  if(!encryption.STAGE_SUPPORT_TRANSCRIPTS)throw Object.assign(new Error('disabled'),{code:'support_transcript_encryption_stage_disabled'});
  const [operation,confirmation,afterFlag,rawId,limitFlag,rawLimit]=args;
  const limit=Number(rawLimit);
  if(args.length!==6||!['--backfill','--verify','--rotate'].includes(operation)
    ||confirmation!=='--owner-approved-bounded-run'||afterFlag!=='--after-id'
    ||(rawId!=='START'&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId))
    ||limitFlag!=='--limit'||!Number.isSafeInteger(limit)||limit<1||limit>10)
    throw Object.assign(new Error('usage'),{code:'support_transcript_encryption_usage'});
  const db=require('../db'),{withTransaction}=require('../utils/transaction');
  try{
    const result=await encryption.ownerBatch({db,transaction:withTransaction,afterId:rawId==='START'?null:rawId,limit,mode:operation.slice(2)});
    console.log(JSON.stringify({operation,...result,activationApproved:false}));
    if(result.failed||result.missing||result.activeKeyMismatch||result.erasedBlocked||result.oversizeBlocked)process.exitCode=1;
  }finally{await db.end();}
}
if(require.main===module)main(process.argv.slice(2)).catch(error=>{
  const code=String(error.code||'');
  console.error(JSON.stringify({success:false,code:code.startsWith('support_transcript_encryption_')?code:'support_transcript_encryption_failed'}));
  process.exitCode=1;
});
module.exports={main};

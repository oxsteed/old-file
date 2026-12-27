'use strict';
const drafts=require('../security/supportAiDraftBodyEncryption');
async function main(args){
  if(!drafts.STAGE_SUPPORT_AI_DRAFT_BODIES)throw Object.assign(new Error('disabled'),{code:'support_ai_draft_encryption_stage_disabled'});
  const [operation,approval,afterFlag,id,limitFlag,rawLimit]=args,limit=Number(rawLimit);
  if(args.length!==6||!['--backfill','--verify','--rotate'].includes(operation)
    ||approval!=='--owner-approved-bounded-run'||afterFlag!=='--after-id'
    ||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ||limitFlag!=='--limit'||!Number.isSafeInteger(limit)||limit<1||limit>100)
    throw Object.assign(new Error('usage'),{code:'support_ai_draft_encryption_usage'});
  const db=require('../db'),{withTransaction}=require('../utils/transaction');
  try{
    const result=await drafts.ownerBatch({db,transaction:withTransaction,afterId:id,limit,mode:operation.slice(2)});
    console.log(JSON.stringify({operation,...result,activationApproved:false}));
    if(result.failed||result.missing||result.activeKeyMismatch||result.generationMismatch||result.erasedBlocked
      ||result.zeroIdBlocked!=='0'||(operation==='--verify'&&result.skipped))process.exitCode=1;
  }finally{await db.end();}
}
if(require.main===module)main(process.argv.slice(2)).catch(error=>{
  const code=String(error.code||'');
  console.error(JSON.stringify({success:false,code:code.startsWith('support_ai_draft_encryption_')?code:'support_ai_draft_encryption_failed'}));
  process.exitCode=1;
});
module.exports={main};

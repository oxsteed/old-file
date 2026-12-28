'use strict';
const challenge=require('../security/directQuoteChallengeZipEncryption');
async function main(args){
  if(!challenge.STAGE_DIRECT_QUOTE_CHALLENGE_ZIP)throw Object.assign(new Error('disabled'),{code:'direct_quote_challenge_zip_stage_disabled'});
  const [operation,approval,afterFlag,id,limitFlag,rawLimit]=args,limit=Number(rawLimit);
  if(args.length!==6||!['--backfill','--verify','--rotate'].includes(operation)
    ||approval!=='--owner-approved-bounded-run'||afterFlag!=='--after-id'
    ||!/^(0|[1-9][0-9]{0,18})$/.test(id)||BigInt(id)>9223372036854775807n
    ||limitFlag!=='--limit'||!Number.isSafeInteger(limit)||limit<1||limit>100)
    throw Object.assign(new Error('usage'),{code:'direct_quote_challenge_zip_usage'});
  const db=require('../db'),{withTransaction}=require('../utils/transaction');
  try{
    const result=await challenge.ownerBatch({db,transaction:withTransaction,afterId:id,limit,mode:operation.slice(2)});
    console.log(JSON.stringify({operation,...result,activationApproved:false}));
    if(result.failed||result.missing||result.activeKeyMismatch||result.erasedBlocked||result.nonpositiveIdBlocked!=='0'
      ||(operation==='--verify'&&result.skipped))process.exitCode=1;
  }finally{await db.end();}
}
if(require.main===module)main(process.argv.slice(2)).catch(error=>{
  const code=String(error.code||'');
  console.error(JSON.stringify({success:false,code:code.startsWith('direct_quote_challenge_zip_')?code:'direct_quote_challenge_zip_failed'}));
  process.exitCode=1;
});
module.exports={main};

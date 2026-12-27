'use strict';
const e=require('../security/careerResumeEncryption');
async function main(args){
  if(!e.STAGE_CAREER_RESUME_ENCRYPTION)throw Error('stage_disabled');
  const [operation,confirmation,flag,value,limitFlag,rawLimit]=args,limit=Number(rawLimit);
  if(args.length!==6||!['--backfill','--verify','--scan-orphan-page'].includes(operation)||confirmation!=='--owner-approved-bounded-run'
    ||limitFlag!=='--limit'||!Number.isSafeInteger(limit)||limit<1||limit>10
    ||(operation==='--scan-orphan-page'?(flag!=='--cursor'||!value||value.length>4099):(flag!=='--after-fingerprint'||!(/^[a-f0-9]{64}$/.test(value)||value==='START'))))throw Error('invalid_arguments');
  const db=require('../db'),storage=require('../utils/storage'),proof=require('../services/careers/resumeReadiness');
  const {enqueueStorageDeletion:queue,refreshStagedUploadReservation:refresh,cleanupEnabled}=require('../services/storageCleanupService');
  const {withTransaction:transaction}=require('../utils/transaction');
  try{
    if(operation==='--scan-orphan-page'&&!cleanupEnabled())throw Error('cleanup_disabled');
    const result=operation==='--scan-orphan-page'?await proof.sweepShadowPage({db,storage,queue,limit,cursor:value==='START'?null:value}):
      await (operation==='--backfill'?proof.backfill:proof.verify)({db,storage,queue,refresh,transaction,limit,after:value==='START'?'':value});
    console.log(JSON.stringify({operation,...result,activationApproved:false}));
    if(result.failed||result.blocked||result.missing||result.invalid||result.mismatch||result.retired||result.changed||(operation==='--verify'&&(result.totalMissing!=='0'||result.unreferencedSidecars!=='0')))process.exitCode=1;
  }finally{await db.end();}
}
if(require.main===module)main(process.argv.slice(2)).catch(()=>{console.error('Résumé encryption operation unavailable; check explicit owner stage and input.');process.exitCode=1;});
module.exports={main};

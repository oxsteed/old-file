'use strict';
const cron=require('node-cron');
const logger=require('../utils/logger');
const {withFencedJobLock}=require('./jobLockingService');
const {sweepExpiredPrintEditions}=require('../services/creditPrint/retention');
const JOB_NAME='credit-print-retention';
async function runCreditPrintRetention(){
  // Privacy deletion must continue when the rail or feature is paused.
  return withFencedJobLock(JOB_NAME,async fence=>{
    fence.assertActive();
    const result=await sweepExpiredPrintEditions();
    if(result.retired)logger.info('Expired printed Credit credentials retired',{count:result.retired});
    return result;
  },120,{throwOnLockError:true});
}
function startCreditPrintRetentionJob(){
  return cron.schedule('40 */5 * * * *',()=>runCreditPrintRetention().catch(error=>logger.warn('Printed Credit retention failed',{code:error.code||'retention_failed'})),{timezone:'America/New_York'});
}
module.exports={runCreditPrintRetention,startCreditPrintRetentionJob};

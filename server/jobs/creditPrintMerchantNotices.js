'use strict';
const cron=require('node-cron');
const logger=require('../utils/logger');
const {withFencedJobLock}=require('./jobLockingService');
const {drainMerchantNotices}=require('../services/creditPrint/merchantNotices');
const JOB_NAME='credit-print-merchant-notices';
async function runCreditPrintMerchantNotices(){
  return withFencedJobLock(JOB_NAME,async fence=>{
    fence.assertActive();return drainMerchantNotices();
  },120,{throwOnLockError:true});
}
function startCreditPrintMerchantNoticesJob(){
  return cron.schedule('50 * * * * *',()=>runCreditPrintMerchantNotices().catch(error=>logger.warn('Printed Credit merchant notice drain failed',{code:error.code||'notice_failed'})),{timezone:'America/New_York'});
}
module.exports={runCreditPrintMerchantNotices,startCreditPrintMerchantNoticesJob};

'use strict';
const cron=require('node-cron');
const logger=require('../utils/logger');
const {withFencedJobLock}=require('./jobLockingService');
const {reconcileRentalRefunds}=require('../services/hubFinanceService');
const JOB_NAME='hub-rental-refund-reconciliation',CRON_EXPRESSION='37 */5 * * * *';
async function runHubRentalRefundReconciliation(){
 let result={refunded:0,pending:0};
 await withFencedJobLock(JOB_NAME,async fence=>{
   fence.assertActive();
   // Existing obligations remain payable even when new Hub work is paused.
   if(!(await fence.db.query("SELECT to_regclass('public.hub_rental_funding') AS tbl")).rows[0]?.tbl)return;
   result=await reconcileRentalRefunds({fence,limit:25});
 },300,{throwOnLockError:true,throwOnError:true});
 return result;
}
function startHubRentalRefundReconciliationJob(){
 return cron.schedule(CRON_EXPRESSION,()=>runHubRentalRefundReconciliation().catch(e=>{
   logger.error('Hub rental refund reconciliation failed',{code:e.code||'unknown'});
 }),{timezone:'UTC'});
}
module.exports={runHubRentalRefundReconciliation,startHubRentalRefundReconciliationJob,JOB_NAME};

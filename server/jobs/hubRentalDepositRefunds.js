'use strict';
const cron=require('node-cron'),logger=require('../utils/logger'),{withFencedJobLock}=require('./jobLockingService');
const {reconcileRefunds}=require('../services/hubRentalDepositService');
const JOB_NAME='hub-rental-deposit-refunds';
async function runHubRentalDepositRefunds(){
 let result={refunded:0,pending:0};
 await withFencedJobLock(JOB_NAME,async fence=>{
  fence.assertActive();if(!(await fence.db.query("SELECT to_regclass('public.hub_rental_deposits') tbl")).rows[0]?.tbl)return;
  result=await reconcileRefunds({fence,limit:25});
 },300,{throwOnLockError:true,throwOnError:true});
 return result;
}
function startHubRentalDepositRefundsJob(){return cron.schedule('43 */5 * * * *',()=>runHubRentalDepositRefunds().catch(e=>logger.error('Hub deposit reconciliation failed',{code:e.code||'unknown'})),{timezone:'UTC'});}
module.exports={runHubRentalDepositRefunds,startHubRentalDepositRefundsJob,JOB_NAME};

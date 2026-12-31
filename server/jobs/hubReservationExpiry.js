'use strict';
const cron=require('node-cron');
const logger=require('../utils/logger');
const {withFencedJobLock}=require('./jobLockingService');
const {reconcileExpiredReservations}=require('../services/hubCommerceService');
const JOB_NAME='hub-reservation-expiry';
async function runHubReservationExpiry(){
 let result={cancelled:0,pending:0};
 await withFencedJobLock(JOB_NAME,async fence=>{
  fence.assertActive();
  if(!(await fence.db.query("SELECT to_regclass('public.hub_marketplace_orders') tbl")).rows[0]?.tbl)return;
  result=await reconcileExpiredReservations({fence,limit:25});
 },300,{throwOnLockError:true,throwOnError:true});
 return result;
}
function startHubReservationExpiryJob(){
 return cron.schedule('47 */5 * * * *',()=>runHubReservationExpiry().catch(e=>logger.error('Hub reservation expiry failed',{code:e.code||'unknown'})),{timezone:'UTC'});
}
module.exports={runHubReservationExpiry,startHubReservationExpiryJob,JOB_NAME};

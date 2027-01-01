'use strict';
const cron=require('node-cron');
const pool=require('../db');
const logger=require('../utils/logger');
const {withFencedJobLock}=require('./jobLockingService');
const {sweep}=require('../services/marketplaceSlaService');
async function runMarketplaceSlaJob(){
 try{return await withFencedJobLock('marketplace-retail-sla',()=>sweep(pool),300);}
 catch(err){logger.warn('Marketplace SLA sweep deferred',{error:err.message});}
}
function startMarketplaceSlaJob(){return cron.schedule('*/15 * * * *',runMarketplaceSlaJob);}
module.exports={runMarketplaceSlaJob,startMarketplaceSlaJob};

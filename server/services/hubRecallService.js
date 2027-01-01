'use strict';
const AppError=require('../utils/appError');
const {withTransaction}=require('../utils/transaction');
const {shape,uuid,code}=require('./warehouseCustodyInput');
const RECALL_IMPACT_ACTIVE=false;
const deny=(status=409,code='hub_recall_evidence')=>{throw new AppError('Hub recall evidence unavailable',status,code);};
function normalize(actor,site,input){
 if(actor?.country!=='HT')deny(404,'hub_scope');
 shape(input,['skuId','lot']);
 const lot=code(input.lot);
 if(lot!==input.lot)deny(400,'hub_recall_lot');
 return [uuid(site),uuid(actor.userId),uuid(input.skuId),lot];
}
async function readImpact(pool,actor,site,input){
 const args=normalize(actor,site,input);
 return withTransaction(pool,async db=>{
  // Existing site lock needs row-locking transaction semantics. The fixed
  // DB routine executes only read/authorization/locks; never changes stock.
  await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  const {rows}=await db.query('SELECT public.hub_recall_impact($1,$2,$3,$4) AS data',args);
  if(rows.length!==1||!rows[0].data)deny();
  return rows[0].data;
 },'hub_recall_impact').catch(err=>{
  if(err.code==='42501')deny(404,'hub_scope');
  if(['23514','22023','P0002'].includes(err.code))deny();
  throw err;
 });
}
function impact(pool,actor,site,input){
 if(!RECALL_IMPACT_ACTIVE)deny(503,'hub_recall_pending');
 return readImpact(pool,actor,site,input);
}
module.exports={RECALL_IMPACT_ACTIVE,impact,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({readImpact,normalize})}:{})};

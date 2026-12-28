'use strict';
// Internal pull consumer only. No scheduler, queue, HTTP handler or provider.
// Use a separate consumer pool with SELECT on the work view and EXECUTE on
// wms_record_charge only. Each returned acknowledgement follows COMMIT.
const {uuid,fail}=require('./warehouseCustodyInput');
const {day}=require('./warehouseClientInput');
const {withTransaction}=require('../utils/transaction');

function record(pool,site,eventId,storageDay){
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    const result=await db.query('SELECT outcome,charge_id FROM wms_record_charge($1,$2,$3)',[site,eventId,storageDay]);
    const ack=result.rows[0];
    if(result.rowCount!==1||!['recorded','replay','unpriced'].includes(ack?.outcome)||
      (ack.outcome==='unpriced')!==(ack.charge_id===null))fail('changed',409);
    return ack;
  },'warehouse_unbilled');
}

function consume(pool,custodyId,eventId){
  return record(pool,uuid(custodyId),uuid(eventId),null);
}
function snapshot(pool,custodyId,storageDay){
  return record(pool,uuid(custodyId),null,day(storageDay));
}

// A cursor lets a coordinator surface gaps without letting old unpriced
// events starve later work. A new pass starts at null to pick up fresh rows.
async function batch(pool,custodyId,after=null){
  const site=uuid(custodyId);
  const {rows}=await pool.query(`SELECT event_id FROM wms_pending_charges
    WHERE custody_id=$1 AND ($2::uuid IS NULL OR event_id>$2) ORDER BY event_id LIMIT 26`,
  [site,after===null?null:uuid(after)]);
  const results=[];
  for(const {event_id} of rows.slice(0,25)){
    results.push({event_id,...await consume(pool,site,event_id)});
  }
  return {results,next:rows.length>25?results.at(-1).event_id:null};
}
module.exports={consume,snapshot,batch};

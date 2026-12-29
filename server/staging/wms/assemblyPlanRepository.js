'use strict';
// Source-only proposal adapter. The authenticated server context supplies
// actor, never request JSON. Creating a sealed plan does not hold stock.
const {createHash,randomUUID}=require('node:crypto');
const AppError=require('../../utils/appError');
const UUID=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX=9223372036854775807n;
const fail=(c,s=400)=>{throw new AppError('Assembly plan refused',s,'wms_'+c);};
function uuid(v){if(typeof v!=='string'||!UUID.test(v))fail('request');return v.toLowerCase();}
function qty(v){if(typeof v!=='string'||!/^[1-9]\d{0,18}$/.test(v)||BigInt(v)>MAX)fail('quantity');return v;}
function hash(v){return createHash('sha256').update(v).digest();}
function exact(o,keys){return o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));}
async function prepareAssemblyPlan(pool,actor,raw){
  if(!exact(raw,['requestId','custodyId','bomDraftId','workstationReservationId','batchCount','inputs'])
      ||typeof actor?.country!=='string'||!/^[A-Z]{2}$/.test(actor.country)||!Array.isArray(raw.inputs)||raw.inputs.length<1||raw.inputs.length>100)fail('request');
  const actorId=uuid(actor.userId),country=actor.country,custodyId=uuid(raw.custodyId),bomDraftId=uuid(raw.bomDraftId),
    workstationReservationId=uuid(raw.workstationReservationId),batchCount=qty(raw.batchCount);
  const items=raw.inputs.map(x=>{if(!exact(x,['lineId','units']))fail('request');return {lineId:uuid(x.lineId),units:qty(x.units)};}).sort((a,b)=>a.lineId<b.lineId?-1:a.lineId>b.lineId?1:0);
  if(new Set(items.map(x=>x.lineId)).size!==items.length)fail('duplicate_input');
  const key=hash('assembly-plan-v1|'+custodyId+'|'+uuid(raw.requestId));
  const fingerprint=hash(JSON.stringify({actorId,country,custodyId,bomDraftId,workstationReservationId,batchCount,items}));
  const db=await pool.connect();
  try{
    await db.query('BEGIN');
    const authority=await db.query("SELECT wms_lock_assembly_bom($1,$2,$3,'merchant','plan') AS allowed",[custodyId,actorId,country]);
    if(authority.rows[0]?.allowed!==true)fail('assembly_scope',404);
    const prior=await db.query('SELECT id,actor_id,fingerprint,output_units FROM wms_assembly_plans WHERE custody_id=$1 AND request_digest=$2',[custodyId,key]);
    if(prior.rowCount){
      const p=prior.rows[0];
      if(p.actor_id!==actorId||!p.fingerprint.equals(fingerprint))fail('idempotency_conflict',409);
      await db.query('COMMIT');
      return {planId:p.id,outputUnits:p.output_units,replayed:true,stockReserved:false,canConsumeInputs:false};
    }
    const {rows}=await db.query('SELECT d.output_units_per_batch FROM wms_assembly_bom_drafts d JOIN wms_assembly_bom_approvals a ON a.draft_id=d.id WHERE d.id=$1 AND d.custody_id=$2',[bomDraftId,custodyId]);
    if(rows.length!==1)fail('bom_scope',404);
    const output=BigInt(rows[0].output_units_per_batch)*BigInt(batchCount);
    if(output>MAX)fail('quantity');
    const planId=randomUUID();
    await db.query(`INSERT INTO wms_assembly_plans(id,custody_id,bom_draft_id,workstation_reservation_id,batch_count,output_units,actor_id,country,request_digest,fingerprint)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[planId,custodyId,bomDraftId,workstationReservationId,batchCount,String(output),actorId,country,key,fingerprint]);
    for(const input of items){
      const r=await db.query('SELECT lpn_id,sku_id,position_event FROM wms_out_stock WHERE custody_id=$1 AND line_id=$2',[custodyId,input.lineId]);
      if(r.rowCount!==1)fail('component_scope',404);
      const line=r.rows[0];
      await db.query('INSERT INTO wms_assembly_plan_inputs(plan_id,custody_id,line_id,lpn_id,sku_id,position_event,units) VALUES($1,$2,$3,$4,$5,$6,$7)',
        [planId,custodyId,input.lineId,line.lpn_id,line.sku_id,line.position_event,input.units]);
    }
    await db.query('INSERT INTO wms_assembly_plan_seals(plan_id,custody_id) VALUES($1,$2)',[planId,custodyId]);
    await db.query('COMMIT');
    return {planId,outputUnits:String(output),replayed:false,stockReserved:false,canConsumeInputs:false};
  }catch(e){await db.query('ROLLBACK').catch(()=>{});if(e.code==='wms_client_denied'||e.constraint==='wms_client_denied')fail('assembly_scope',404);if(['23514','23503','P0002'].includes(e.code))fail('assembly_changed',409);throw e;}
  finally{db.release();}
}
module.exports={prepareAssemblyPlan};

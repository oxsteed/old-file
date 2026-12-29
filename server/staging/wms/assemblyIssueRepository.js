'use strict';
// Source only. One operator commits one complete BOM issue in the canonical
// WMS ledger. No output, QA release, catalog sync, or real charges.
const {randomUUID,createHash}=require('node:crypto');
const AppError=require('../../utils/appError');
const UUID=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const fail=(c,s=400)=>{throw new AppError('Assembly issue refused',s,'wms_'+c);};
function uuid(v){if(typeof v!=='string'||!UUID.test(v))fail('request');return v.toLowerCase();}
async function issueAssemblyPlan(pool,actor,raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==2||!Object.hasOwn(raw,'planId')||!Object.hasOwn(raw,'custodyId')
      ||typeof actor?.country!=='string'||!/^[A-Z]{2}$/.test(actor.country))fail('request');
  const actorId=uuid(actor.userId),planId=uuid(raw.planId),site=uuid(raw.custodyId);
  const db=await pool.connect();
  try{
    await db.query('BEGIN');
    const checked=await db.query("SELECT wms_lock_assembly_bom($1,$2,$3,'operator','issue') AS allowed",[site,actorId,actor.country]);
    if(checked.rows[0]?.allowed!==true)fail('assembly_scope',404);
    const plan=await db.query('SELECT id,country FROM wms_assembly_plans WHERE id=$1 AND custody_id=$2',[planId,site]);
    if(plan.rowCount!==1||plan.rows[0].country!==actor.country)fail('assembly_scope',404);
    const prior=await db.query('SELECT actor_id FROM wms_assembly_issues WHERE plan_id=$1 AND custody_id=$2',[planId,site]);
    if(prior.rowCount){
      if(prior.rows[0].actor_id!==actorId)fail('issue_conflict',409);
      await db.query('COMMIT');
      return {planId,replayed:true,status:'components_issued',outputCreatedByIssue:false};
    }
    await db.query('INSERT INTO wms_assembly_issues(plan_id,custody_id,actor_id) VALUES($1,$2,$3)',[planId,site,actorId]);
    const {rows:items}=await db.query('SELECT line_id,lpn_id,units FROM wms_assembly_plan_inputs WHERE plan_id=$1 AND custody_id=$2 ORDER BY line_id',[planId,site]);
    for(const i of items){
      const {rows}=await db.query('SELECT bin_id FROM wms_out_stock WHERE line_id=$1 AND lpn_id=$2 AND custody_id=$3',[i.line_id,i.lpn_id,site]);
      if(rows.length!==1)fail('component_scope',404);
      const opId=randomUUID();
      const fp=createHash('sha256').update('assembly-issue-v1|'+planId+'|'+i.line_id+'|'+i.units).digest();
      await db.query("INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind) VALUES($1,$2,$3,$4,$5,'assembly_issue')",[opId,site,actorId,randomUUID(),fp]);
      await db.query(`INSERT INTO wms_movements(id,custody_id,lpn_id,kind,source_bin,destination_bin,reason,assembly_plan_id,assembly_line_id,assembly_units)
        VALUES($1,$2,$3,'assembly_issue',$4,$4,'assembly_component',$5,$6,$7)`,[opId,site,i.lpn_id,rows[0].bin_id,planId,i.line_id,i.units]);
    }
    await db.query('INSERT INTO wms_assembly_issue_seals(plan_id,custody_id) VALUES($1,$2)',[planId,site]);
    await db.query('COMMIT');
    return {planId,replayed:false,status:'components_issued',outputCreatedByIssue:false};
  }catch(e){await db.query('ROLLBACK').catch(()=>{});if(e.constraint==='wms_client_denied')fail('assembly_scope',404);if(['23514','23503','P0002'].includes(e.code))fail('assembly_changed',409);throw e;}
  finally{db.release();}
}
module.exports={issueAssemblyPlan};

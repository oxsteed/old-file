'use strict';
// Source-only authenticated quality review and distinct stock-release command.
// No customer payment, billing, shipment, or catalog publication.
const {createHash,randomUUID}=require('node:crypto');
const AppError=require('../../utils/appError');
const UUID=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const CHECK=/^[a-z][a-z0-9_]{0,47}$/;
const fail=(c,s=400)=>{throw new AppError('Assembly quality operation refused',s,'wms_'+c);};
function exact(v,keys){return v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));}
function id(v){if(typeof v!=='string'||!UUID.test(v))fail('request');return v.toLowerCase();}
function actorContext(actor){if(typeof actor?.country!=='string'||!/^[A-Z]{2}$/.test(actor.country))fail('request');return {id:id(actor.userId),country:actor.country};}
const fingerprint=value=>createHash('sha256').update(JSON.stringify(value)).digest();
async function tx(pool,fn){const db=await pool.connect();try{await db.query('BEGIN');const result=await fn(db);await db.query('COMMIT');return result;}
 catch(e){await db.query('ROLLBACK').catch(()=>{});if(e.constraint==='wms_client_denied')fail('assembly_scope',404);if(['23514','23503','23505','P0002'].includes(e.code))fail('assembly_changed',409);throw e;}finally{db.release();}}
async function auth(db,actor,site,action){
 const r=await db.query("SELECT wms_lock_assembly_bom($1,$2,$3,'operator',$4) AS allowed",[site,actor.id,actor.country,action]);
 if(r.rows[0]?.allowed!==true)fail('assembly_scope',404);
}
async function reviewAssemblyOutput(pool,actor_,raw){
 const actor=actorContext(actor_);
 if(!exact(raw,['custodyId','planId','checks'])||!Array.isArray(raw.checks)||raw.checks.length<1||raw.checks.length>50)fail('request');
 const site=id(raw.custodyId),planId=id(raw.planId);
 const checks=raw.checks.map(c=>{if(!exact(c,['checkCode','passed'])||typeof c.checkCode!=='string'||!CHECK.test(c.checkCode)||typeof c.passed!=='boolean')fail('checks');return {...c};})
   .sort((a,b)=>a.checkCode<b.checkCode?-1:a.checkCode>b.checkCode?1:0);
 if(new Set(checks.map(c=>c.checkCode)).size!==checks.length)fail('checks');
 const fp=fingerprint({site,planId,reviewer:actor.id,checks});
 return tx(pool,async db=>{
   await auth(db,actor,site,'quality');
   const plan=await db.query('SELECT bom_draft_id,country FROM wms_assembly_plans WHERE id=$1 AND custody_id=$2',[planId,site]);
   if(plan.rowCount!==1||plan.rows[0].country!==actor.country)fail('assembly_scope',404);
   const prior=await db.query('SELECT r.reviewer_id,r.fingerprint,s.passed FROM wms_assembly_quality_reviews r JOIN wms_assembly_quality_seals s ON s.plan_id=r.plan_id WHERE r.plan_id=$1 AND r.custody_id=$2',[planId,site]);
   if(prior.rowCount){const x=prior.rows[0];if(x.reviewer_id!==actor.id||!x.fingerprint.equals(fp))fail('quality_conflict',409);return {planId,replayed:true,passed:x.passed,reviewDoesNotReleaseStock:true};}
   await db.query('INSERT INTO wms_assembly_quality_reviews(plan_id,custody_id,reviewer_id,fingerprint) VALUES($1,$2,$3,$4)',[planId,site,actor.id,fp]);
   for(const c of checks)await db.query('INSERT INTO wms_assembly_quality_checks(plan_id,custody_id,bom_draft_id,check_code,passed) VALUES($1,$2,$3,$4,$5)',[planId,site,plan.rows[0].bom_draft_id,c.checkCode,c.passed]);
   const seal=await db.query('INSERT INTO wms_assembly_quality_seals(plan_id,custody_id,passed) VALUES($1,$2,false) RETURNING passed',[planId,site]);
   return {planId,replayed:false,passed:seal.rows[0].passed,reviewDoesNotReleaseStock:true};
 });
}
async function releaseAssemblyOutput(pool,actor_,raw){
 const actor=actorContext(actor_);
 if(!exact(raw,['custodyId','planId','positionEvent','destinationBinId']))fail('request');
 const site=id(raw.custodyId),planId=id(raw.planId),position=id(raw.positionEvent),dest=id(raw.destinationBinId);
 const fp=fingerprint({site,planId,position,dest,actor:actor.id});
 return tx(pool,async db=>{
   await auth(db,actor,site,'release');
   const prior=await db.query('SELECT actor_id,fingerprint,operation_id FROM wms_assembly_quality_releases WHERE plan_id=$1 AND custody_id=$2',[planId,site]);
   if(prior.rowCount){const p=prior.rows[0];if(p.actor_id!==actor.id||!p.fingerprint.equals(fp))fail('release_conflict',409);return {planId,operationId:p.operation_id,replayed:true,status:'quality_release_recorded',catalogPublished:false};}
   const output=await db.query(`SELECT o.lpn_id,p.bin_id FROM wms_assembly_outputs o JOIN wms_lpn_positions p
     ON p.custody_id=o.custody_id AND p.lpn_id=o.lpn_id
     WHERE o.plan_id=$1 AND o.custody_id=$2 AND p.position_event=$3`,[planId,site,position]);
   if(output.rowCount!==1)fail('assembly_changed',409);
   const opId=randomUUID(),lpnId=output.rows[0].lpn_id;
   await db.query('INSERT INTO wms_assembly_quality_releases(plan_id,custody_id,actor_id,lpn_id,operation_id,position_event,destination_bin,fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[planId,site,actor.id,lpnId,opId,position,dest,fp]);
   await db.query("INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind) VALUES($1,$2,$3,$4,$5,'assembly_qa_release')",[opId,site,actor.id,randomUUID(),fp]);
   await db.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind,source_bin,destination_bin,reason) VALUES($1,$2,$3,'assembly_qa_release',$4,$5,'assembly_qa_passed')",[opId,site,lpnId,output.rows[0].bin_id,dest]);
   return {planId,operationId:opId,replayed:false,status:'quality_release_recorded',catalogPublished:false};
 });
}
module.exports={reviewAssemblyOutput,releaseAssemblyOutput};

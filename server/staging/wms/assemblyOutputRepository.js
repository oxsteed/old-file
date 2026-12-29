'use strict';
// Source-only manufacturing output registration. Output starts as unusable
// quarantine stock, never publishes a catalog quantity and never bills.
const {createHash,randomUUID}=require('node:crypto');
const AppError=require('../../utils/appError');
const UUID=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const CODE=/^[A-Z0-9][A-Z0-9._/-]{0,39}$/;
const MAX=9223372036854775807n;
const fail=(c,s=400)=>{throw new AppError('Assembly output refused',s,'wms_'+c);};
function exact(v,keys){return v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));}
function uuid(v){if(typeof v!=='string'||!UUID.test(v))fail('request');return v.toLowerCase();}
function qty(v){if(typeof v!=='string'||!/^[1-9]\d{0,18}$/.test(v)||BigInt(v)>MAX)fail('quantity');return v;}
function code(v,optional=false){if(optional&&v===null)return null;if(typeof v!=='string'||!CODE.test(v))fail('tracking');return v;}
function date(v){if(v===null)return null;if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail('tracking');return v;}
async function recordAssemblyOutput(pool,actor,raw){
 if(!exact(raw,['planId','custodyId','quarantineBinId','lines'])||typeof actor?.country!=='string'||!/^[A-Z]{2}$/.test(actor.country)
   ||!Array.isArray(raw.lines)||raw.lines.length<1||raw.lines.length>100)fail('request');
 const planId=uuid(raw.planId),site=uuid(raw.custodyId),bin=uuid(raw.quarantineBinId),actorId=uuid(actor.userId);
 const lines=raw.lines.map(l=>{if(!exact(l,['units','lot','serial','expiry']))fail('request');return {units:qty(l.units),lot:code(l.lot),serial:code(l.serial,true),expiry:date(l.expiry)};});
 lines.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b),'en'));
 if(new Set(lines.map(l=>JSON.stringify([l.lot,l.serial,l.expiry]))).size!==lines.length||new Set(lines.map(l=>l.lot)).size!==1)fail('tracking');
 const total=lines.reduce((n,l)=>n+BigInt(l.units),0n);if(total>MAX)fail('quantity');
 const fp=createHash('sha256').update(JSON.stringify({planId,site,bin,actorId,lines})).digest();
 const db=await pool.connect();
 try{
   await db.query('BEGIN');
   const auth=await db.query("SELECT wms_lock_assembly_bom($1,$2,$3,'operator','output') AS allowed",[site,actorId,actor.country]);
   if(auth.rows[0]?.allowed!==true)fail('assembly_scope',404);
   const {rows}=await db.query(`SELECT p.output_units,p.country,d.output_sku_id,c.tenant_id,c.client_id,c.warehouse_id,
      i.base_uom,i.track_lot,i.track_serial,i.track_expiry
      FROM wms_assembly_plans p JOIN wms_assembly_bom_drafts d ON d.id=p.bom_draft_id
      JOIN wms_custodies c ON c.id=p.custody_id JOIN wms_custody_items i ON i.id=d.output_sku_id AND i.custody_id=p.custody_id
      WHERE p.id=$1 AND p.custody_id=$2`,[planId,site]);
   if(rows.length!==1||rows[0].country!==actor.country)fail('assembly_scope',404);
   const plan=rows[0];
   const prior=await db.query(`SELECT o.actor_id,o.fingerprint,o.lpn_id,l.code FROM wms_assembly_outputs o
      JOIN wms_lpns l ON l.id=o.lpn_id WHERE o.plan_id=$1 AND o.custody_id=$2`,[planId,site]);
   if(prior.rowCount){
     const p=prior.rows[0];if(p.actor_id!==actorId||!p.fingerprint.equals(fp))fail('output_conflict',409);
     await db.query('COMMIT');return {planId,lpnId:p.lpn_id,lpn:p.code,replayed:true,status:'output_recorded',initialBucket:'quarantine',catalogPublished:false};
   }
   if(total!==BigInt(plan.output_units)||!plan.track_lot||lines.some(l=>
       (l.serial!==null)!==plan.track_serial||(l.expiry!==null)!==plan.track_expiry||(plan.track_serial&&l.units!=='1')))fail('output_tracking',409);
   const p=await db.query('SELECT version FROM wms_policies WHERE custody_id=$1 ORDER BY version DESC LIMIT 1',[site]);
   if(p.rowCount!==1)fail('assembly_changed',409);
   const lpnId=randomUUID(),opId=randomUUID(),label='MFG-'+lpnId.toUpperCase();
   await db.query('INSERT INTO wms_assembly_outputs(plan_id,custody_id,actor_id,lpn_id,operation_id,fingerprint) VALUES($1,$2,$3,$4,$5,$6)',[planId,site,actorId,lpnId,opId,fp]);
   await db.query("INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind,receipt_ref) VALUES($1,$2,$3,$4,$5,'assembly_output',$6)",[opId,site,actorId,randomUUID(),fp,label]);
   await db.query("INSERT INTO wms_lpns(id,custody_id,policy_version,receipt_id,receipt_kind,code,container,assembly_plan_id) VALUES($1,$2,$3,$4,'assembly_output',$5,'carton',$6)",[lpnId,site,p.rows[0].version,opId,label,planId]);
   for(const l of lines){
     await db.query(`INSERT INTO wms_receipt_lines(custody_id,tenant_id,client_id,warehouse_id,lpn_id,operation_id,kind,sku_id,uom,entered_quantity,book_delta,lot,serial,expires_on,assembly_plan_id)
       VALUES($1,$2,$3,$4,$5,$6,'assembly_output',$7,$8,$9::text,($9::text)::bigint,$10,$11,$12,$13)`,
       [site,plan.tenant_id,plan.client_id,plan.warehouse_id,lpnId,opId,plan.output_sku_id,plan.base_uom,l.units,l.lot,l.serial,l.expiry,planId]);
   }
   await db.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind,destination_bin,reason) VALUES($1,$2,$3,'assembly_output',$4,'assembly_quarantine')",[opId,site,lpnId,bin]);
   await db.query('COMMIT');return {planId,lpnId,lpn:label,replayed:false,status:'output_recorded',initialBucket:'quarantine',catalogPublished:false};
 }catch(e){await db.query('ROLLBACK').catch(()=>{});if(e.constraint==='wms_client_denied')fail('assembly_scope',404);if(['23514','23503','23505','P0002'].includes(e.code))fail('assembly_changed',409);throw e;}
 finally{db.release();}
}
module.exports={recordAssemblyOutput};

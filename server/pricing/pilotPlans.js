'use strict';
const {withTransaction}=require('../utils/transaction');
const {AppError}=require('../middleware/errorHandler');
// No canonical writer import or activation action. HTG values are centimes;
// markup is in basis points. Actual-cost policies are explicitly zero markup,
// not a claim that material, labor, printing or supplier expense is free.
const TERMS=Object.freeze({
 dock_standalone:{unit:'HTG_minor_per_visit',suggestedMin:10000,suggestedMax:10000,max:100000000},
 pick_pack_order:{unit:'HTG_minor_per_order',suggestedMin:3000,suggestedMax:7500,max:100000000},
 powered_workstation_hour:{unit:'HTG_minor_per_hour',suggestedMin:20000,suggestedMax:40000,max:100000000},
 procurement_fee_bps:{unit:'basis_points',suggestedMin:0,suggestedMax:200,max:200},
 packaging_markup_bps:{unit:'basis_points',suggestedMin:0,suggestedMax:0,max:0},
 labor_markup_bps:{unit:'basis_points',suggestedMin:0,suggestedMax:0,max:0},
 credit_print_markup_bps:{unit:'basis_points',suggestedMin:0,suggestedMax:0,max:0}
});
function check(ok,code='invalid',status=400){if(!ok)throw new AppError('Pilot planning worksheet unavailable',status,'pilot_plan_'+code);}
function uuid(v){check(typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v));return v.toLowerCase();}
function shape(v,keys){check(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(','));}
function validate(serviceKey,minValue,maxValue){check(Object.hasOwn(TERMS,serviceKey)&&Number.isSafeInteger(minValue)&&Number.isSafeInteger(maxValue)&&minValue>=0&&maxValue>=minValue&&maxValue<=TERMS[serviceKey].max);}
async function admin(db,actor){
 const {rows}=await db.query("SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false) AND NOT coalesce(is_suspended,false) AND NOT coalesce(is_restricted,false) FOR SHARE",[actor]);check(rows.length===1,'forbidden',403);
}
const lock=db=>db.query("SELECT pg_advisory_xact_lock(hashtext('haiti-pilot-pricing-plan'))");
function present(r,latest){
 return {id:r.id,serviceKey:r.service_key,revision:r.revision,minValue:r.min_value,maxValue:r.max_value,unit:TERMS[r.service_key].unit,
  createdBy:r.created_by,createdAt:r.created_at,approvedBy:r.approved_by,approvedAt:r.approved_at,isLatest:r.revision===latest,
  stage:r.approved_by?'reviewed_planning_only':'draft',activationAllowed:false};
}
async function list(pool,actor){
 actor=uuid(actor);
 return withTransaction(pool,async db=>{
  await admin(db,actor);await lock(db);
  const {rows}=await db.query(`WITH ranked AS (SELECT *,max(revision) OVER(PARTITION BY service_key) AS latest,
   row_number() OVER(PARTITION BY service_key ORDER BY revision DESC) AS position FROM haiti_pilot_pricing_plans)
   SELECT * FROM ranked WHERE position<=20 ORDER BY service_key,revision DESC`);
  return {country:'HT',mode:'planning_only',activationAllowed:false,terms:TERMS,records:rows.map(r=>present(r,r.latest))};
 },'pilot_plan_list');
}
async function draft(pool,actor,body){
 actor=uuid(actor);shape(body,['requestId','serviceKey','minValue','maxValue']);const requestId=uuid(body.requestId),{serviceKey,minValue,maxValue}=body;validate(serviceKey,minValue,maxValue);
 return withTransaction(pool,async db=>{
  await admin(db,actor);await lock(db);
  const {rows:[old]}=await db.query('SELECT * FROM haiti_pilot_pricing_plans WHERE request_id=$1',[requestId]);
  const {rows:[{latest}]}=await db.query('SELECT coalesce(max(revision),0) AS latest FROM haiti_pilot_pricing_plans WHERE service_key=$1',[serviceKey]);
  if(old){check(old.created_by===actor&&old.service_key===serviceKey&&old.min_value===minValue&&old.max_value===maxValue,'conflict',409);return {...present(old,latest),replay:true};}
  const {rows:[r]}=await db.query('INSERT INTO haiti_pilot_pricing_plans(service_key,revision,min_value,max_value,request_id,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[serviceKey,latest+1,minValue,maxValue,requestId,actor]);
  return {...present(r,r.revision),replay:false};
 },'pilot_plan_draft');
}
async function approve(pool,actor,body,id){
 actor=uuid(actor);id=uuid(id);shape(body,['requestId']);const requestId=uuid(body.requestId);
 return withTransaction(pool,async db=>{
  await admin(db,actor);await lock(db);
  const {rows:[r]}=await db.query('SELECT * FROM haiti_pilot_pricing_plans WHERE id=$1 FOR UPDATE',[id]);
  check(r,'not_found',404);check(r.created_by!==actor,'independent',403);
  const {rows:[{latest}]}=await db.query('SELECT max(revision) AS latest FROM haiti_pilot_pricing_plans WHERE service_key=$1',[r.service_key]);
  if(r.approved_by){check(r.approved_by===actor&&r.approval_request_id===requestId,'conflict',409);return {...present(r,latest),replay:true};}
  check(r.revision===latest,'stale',409);
  const {rows:[collision]}=await db.query('SELECT id FROM haiti_pilot_pricing_plans WHERE approval_request_id=$1',[requestId]);check(!collision,'conflict',409);
  validate(r.service_key,r.min_value,r.max_value);
  const {rows:[reviewed]}=await db.query('UPDATE haiti_pilot_pricing_plans SET approved_by=$2,approved_at=clock_timestamp(),approval_request_id=$3 WHERE id=$1 RETURNING *',[id,actor,requestId]);
  return {...present(reviewed,latest),replay:false};
 },'pilot_plan_review');
}
module.exports={list,draft,approve};

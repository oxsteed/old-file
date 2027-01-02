'use strict';
// Shared operational extension to the pricing workspace. The unchanged
// existing domain defaults remain in force until a reviewed effective
// policy AND explicit deployment release gate both permit the new policy.
const {withTransaction}=require('../utils/transaction');
const {AppError}=require('../middleware/errorHandler');
const factories={
 local_delivery:()=>require('./operationalPolicySpecs/local_delivery'),
 local_delivery_haiti:()=>require('./operationalPolicySpecs/local_delivery_haiti'),
 retail_shipping:()=>require('./operationalPolicySpecs/retail_shipping'),
 retail_return_allocation:()=>require('./operationalPolicySpecs/retail_return_allocation'),
 retail_settlement:()=>require('./operationalPolicySpecs/retail_settlement'),
 job_cancellation:()=>require('./operationalPolicySpecs/job_cancellation'),
 qr_export:()=>require('./operationalPolicySpecs/qr_export'),
 restaurant_reserve:()=>require('./operationalPolicySpecs/restaurant_reserve'),
};
const cache=Object.create(null);
const isEnabled=()=>process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED==='true';
const fail=(code,status=400)=>{throw new AppError('Operational pricing policy unavailable',status,'operational_pricing_'+code);};
const check=(ok,code,status)=>{if(!ok)fail(code,status);};
const uuid=v=>{check(typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v),'invalid');return v.toLowerCase();};
const shape=(v,keys)=>check(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(','),'invalid');
function getSpec(key){
 check(Object.hasOwn(factories,key),'unknown',400);
 return cache[key]??=(factories[key]());
}
function validateTerms(key,values){
 const spec=getSpec(key),fields=spec.fields||[];shape(values,fields.map(f=>f.key));
 for(const f of fields)check(Number.isSafeInteger(values[f.key])&&values[f.key]>=(f.min??0)&&values[f.key]<=f.max,'invalid');
 if(spec.validate)check(spec.validate(values)!==false,'invalid');
 return {...values};
}
function legacy(key){return {key,version:0,source:'legacy',values:validateTerms(key,getSpec(key).defaults)};}
async function loadOperationalPolicy(db,key){
 const spec=getSpec(key);
 if(!isEnabled()||spec.planningOnly)return legacy(key);
 let rows;
 try{({rows}=await db.query("SELECT revision,terms FROM pricing_operational_policies WHERE policy_key=$1 AND status IN ('active','superseded') AND effective_from<=clock_timestamp() AND (effective_to IS NULL OR effective_to>clock_timestamp()) ORDER BY revision DESC LIMIT 2",[key]));}
 catch{fail('unavailable',503);}
 check(rows.length<=1,'unavailable',503);
 if(!rows.length)return legacy(key);
 try{return {key,version:rows[0].revision,source:'reviewed',values:validateTerms(key,rows[0].terms)};}
 catch{fail('unavailable',503);}
}
async function admin(db,actor){
 actor=uuid(actor);
 const {rows}=await db.query("SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false) AND NOT coalesce(is_restricted,false) AND NOT coalesce(is_suspended,false) FOR SHARE",[actor]);
 check(rows.length===1,'forbidden',403);return actor;
}
const lock=(db,key)=>db.query("SELECT pg_advisory_xact_lock(hashtext($1))",['operational-pricing:'+key]);
function row(r){return {id:r.id,policyKey:r.policy_key,version:r.revision,values:r.terms,status:r.status,createdBy:r.created_by,createdAt:r.created_at,approvedBy:r.approved_by,approvedAt:r.approved_at,requestedEffectiveFrom:r.requested_effective_from,effectiveFrom:r.effective_from,effectiveTo:r.effective_to};}
function dates(value){
 if(value===null)return null;
 check(typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)&&Number.isFinite(Date.parse(value)),'invalid');
 return new Date(value).toISOString();
}
function compatible(a,b){return Object.keys(a).length===Object.keys(b).length&&Object.entries(a).every(([k,v])=>b[k]===v);}
async function list(pool,actor){
 return withTransaction(pool,async db=>{
  await admin(db,actor);
  const policies=[];
  for(const key of Object.keys(factories)){
   const spec=getSpec(key),current=await loadOperationalPolicy(db,key);
   policies.push({key,label:spec.label||key,planningOnly:!!spec.planningOnly,currency:spec.currency||'USD',fields:spec.fields,legacy:spec.defaults,current,
    previewFields:spec.previewFields||null,hasPreview:typeof spec.preview==='function'});
  }
  const {rows}=await db.query(`WITH ranked AS (SELECT *,row_number() OVER(PARTITION BY policy_key ORDER BY revision DESC) rn FROM pricing_operational_policies)
   SELECT * FROM ranked WHERE rn<=30 ORDER BY policy_key,revision DESC`);
  return {gateEnabled:isEnabled(),policies,records:rows.map(row)};
 },'operational_pricing_list');
}
async function draft(pool,actor,body){
 shape(body,['requestId','policyKey','values','effectiveFrom']);
 const id=uuid(body.requestId),key=body.policyKey,terms=validateTerms(key,body.values),when=dates(body.effectiveFrom);
 if(getSpec(key).planningOnly)check(when===null,'planning_only',409);
 return withTransaction(pool,async db=>{
  actor=await admin(db,actor);await lock(db,key);
  const {rows:[old]}=await db.query('SELECT * FROM pricing_operational_policies WHERE request_id=$1',[id]);
  if(old){check(old.policy_key===key&&old.created_by===actor&&compatible(terms,old.terms)&&(old.requested_effective_from?new Date(old.requested_effective_from).toISOString():null)===when,'conflict',409);return {...row(old),replay:true};}
  const {rows:[clock]}=await db.query('SELECT clock_timestamp() AS now');
  check(!when||Date.parse(when)>=new Date(clock.now).getTime()-60000,'effective_past',409);
  const {rows:[v]}=await db.query('SELECT coalesce(max(revision),0) AS latest FROM pricing_operational_policies WHERE policy_key=$1',[key]);
  const {rows:[saved]}=await db.query('INSERT INTO pricing_operational_policies(policy_key,revision,terms,request_id,created_by,requested_effective_from) VALUES($1,$2,$3::jsonb,$4,$5,$6) RETURNING *',[key,v.latest+1,JSON.stringify(terms),id,actor,when]);
  return {...row(saved),replay:false};
 },'operational_pricing_draft');
}
async function approve(pool,actor,body,id){
 shape(body,['requestId','confirmed']);check(body.confirmed===true,'confirmation');const requestId=uuid(body.requestId);id=uuid(id);
 return withTransaction(pool,async db=>{
  actor=await admin(db,actor);
  const {rows:[found]}=await db.query('SELECT policy_key FROM pricing_operational_policies WHERE id=$1',[id]);check(found,'not_found',404);
  const key=found.policy_key,spec=getSpec(key);await lock(db,key);
  const {rows:[d]}=await db.query('SELECT * FROM pricing_operational_policies WHERE id=$1 FOR UPDATE',[id]);check(d,'not_found',404);
  check(d.created_by!==actor,'independent',403);
  if(d.status!=='draft'){check(d.approved_by===actor&&d.approval_request_id===requestId,'conflict',409);return {...row(d),replay:true};}
  validateTerms(key,d.terms);
  if(typeof spec.canApprove==='function')check(spec.canApprove(d.terms),'invalid',409);
  const {rows:[v]}=await db.query('SELECT max(revision) AS latest FROM pricing_operational_policies WHERE policy_key=$1',[key]);check(d.revision===v.latest,'stale',409);
  const {rows:[clock]}=await db.query('SELECT clock_timestamp()::text AS approval_at');
  let state='reviewed',effective=null;
  if(!spec.planningOnly){
   const {rows:[cut]}=await db.query('SELECT GREATEST(COALESCE(requested_effective_from,$2::timestamptz),$2::timestamptz)::text AS effective_at FROM pricing_operational_policies WHERE id=$1',[id,clock.approval_at]);effective=cut.effective_at;
   const {rows:future}=await db.query("SELECT id FROM pricing_operational_policies WHERE policy_key=$1 AND status IN ('active','superseded') AND effective_from>$2::timestamptz",[key,clock.approval_at]);
   check(future.length===0,'schedule_conflict',409);
   await db.query("UPDATE pricing_operational_policies SET status='superseded',effective_to=$2::timestamptz WHERE policy_key=$1 AND status IN ('active','superseded') AND effective_from<$2::timestamptz AND (effective_to IS NULL OR effective_to>$2::timestamptz)",[key,effective]);
   state='active';
  }
  const {rows:[saved]}=await db.query('UPDATE pricing_operational_policies SET status=$2,approved_by=$3,approved_at=$4::timestamptz,approval_request_id=$5,effective_from=$6::timestamptz WHERE id=$1 RETURNING *',[id,state,actor,clock.approval_at,requestId,effective]);
  return {...row(saved),replay:false,gateEnabled:isEnabled()};
 },'operational_pricing_approve');
}
async function preview(pool,actor,body){
 shape(body,['policyKey','values','input']);const key=body.policyKey,spec=getSpec(key),values=validateTerms(key,body.values);
 check(typeof spec.preview==='function','preview_unavailable',409);
 return withTransaction(pool,async db=>{
  await admin(db,actor);
  return {policyKey:key,mode:'nonbinding_preview',planningOnly:!!spec.planningOnly,result:await spec.preview(values,body.input)};
 },'operational_pricing_preview');
}
module.exports={getSpec,loadOperationalPolicy,validateTerms,isEnabled,list,draft,approve,preview};

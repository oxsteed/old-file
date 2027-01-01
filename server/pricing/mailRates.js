'use strict';
const crypto=require('node:crypto');
const {withTransaction}=require('../utils/transaction');
const {AppError}=require('../middleware/errorHandler');
const releaseFence=require('../services/stationParcelReleaseFence');
const {SHARED}=require('./mailRateFields');
const PILOT={letter_minor_htg:[0,100000000],local_base_minor_htg:[0,100000000],additional_kg_minor_htg:[0,100000000],intercity_from_minor_htg:[0,100000000],home_min_minor_htg:[0,100000000],home_max_minor_htg:[0,100000000],express_min_bps:[0,10000],express_max_bps:[0,10000],holding_free_days:[7,90],holding_daily_minor_htg:[0,100000000],holding_cap_minor_htg:[0,100000000,true],forward_markup_min_bps:[0,10000,true],forward_markup_max_bps:[0,10000,true],forward_flat_minor_usd:[0,10000000,true]};
const PILOT_DEFAULTS={letter_minor_htg:5000,local_base_minor_htg:15000,additional_kg_minor_htg:7500,intercity_from_minor_htg:25000,home_min_minor_htg:15000,home_max_minor_htg:25000,express_min_bps:2500,express_max_bps:5000,holding_free_days:7,holding_daily_minor_htg:2000,holding_cap_minor_htg:null,forward_markup_min_bps:1000,forward_markup_max_bps:1500,forward_flat_minor_usd:null};
const MODE={shared_usd:{table:'mail_shared_rate_drafts',bounds:SHARED},haiti_pilot:{table:'mail_haiti_pilot_drafts',bounds:PILOT}};
const fail=(code,status=409)=>{throw new AppError('Mail pricing review unavailable',status,'mail_pricing_'+code);};
const check=(ok,code,status)=>{if(!ok)fail(code,status);};
const uuid=v=>{check(typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v),'invalid',400);return v.toLowerCase();};
const shape=(v,keys)=>check(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(','),'invalid',400);
function validate(kind,values){
 check(Object.hasOwn(MODE,kind),'invalid',400);const mode=MODE[kind];const keys=Object.keys(mode.bounds);shape(values,keys);
 for(const [key,[min,max,nullable]] of Object.entries(mode.bounds)){const v=values[key];check(nullable&&v===null||Number.isSafeInteger(v)&&v>=min&&v<=max,'invalid',400);}
 if(kind==='shared_usd')check(values.storage_hold_days>=values.storage_free_days,'invalid',400);
 else check(values.home_max_minor_htg>=values.home_min_minor_htg&&values.express_max_bps>=values.express_min_bps&&((values.forward_markup_min_bps!==null&&values.forward_markup_max_bps!==null&&values.forward_markup_max_bps>=values.forward_markup_min_bps&&values.forward_flat_minor_usd===null)||(values.forward_markup_min_bps===null&&values.forward_markup_max_bps===null&&values.forward_flat_minor_usd!==null))&&(values.holding_cap_minor_htg===null||values.holding_cap_minor_htg>=values.holding_daily_minor_htg),'invalid',400);
 return values;
}
async function admin(db,actor){const {rows}=await db.query("SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false) FOR SHARE",[uuid(actor)]);check(rows.length===1,'forbidden',403);}
async function canonical(db){
 const keys=Object.keys(SHARED);const {rows}=await db.query('SELECT key,value,updated_at::text AS touched FROM logistics_parcel_config WHERE key=ANY($1::text[]) ORDER BY key',[keys]);
 check(rows.length===keys.length&&rows.every(r=>{const [min,max]=SHARED[r.key];const historicalMin=r.key==='storage_free_days'?0:r.key==='storage_hold_days'?1:min;return Number.isSafeInteger(r.value)&&r.value>=historicalMin&&r.value<=max&&typeof r.touched==='string';}),'unavailable',503);
 const values=Object.fromEntries(rows.map(r=>[r.key,r.value]));check(values.storage_hold_days>=values.storage_free_days,'unavailable',503);const digest=crypto.createHash('sha256').update(JSON.stringify(rows.map(r=>[r.key,r.value,r.touched]))).digest();
 return {values,digest};
}
const same=(a,b)=>a&&b&&Buffer.from(a).equals(Buffer.from(b));
// Existing non-Mail parcels use live free/hold windows, and legacy rows
// without safe daily snapshots use the live fee. Do not retroactively
// change any such outstanding obligation. The config table lock is
// already held and serializes canonical new parcel bookings/reviews.
async function protectOutstandingStorage(db,current,next){
 const clauses=[];
 const valid=k=>`(CASE WHEN jsonb_typeof(price_breakdown->'${k}')='number' THEN
  (price_breakdown->>'${k}')::numeric BETWEEN 0 AND 9007199254740991
  AND trunc((price_breakdown->>'${k}')::numeric)=(price_breakdown->>'${k}')::numeric ELSE false END)`;
 if(current.storage_free_days!==next.storage_free_days)clauses.push(`(mail_box_id IS NULL OR NOT ${valid('storageFreeDays')})`);
 if(current.storage_hold_days!==next.storage_hold_days)clauses.push(`(mail_box_id IS NULL OR NOT ${valid('storageHoldDays')})`);
 if(current.storage_fee_per_day_minor_usd!==next.storage_fee_per_day_minor_usd)clauses.push(`NOT ${valid('storageFeePerDayMinor')}`);
 if(!clauses.length)return;
 const {rows}=await db.query("SELECT 1 FROM logistics_shipments WHERE status NOT IN ('delivered','returned','cancelled','lost') AND ("+clauses.join(' OR ')+") LIMIT 1");
 check(!rows.length,'outstanding_storage');
}

const terms=(row,bounds)=>Object.fromEntries(Object.keys(bounds).map(k=>[k,row[k]]));
function present(r,kind,current,latest){const values=terms(r,MODE[kind].bounds);return {id:r.id,kind,values,createdBy:r.created_by,createdAt:r.created_at,approvedBy:r.approved_by,approvedAt:r.approved_at,version:r.version,stage:r.approved_by?(kind==='haiti_pilot'?'proposal_reviewed':r.version===latest&&Object.keys(values).every(k=>values[k]===current[k])?'matches_current':'superseded'):'draft'};}
async function list(pool,actor){
 actor=uuid(actor);return withTransaction(pool,async db=>{
  await admin(db,actor);await db.query('LOCK TABLE logistics_parcel_config IN SHARE MODE');const current=await canonical(db);const records=[];
  const {rows:[latest]}=await db.query('SELECT max(version)::int AS version FROM mail_shared_rate_drafts');
  for(const [kind,mode] of Object.entries(MODE)){const {rows}=await db.query('SELECT * FROM '+mode.table+' ORDER BY created_at DESC,id LIMIT 100');records.push(...rows.map(r=>present(r,kind,current.values,latest.version)));}
  const {rows:delivery}=await db.query("SELECT id,station_id,mode,fee_usd_minor,starts_at,ends_at,status FROM oxsteed_mail_delivery_routes ORDER BY starts_at DESC,id LIMIT 100");
  const {rows:forwarding}=await db.query("SELECT id,carrier_id,origin_country,base_minor,per_kg_minor,insurance_bps,status FROM oxsteed_mail_forward_routes ORDER BY created_at DESC,id LIMIT 100");
  return {current:current.values,baseline:current.digest.toString('hex'),latestApprovedVersion:latest.version,pilotDefaults:PILOT_DEFAULTS,records,delivery,forwarding};
 },'mail_pricing_list');
}
async function draft(pool,actor,body){
 actor=uuid(actor);shape(body,['requestId','kind','values','baseline']);const id=uuid(body.requestId),kind=body.kind;
 const values=validate(kind,body.values),mode=MODE[kind],keys=Object.keys(mode.bounds);
 check(kind==='haiti_pilot'?body.baseline===null:typeof body.baseline==='string'&&/^[a-f0-9]{64}$/.test(body.baseline),'invalid',400);
 return withTransaction(pool,async db=>{
  await admin(db,actor);await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',['mail-pricing-review']);
  const {rows:[old]}=await db.query('SELECT * FROM '+mode.table+' WHERE request_id=$1',[id]);
  if(old){check(old.created_by===actor&&keys.every(k=>old[k]===values[k])&&(kind==='haiti_pilot'||same(old.baseline_digest,Buffer.from(body.baseline,'hex'))),'conflict');return {id:old.id,replay:true};}
  const other=kind==='shared_usd'?MODE.haiti_pilot:MODE.shared_usd;const {rows:[cross]}=await db.query('SELECT id FROM '+other.table+' WHERE request_id=$1',[id]);check(!cross,'conflict');
  const params=[id,actor,...keys.map(k=>values[k])],cols=['request_id','created_by',...keys];
  if(kind==='shared_usd'){await db.query('LOCK TABLE logistics_parcel_config IN SHARE MODE');const live=await canonical(db);check(same(live.digest,Buffer.from(body.baseline,'hex')),'changed');check(keys.some(k=>live.values[k]!==values[k]),'no_changes');params.push(live.digest);cols.push('baseline_digest');}
  const {rows:[saved]}=await db.query('INSERT INTO '+mode.table+'('+cols.join(',')+') VALUES('+params.map((_,i)=>'$'+(i+1)).join(',')+') RETURNING id',params);
  return {id:saved.id,replay:false};
 },'mail_pricing_draft');
}
async function approveInternal(pool,actor,body,draftId){
 actor=uuid(actor);shape(body,['requestId']);const requestId=uuid(body.requestId),id=uuid(draftId);
 return withTransaction(pool,async db=>{
  await admin(db,actor);await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',['mail-pricing-review']);
  let mode,kind,row;
  for(const [k,v] of Object.entries(MODE)){const {rows:[r]}=await db.query('SELECT * FROM '+v.table+' WHERE id=$1 FOR UPDATE',[id]);if(r){row=r;mode=v;kind=k;break;}}
  check(row,'not_found',404);check(row.created_by!==actor,'independent',403);
  if(row.approved_by){check(row.approved_by===actor&&row.approval_request_id===requestId,'conflict');return {id,kind,version:row.version,replay:true};}
  const {rows:[collision]}=await db.query('SELECT id FROM '+mode.table+' WHERE approval_request_id=$1',[requestId]);check(!collision,'conflict');
  const other=kind==='shared_usd'?MODE.haiti_pilot:MODE.shared_usd;const {rows:[cross]}=await db.query('SELECT id FROM '+other.table+' WHERE approval_request_id=$1',[requestId]);check(!cross,'conflict');
  const values=validate(kind,terms(row,mode.bounds));
  if(kind==='shared_usd'){
   await db.query('LOCK TABLE logistics_parcel_config IN SHARE ROW EXCLUSIVE MODE');
   const current=await canonical(db);check(same(current.digest,row.baseline_digest),'changed');await protectOutstandingStorage(db,current.values,values);
   for(const key of Object.keys(SHARED)){const result=await db.query('UPDATE logistics_parcel_config SET value=$2::jsonb,updated_by=$3,updated_at=clock_timestamp() WHERE key=$1 RETURNING key',[key,JSON.stringify(values[key]),actor]);check(result.rows.length===1,'unavailable',503);}
  }
  const {rows:[saved]}=await db.query('UPDATE '+mode.table+' SET approved_by=$2,approved_at=clock_timestamp(),approval_request_id=$3,version=(SELECT coalesce(max(version),0)+1 FROM '+mode.table+') WHERE id=$1 RETURNING version',[id,actor,requestId]);
  return {id,kind,version:saved.version,replay:false};
 },'mail_pricing_approve');
}
const approve=releaseFence.wrap('parcelConfigWrite',approveInternal);
module.exports={list,draft,approve,validate,SHARED,PILOT,PILOT_DEFAULTS};

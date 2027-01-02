'use strict';
const {withTransaction}=require('../utils/transaction');
const AppError=require('../utils/appError');
const {createSupportCase}=require('./supportCaseService');
const keys=['acceptance_minutes','shipment_minutes','return_review_minutes','refund_evidence_minutes'];
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const bad=(code='invalid',status=400)=>new AppError('Marketplace SLA policy unavailable',status,'marketplace_sla_'+code);
function validatePolicy(body){
 if(!body||Object.keys(body).sort().join(',')!==['enabled','requestId',...keys].sort().join(',')||typeof body.enabled!=='boolean'||typeof body.requestId!=='string'||!uuid.test(body.requestId))throw bad();
 const values=keys.map(k=>body[k]);
 if(values.some(v=>v!==null&&(!Number.isSafeInteger(v)||v<15||v>43200))||body.enabled!==values.some(v=>v!==null))throw bad();
 return values;
}
async function admin(client,actor){
 if(!uuid.test(String(actor)))throw bad('forbidden',403);
 const {rows}=await client.query("SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false) AND NOT coalesce(is_restricted,false) AND NOT coalesce(is_suspended,false) FOR SHARE",[actor]);
 if(rows.length!==1)throw bad('forbidden',403);
 return actor;
}
const lock=client=>client.query("SELECT pg_advisory_xact_lock(hashtext('marketplace-sla-policy'))");
function dto(r){return {id:r.id,revision:r.revision,enabled:r.enabled,...Object.fromEntries(keys.map(k=>[k,r[k]])),createdBy:r.created_by,createdAt:r.created_at,approvedBy:r.approved_by,approvedAt:r.approved_at};}
async function list(pool,actor){
 return withTransaction(pool,async client=>{
  await admin(client,actor);
  const {rows}=await client.query('SELECT * FROM marketplace_sla_policies ORDER BY revision DESC LIMIT 30');
  const {rows:[active]}=await client.query('SELECT * FROM marketplace_sla_policies WHERE approved_at IS NOT NULL ORDER BY revision DESC LIMIT 1');
  const {rows:obligations}=await client.query(`SELECT o.id,o.stage,o.order_id,o.suborder_id,o.return_id,o.refund_id,o.started_at,o.due_at,
   o.resolved_at,o.resolution,o.support_case_id,c.case_number,c.status AS case_status,p.revision
   FROM marketplace_sla_obligations o JOIN marketplace_sla_policies p ON p.id=o.policy_id
   LEFT JOIN support_conversations c ON c.id=o.support_case_id AND c.linked_type='marketplace_sla_obligation' AND c.linked_id=o.id::text
   ORDER BY (o.resolved_at IS NULL) DESC,o.due_at DESC,o.id LIMIT 100`);
  return {active:active?dto(active):null,records:rows.map(dto),obligations};
 },'marketplace-sla-list');
}
async function draft(pool,actor,body){
 const values=validatePolicy(body);
 return withTransaction(pool,async client=>{
  await admin(client,actor);await lock(client);
  const {rows:[old]}=await client.query('SELECT * FROM marketplace_sla_policies WHERE request_id=$1',[body.requestId]);
  if(old){if(old.created_by!==actor||old.enabled!==body.enabled||keys.some((k,i)=>old[k]!==values[i]))throw bad('conflict',409);return dto(old);}
  const {rows:[next]}=await client.query('SELECT coalesce(max(revision),0)+1 AS revision FROM marketplace_sla_policies');
  const {rows:[row]}=await client.query(`INSERT INTO marketplace_sla_policies(revision,enabled,acceptance_minutes,shipment_minutes,return_review_minutes,refund_evidence_minutes,request_id,created_by)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[next.revision,body.enabled,...values,body.requestId,actor]);
  return dto(row);
 },'marketplace-sla-draft');
}
async function approve(pool,actor,id,body){
 if(!uuid.test(String(id))||!body||Object.keys(body).sort().join(',')!=='confirmed,requestId'||body.confirmed!==true||!uuid.test(String(body.requestId)))throw bad();
 return withTransaction(pool,async client=>{
  await admin(client,actor);await lock(client);
  const {rows:[row]}=await client.query('SELECT * FROM marketplace_sla_policies WHERE id=$1 FOR UPDATE',[id]);
  if(!row)throw bad('missing',404);
  if(row.created_by===actor)throw bad('independent',403);
  if(row.approved_by){if(row.approved_by!==actor||row.approval_request_id!==body.requestId)throw bad('conflict',409);return dto(row);}
  const {rows:[latest]}=await client.query('SELECT max(revision) AS revision FROM marketplace_sla_policies');
  if(latest.revision!==row.revision)throw bad('stale',409);
  const {rows:[saved]}=await client.query('UPDATE marketplace_sla_policies SET approved_by=$2,approved_at=clock_timestamp(),approval_request_id=$3 WHERE id=$1 RETURNING *',[id,actor,body.requestId]);
  // A disabled approval closes outstanding automation, not historical results.
  // A later enabled policy starts only new transitions.
  if(!saved.enabled)await client.query("UPDATE marketplace_sla_obligations SET resolved_at=clock_timestamp(),resolution='policy_disabled' WHERE resolved_at IS NULL");
  return dto(saved);
 },'marketplace-sla-approve');
}
const copy={
 acceptance:'Merchant acceptance target reached',
 shipment:'Merchant shipment preparation target reached',
 return_review:'Physical return resolution review target reached',
 refund_evidence:'Outside-payment refund evidence target reached',
};
// Every auto-opened case is platform-internal, contains no guest identity
// or fabricated customer message, and never enters the alert fanout path.
async function sweep(pool,{limit=50,asOf=null}={}){
 const capped=Math.min(100,Math.max(1,Number(limit)||50));
 return withTransaction(pool,async client=>{
  // Serialize with disabling approval; source transitions lock the obligation
  // row in their own transaction. No outbound notification step exists.
  await lock(client);
  const {rows:[policy]}=await client.query('SELECT enabled FROM marketplace_sla_policies WHERE approved_at IS NOT NULL ORDER BY revision DESC LIMIT 1');
  // Also catch an in-flight source transaction that saw a reviewed version
  // before a concurrent disabling approval committed. No earlier clocks
  // can resurrect if a later policy is approved.
  await client.query(`UPDATE marketplace_sla_obligations o SET resolved_at=clock_timestamp(),resolution='policy_disabled'
    FROM marketplace_sla_policies p WHERE p.id=o.policy_id AND o.resolved_at IS NULL
      AND EXISTS(SELECT 1 FROM marketplace_sla_policies d WHERE d.approved_at IS NOT NULL AND NOT d.enabled AND d.revision>p.revision)`);
  let opened=0,closed=0;
  if(policy?.enabled){
   const {rows}=await client.query(`SELECT * FROM marketplace_sla_obligations WHERE resolved_at IS NULL AND case_linked_at IS NULL AND due_at<=COALESCE($2::timestamptz,clock_timestamp())
    ORDER BY due_at,id LIMIT $1 FOR UPDATE SKIP LOCKED`,[capped,asOf]);
   for(const o of rows){
    const description=copy[o.stage];
    if(!description)throw bad();
    const c=await createSupportCase(client,{systemInitiated:true,subject:description,message:description+'. Review the linked retail work record; no payment, release or fulfillment is authorized by this case.',
      area:o.stage.startsWith('refund')||o.stage==='return_review'?'money_credit':'business',category:'marketplace_sla',priority:'normal',
      linkedType:'marketplace_sla_obligation',linkedId:o.id,clientRequestId:o.id,
      metadata:{marketplace_order_id:String(o.order_id),marketplace_sla_stage:o.stage,marketplace_sla_due_at:new Date(o.due_at).toISOString()}});
    const {rows:[verified]}=await client.query("SELECT id FROM support_conversations WHERE id=$1 AND linked_type='marketplace_sla_obligation' AND linked_id=$2 AND customer_id IS NULL AND business_id IS NULL",[c.id,o.id]);
    if(!verified)throw bad('case_link_conflict',409);
    await client.query('UPDATE marketplace_sla_obligations SET support_case_id=$2,case_linked_at=clock_timestamp() WHERE id=$1',[o.id,c.id]);opened++;
   }
  }
  const {rows:finished}=await client.query(`SELECT * FROM marketplace_sla_obligations WHERE resolved_at IS NOT NULL AND case_linked_at IS NOT NULL AND case_reconciled_at IS NULL
    ORDER BY resolved_at,id LIMIT $1 FOR UPDATE SKIP LOCKED`,[capped]);
  for(const o of finished){
   // Close only the automatically created untouched internal case.
   // A human-owned/answered case remains available for its independent
   // support work; the underlying retail automation is already stopped.
   const {rows}=await client.query(`UPDATE support_conversations c SET status='resolved',resolved_at=clock_timestamp(),updated_at=clock_timestamp(),sla_due_at=NULL
    WHERE c.id=$1 AND c.linked_type='marketplace_sla_obligation' AND c.linked_id=$2
      AND c.status='open' AND c.customer_id IS NULL AND c.business_id IS NULL AND c.agent_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM support_conversation_messages m WHERE m.conversation_id=c.id AND (m.sender_id IS NOT NULL OR m.message_type<>'system'))
      AND NOT EXISTS(SELECT 1 FROM conversation_assignments a WHERE a.conversation_id=c.id)
    RETURNING c.id`,[o.support_case_id,o.id]);
   if(rows.length)closed++;
   await client.query('UPDATE marketplace_sla_obligations SET case_reconciled_at=clock_timestamp() WHERE id=$1',[o.id]);
  }
  return {opened,closed};
 },'marketplace-sla-sweep');
}
module.exports={validatePolicy,list,draft,approve,sweep};

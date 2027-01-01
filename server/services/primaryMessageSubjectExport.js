'use strict';
const AppError=require('../utils/appError');
const primary=require('../security/primaryMessageContentEncryption');
const personal=require('../security/personalDirectStrictCohort');
// Independent read-only cohort. Cannot be switched by environment, options,
// caller input, or the broader primary search/receipt/gallery read decision.
const READ_PRIMARY_SUBJECT_EXPORT=false;
const PRIMARY_SUBJECT_EXPORT_APPROVED=false;
const READ_PERSONAL_STRICT_SUBJECT_EXPORT=false;
const PERSONAL_STRICT_SUBJECT_EXPORT_APPROVED=false;
if(READ_PERSONAL_STRICT_SUBJECT_EXPORT&&(!PERSONAL_STRICT_SUBJECT_EXPORT_APPROVED||!personal.enabled()))
 throw new Error('personal_strict_export_cutover_not_approved');
if(READ_PRIMARY_SUBJECT_EXPORT&&(!PRIMARY_SUBJECT_EXPORT_APPROVED||!primary.STAGE_PRIMARY_MESSAGES))
 throw new Error('primary_message_export_cutover_not_approved');
const SUBJECT=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CAP=10000, BYTE_CAP=16*1024*1024, SCOPED_PARENT_CAP=128;
function fail(code='primary_message_export_unavailable',status=503){
 return new AppError('Message export requires a verified delivery workflow',status,code);
}
// Personal exports are not business inbox exports. A named customer has
// canonical access to the business conversation; a business worker's
// organization-wide access is not consent to export its other customers.
// Staff/crew/site-contact authored messages with ambiguous personal
// recipient/ownership require a reviewed scope policy. Never silently label
// a partial or empty result a complete export.
function exportSql(strict,scoped=null){
 const cipherLength='(SELECT octet_length(e.content_encrypted) FROM public.message_content_envelopes e WHERE e.message_id=m.id)';
 const body=scoped==='plan'?'NULL::text AS content':scoped==='read'
  ?'CASE WHEN c._marked THEN NULL::text ELSE m.content END AS content'
  :strict?primary.bodyProjection('m'):'m.content';
 const length=scoped==='plan'?'0':scoped==='read'
  ?`CASE WHEN p._marked THEN ${cipherLength} ELSE octet_length(m.content) END`
  :strict?cipherLength:'octet_length(m.content)';
 const mark=scoped?', EXISTS(SELECT 1 FROM public.personal_direct_strict_cohorts pcm WHERE pcm.conversation_id=c.id) AS _marked':'';
 const selectedMarker=scoped?',c._marked,m.created_at::text AS _scoped_created_at':'';
 return `WITH candidates AS MATERIALIZED (
  SELECT m.id, m.created_at, c.id AS conversation_id, c.business_id${mark},
   CASE
    WHEN c.business_id IS NULL AND c.customer_id<>c.helper_id
      AND ($1::uuid=c.customer_id OR $1::uuid=c.helper_id)
      AND (m.sender_id=c.customer_id OR m.sender_id=c.helper_id)
     THEN CASE WHEN m.sender_id=c.customer_id THEN c.helper_id ELSE c.customer_id END
    WHEN c.business_id IS NOT NULL AND c.customer_id=$1::uuid AND m.sender_id<>$1::uuid THEN c.customer_id
    ELSE NULL END AS receiver_id,
   ((c.business_id IS NULL AND c.customer_id<>c.helper_id
     AND ($1::uuid=c.customer_id OR $1::uuid=c.helper_id)
     AND (m.sender_id=c.customer_id OR m.sender_id=c.helper_id))
    OR (c.business_id IS NOT NULL AND c.customer_id=$1::uuid)) AS eligible
   FROM public.messages m JOIN public.conversations c ON c.id=m.conversation_id
   WHERE m.deleted_at IS NULL AND
    (m.sender_id=$1::uuid OR c.customer_id=$1::uuid OR c.helper_id=$1::uuid)
 ), scope AS (
  SELECT EXISTS(SELECT 1 FROM candidates WHERE eligible IS DISTINCT FROM TRUE) AS review_required
 ), picked AS MATERIALIZED (
  SELECT * FROM candidates WHERE eligible IS TRUE AND NOT (SELECT review_required FROM scope)
  ORDER BY created_at DESC NULLS LAST,id DESC LIMIT ${CAP+1}
 ), budget AS (
  SELECT (count(*)>${CAP} OR COALESCE(sum(${length}),0)>${BYTE_CAP}) AS over_limit
    FROM picked p JOIN public.messages m ON m.id=p.id
 ), selected AS MATERIALIZED (
  SELECT m.id,m.sender_id,c.receiver_id,c.conversation_id,c.business_id,m.created_at,${body}${selectedMarker}
    FROM picked c JOIN public.messages m ON m.id=c.id
   WHERE NOT (SELECT over_limit FROM budget)
 )
 SELECT scope.review_required,budget.over_limit,
   COALESCE((SELECT jsonb_agg(to_jsonb(selected) ORDER BY created_at DESC NULLS LAST,id DESC)
   FROM selected),'[]'::jsonb) AS rows FROM scope CROSS JOIN budget`;
}
async function readSubjectExport(db,subject,{strict,env=process.env}){
 if(typeof subject!=='string'||!SUBJECT.test(subject)||typeof strict!=='boolean')throw fail();
 let response;
 try{response=await db.query(exportSql(strict),[subject]);}catch(_){throw fail();}
 return presentedExportRows(checkedResult(response),subject,strict,env);
}
function checkedResult(response){
 const result=response?.rows?.[0];
 if(response?.rows?.length!==1||typeof result?.review_required!=='boolean'||typeof result.over_limit!=='boolean'||!Array.isArray(result.rows))throw fail();
 if(result.review_required)throw fail('primary_message_export_scope_review_required',409);
 if(result.over_limit||result.rows.length>CAP)throw fail('primary_message_export_limit',409);
 return result.rows;
}
function presentedExportRows(rows,subject,strict,env){
 try{return rows.map(raw=>{
  // SQL selected only an eligible row. Independently check basic subject
  // binding before decrypting; don't rely on arbitrary DTO projections.
  if(!SUBJECT.test(raw.id)||!SUBJECT.test(raw.conversation_id)||!SUBJECT.test(raw.sender_id)
   ||(raw.receiver_id!==null&&!SUBJECT.test(raw.receiver_id))
   ||(String(raw.sender_id).toLowerCase()!==subject.toLowerCase()&&String(raw.receiver_id).toLowerCase()!==subject.toLowerCase()))throw fail();
  const row=primary.present(raw,raw.conversation_id,strict,env);
  if(typeof row.content!=='string')throw fail();
  return {id:row.id,sender_id:row.sender_id,receiver_id:row.receiver_id,
   conversation_id:row.conversation_id,business_id:row.business_id,content:row.content,created_at:row.created_at};
 });}catch(_){throw fail();}
}
function metadataKey(row){
 return JSON.stringify([row.id,row.sender_id,row.receiver_id,row.conversation_id,row.business_id,row.created_at,row._scoped_created_at,row._marked]);
}
async function readScopedSubjectExport(db,subject){
 if(typeof subject!=='string'||!SUBJECT.test(subject)||primary.READ_PRIMARY_MESSAGES||READ_PRIMARY_SUBJECT_EXPORT)throw fail();
 let client,tx=false;
 try{
  client=await db.connect();
  await client.query('BEGIN');tx=true;
  await client.query("SET LOCAL statement_timeout='10s'");
  await client.query("SET LOCAL lock_timeout='2s'");
  // Plan from metadata only. No enrolled original/shadow bytes are selected
  // until exact current canonical parent/participant and enrollment proofs.
  const plan=checkedResult(await client.query(exportSql(false,'plan'),[subject]));
  if(plan.some(r=>typeof r._marked!=='boolean'||r.content!==null||!SUBJECT.test(r.id)||!SUBJECT.test(r.conversation_id)))throw fail();
  if(plan.some(r=>r._marked)&&!READ_PERSONAL_STRICT_SUBJECT_EXPORT)throw fail('primary_message_export_scope_review_required',409);
  const conversations=[...new Set(plan.map(r=>r.conversation_id))].sort();
  if(conversations.length>SCOPED_PARENT_CAP)throw fail('primary_message_export_limit',409);
  const scopes=new Map(),request={user:{id:subject.toLowerCase()}};
  // Lock every planned parent, including unmarked ones: owner enrollment
  // uses this same lock. READ COMMITTED after the plan observes a newly
  // enrolled parent rather than trusting a stale marker snapshot.
  for(const cid of conversations){
   const scope=await personal.lockScope(client,cid,request);
   const marked=plan.filter(r=>r.conversation_id===cid).map(r=>r._marked);
   if(marked.some(value=>value!==Boolean(scope)))throw fail();
   if(scope)scopes.set(cid,scope);
  }
  // The authoritative candidate set, byte budget and masked projection are
  // one statement. Any new/missing/moved/reclassified row causes refusal,
  // not a partial export or a false completeness claim.
  const rows=checkedResult(await client.query(exportSql(false,'read'),[subject]));
  if(rows.length!==plan.length||rows.some((r,i)=>metadataKey(r)!==metadataKey(plan[i])))throw fail();
  const clear=new Map(),byId=new Map(rows.map(row=>[row.id,row]));
  if(byId.size!==rows.length)throw fail();
  for(const [cid,scope] of scopes){
   const ids=rows.filter(r=>r.conversation_id===cid).map(r=>r.id);
   const found=(await client.query(`SELECT ${primary.fullProjection('m',true)},m.created_at::text AS _scoped_created_at FROM public.messages m
      WHERE m.conversation_id=$1 AND m.id=ANY($2::uuid[]) AND m.deleted_at IS NULL
      ORDER BY m.id FOR SHARE OF m NOWAIT`,[cid,ids])).rows;
   if(found.length!==ids.length||new Set(found.map(r=>r.id)).size!==ids.length)throw fail();
   for(const row of found){
    if(!ids.includes(row.id))throw fail();
    const seed=byId.get(row.id);
    if(!seed||!seed._marked||seed.content!==null||seed.sender_id!==row.sender_id||seed.business_id!==null||seed._scoped_created_at!==row._scoped_created_at||
       seed.receiver_id!==(row.sender_id===scope.customer_id?scope.helper_id:scope.customer_id))throw fail();
    clear.set(row.id,personal.strictPresent(row,scope).content);
   }
  }
  const complete=rows.map(row=>{
   if(row._marked&&!clear.has(row.id))throw fail();
   const {_marked,_scoped_created_at,...raw}=row;
   return {...raw,content:_marked?clear.get(row.id):raw.content};
  });
  const result=presentedExportRows(complete,subject,false);
  if(result.reduce((n,row)=>n+Buffer.byteLength(row.content,'utf8'),0)>BYTE_CAP)throw fail('primary_message_export_limit',409);
  await client.query('COMMIT');tx=false;
  return result;
 }catch(error){
  if(tx)await client.query('ROLLBACK').catch(()=>{});
  if(error?.code==='primary_message_export_scope_review_required'||error?.code==='primary_message_export_limit')throw error;
  throw fail();
 }finally{client?.release();}
}
async function exportPrimaryMessages(db,subject){
 // The existing global switch still selects strict; enabling this narrower
 // cohort never enables the global switch or unrelated receipts/search.
 if(personal.enabled())return readScopedSubjectExport(db,subject);
 return readSubjectExport(db,subject,{strict:primary.READ_PRIMARY_MESSAGES||READ_PRIMARY_SUBJECT_EXPORT});
}
module.exports=Object.freeze({READ_PRIMARY_SUBJECT_EXPORT,PRIMARY_SUBJECT_EXPORT_APPROVED,READ_PERSONAL_STRICT_SUBJECT_EXPORT,PERSONAL_STRICT_SUBJECT_EXPORT_APPROVED,exportPrimaryMessages,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({readSubjectExport})}:{})});

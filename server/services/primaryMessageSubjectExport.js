'use strict';
const AppError=require('../utils/appError');
const primary=require('../security/primaryMessageContentEncryption');
// Independent read-only cohort. Cannot be switched by environment, options,
// caller input, or the broader primary search/receipt/gallery read decision.
const READ_PRIMARY_SUBJECT_EXPORT=false;
const PRIMARY_SUBJECT_EXPORT_APPROVED=false;
if(READ_PRIMARY_SUBJECT_EXPORT&&(!PRIMARY_SUBJECT_EXPORT_APPROVED||!primary.STAGE_PRIMARY_MESSAGES))
 throw new Error('primary_message_export_cutover_not_approved');
const SUBJECT=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CAP=10000, BYTE_CAP=16*1024*1024;
function fail(code='primary_message_export_unavailable',status=503){
 return new AppError('Message export requires a verified delivery workflow',status,code);
}
// Personal exports are not business inbox exports. A named customer has
// canonical access to the business conversation; a business worker's
// organization-wide access is not consent to export its other customers.
// Staff/crew/site-contact authored messages with ambiguous personal
// recipient/ownership require a reviewed scope policy. Never silently label
// a partial or empty result a complete export.
function exportSql(strict){
 const body=strict?primary.bodyProjection('m'):'m.content';
 const length=strict?'(SELECT octet_length(e.content_encrypted) FROM public.message_content_envelopes e WHERE e.message_id=m.id)':'octet_length(m.content)';
 return `WITH candidates AS MATERIALIZED (
  SELECT m.id, m.created_at, c.id AS conversation_id, c.business_id,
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
  SELECT m.id,m.sender_id,c.receiver_id,c.conversation_id,c.business_id,m.created_at,${body}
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
 const result=response?.rows?.[0];
 if(response?.rows?.length!==1||typeof result?.review_required!=='boolean'||typeof result.over_limit!=='boolean'||!Array.isArray(result.rows))throw fail();
 if(result.review_required)throw fail('primary_message_export_scope_review_required',409);
 if(result.over_limit||result.rows.length>CAP)throw fail('primary_message_export_limit',409);
 try{return result.rows.map(raw=>{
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
async function exportPrimaryMessages(db,subject){
 // The existing global switch still selects strict; enabling this narrower
 // cohort never enables the global switch or unrelated receipts/search.
 return readSubjectExport(db,subject,{strict:primary.READ_PRIMARY_MESSAGES||READ_PRIMARY_SUBJECT_EXPORT});
}
module.exports=Object.freeze({READ_PRIMARY_SUBJECT_EXPORT,PRIMARY_SUBJECT_EXPORT_APPROVED,exportPrimaryMessages,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({readSubjectExport})}:{})});

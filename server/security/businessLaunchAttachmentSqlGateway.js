'use strict';

// Source-only SQL repository and gateway proof. The existing HTTP route,
// signed URL response, storage writer and cleanup worker are unchanged.
// A fixture authority must supply an already authenticated actor ID.
// Database user/role checks are additional, not a substitute for route auth.
const SQL_BUSINESS_LAUNCH_GATEWAY_ENABLED = false;
const fail = () => new Error('Business Launch encrypted file unavailable');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
async function loadCurrent(client, attachmentId, authenticatedActorId) {
  if (!UUID.test(attachmentId) || !UUID.test(authenticatedActorId)) throw fail();
  // Exact current active actor, case, visible attachment, attached receipt.
  // Actual route must enforce independent authentication and admin grant.
  const {rows}=await client.query(`SELECT a.id,a.request_id,a.uploaded_by,a.storage_key,a.original_name,
    a.content_type,a.size_bytes,a.sha256,a.visibility,a.deleted_at,
    e.encrypted_storage_key,e.encrypted_payload_format,e.encrypted_at::text,
    cr.user_id,cr.consultant_assigned_id,u.id AS actor_id,u.role::text AS actor_role
    FROM public.business_launch_attachments a
    JOIN public.consulting_requests cr ON cr.id=a.request_id
    JOIN public.business_launch_attachment_envelopes e ON e.attachment_id=a.id AND e.request_id=a.request_id AND e.source_key=a.storage_key
    JOIN public.business_launch_attachment_shadow_ownership o ON o.shadow_key=e.encrypted_storage_key AND o.attachment_id=a.id
      AND o.request_id=a.request_id AND o.source_key=a.storage_key AND o.state='attached'
    JOIN public.users u ON u.id=$2 AND u.deleted_at IS NULL AND u.is_active IS TRUE
    WHERE a.id=$1 AND a.deleted_at IS NULL AND (
      u.role::text IN ('admin','super_admin') OR
      (u.id=cr.user_id AND a.visibility IN ('shared','applicant_only')) OR
      (u.id<>cr.user_id AND u.id=cr.consultant_assigned_id AND a.visibility IN ('shared','consultant_only')))`,
    [attachmentId,authenticatedActorId]);
  if(rows.length!==1)return null;
  const {user_id,consultant_assigned_id,actor_id,actor_role,...row}=rows[0];
  return {row,request:{id:row.request_id,user_id,consultant_assigned_id},actor:{id:actor_id,isAdmin:['admin','super_admin'].includes(actor_role)}};
}
// Override capability is exposed only to synthetic test code. No runtime
// caller can retrieve bytes until the full route/identity/role/storage gates
// and staged SQL are separately reviewed and deliberately implemented.
async function disabledGateway(){if(!SQL_BUSINESS_LAUNCH_GATEWAY_ENABLED)throw fail();throw fail();}
async function fixtureContent({client,attachmentId,authenticatedActorId,adapter,env}){
  const {testOnly}=require('./businessLaunchAttachmentProof');
  if(!testOnly)throw fail();
  return testOnly.authorizedFixtureContent({attachmentId,loadCurrent:id=>loadCurrent(client,id,authenticatedActorId),adapter,env});
}
module.exports={SQL_BUSINESS_LAUNCH_GATEWAY_ENABLED,disabledGateway,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({loadCurrent,fixtureContent})}:{})};

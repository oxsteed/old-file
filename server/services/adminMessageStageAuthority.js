'use strict';
const { lookupGrants } = require('../middleware/adminAuth');

// Use the canonical global grant resolution, then lock the exact qualifying
// direct grant or delegation and its original grantor's current authority.
// The route's existing MFA/auth/permission middleware remains mandatory.
async function pinAdminMessageGrant(client, actor) {
  if (actor.totp_enabled!==true) return false;
  if (actor.role==='super_admin') return true;
  if (actor.role!=='admin') return false;
  const grants=await lookupGrants(actor.id,'message_users',client);
  const grant=grants.find(row=>row.region_id==null);
  if (!grant) return false;
  const direct=async(id,grantId=null)=>{
    const {rows:[row]}=await client.query(
      `SELECT id FROM admin_permission_grants WHERE grantee_id=$1 AND ($2::bigint IS NULL OR id=$2)
         AND region_id IS NULL AND permissions ? 'message_users' AND revoked_at IS NULL
         AND expires_at>clock_timestamp() ORDER BY id LIMIT 1 FOR SHARE NOWAIT`,[id,grantId]);
    return Boolean(row);
  };
  if (grant.grant_source==='direct') return direct(actor.id,grant.id);
  if (grant.grant_source!=='delegated') return false;
  const {rows:[delegation]}=await client.query(
    `SELECT grantor_admin_id FROM delegation_grants WHERE id=$1 AND grantee_admin_id=$2
       AND scopes @> ARRAY['message_users']::text[] AND status='active' AND revoked_at IS NULL
       AND expires_at>clock_timestamp() FOR SHARE NOWAIT`,[grant.id,actor.id]);
  if (!delegation) return false;
  const {rows:[grantor]}=await client.query(
    'SELECT id,role FROM users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL FOR SHARE NOWAIT',
    [delegation.grantor_admin_id]);
  return Boolean(grantor && (grantor.role==='super_admin' || (grantor.role==='admin' && await direct(grantor.id))));
}
const stagedDenied=(message='Admin messaging access denied.',status=403)=>Object.assign(new Error(message),{status,code:'admin_stage_denied'});
const sameId=(a,b)=>a!=null&&b!=null&&String(a).toLowerCase()===String(b).toLowerCase();


// Route-specific metadata receipt prevents another system writer or old
// message from being treated as this route's committed idempotent replay.
async function exactAdminMessageAudit(client,{adminId,targetId,conversationId,messageId,writer}){
  if(!['admin_inbox','super_user_message'].includes(writer)) return false;
  const {rows}=await client.query(
    `SELECT id FROM admin_audit_log WHERE admin_id=$1 AND action='admin_message_sent'
       AND target_type='user' AND target_id::text=$2 AND description='Admin message sent'
       AND after_state=jsonb_build_object('conversation_id',$3::text,'message_id',$4::text,'writer',$5::text)
       AND entry_hash IS NOT NULL AND impersonated_by IS NULL`,
    [adminId,targetId,conversationId,messageId,writer]);
  return rows.length===1;
}
module.exports={pinAdminMessageGrant,stagedDenied,sameId,exactAdminMessageAudit};

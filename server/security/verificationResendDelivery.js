'use strict';
const usersOtpPurpose=require('./usersOtpPurpose');

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX=/^[0-9a-f]{64}$/;
const placeholder='00000000-0000-4000-8000-000000000001';

// Only callers that already passed the mounted admin route may enter this
// check, which re-reads current actor privilege before staff issuance and
// delivery. The existing grant predicate includes delegated issuer authority.
async function verificationStaffAuthorized(pool, adminId, userId, hasGlobalGrant) {
  if(typeof adminId!=='string'||typeof userId!=='string'||!UUID.test(adminId)||!UUID.test(userId)||userId===placeholder) return false;
  try {
    const {rows}=await pool.query(
      `SELECT a.id, a.role, t.role AS target_role FROM users a JOIN users t ON t.id=$2
       WHERE a.id=$1 AND a.is_active IS TRUE AND a.deleted_at IS NULL
         AND a.totp_enabled IS TRUE AND a.role IN ('admin','super_admin')${usersOtpPurpose.enabled()?' AND a.pseudonymized_at IS NULL AND a.deletion_finalized_at IS NULL AND a.is_restricted IS NOT TRUE AND (a.is_suspended IS NOT TRUE OR (a.suspended_until IS NOT NULL AND a.suspended_until<=NOW()))':''}
         AND t.is_active IS TRUE AND t.deleted_at IS NULL
         AND t.is_internal_contact_domain IS FALSE`, [adminId,userId]);
    if(rows.length!==1||rows[0].id!==adminId) return false;
    const {role,target_role}=rows[0];
    if(role==='super_admin') return true;
    return role==='admin'&&!['admin','super_admin'].includes(target_role)&&
      await hasGlobalGrant(adminId,'manage_users')===true;
  }catch(_){return false;}
}

// Same autocommit row-lock semantics as the scoped recovery recheck. This
// never joins a network send to a transaction or promises provider delivery
// atomicity. A changed generation or eligibility suppresses delivery.
async function recheckVerificationResend(pool, claim) {
  const purposeMode=usersOtpPurpose.enabled();
  if(!claim||typeof claim.userId!=='string'||!UUID.test(claim.userId)||typeof claim.generation!=='string'||
    !/^(0|[1-9][0-9]{0,18})$/.test(claim.generation)||BigInt(claim.generation)>9223372036854775807n||
    typeof claim.stored!=='string'||(purposeMode?(claim.purpose!==usersOtpPurpose.EMAIL||!usersOtpPurpose.storedMatches(claim.stored,usersOtpPurpose.EMAIL,'email')):!HEX.test(claim.stored))||!(claim.expiresAt instanceof Date)||!Number.isFinite(claim.expiresAt.getTime())||
    typeof claim.emailIndex!=='string'||!HEX.test(claim.emailIndex)||typeof claim.emailCipher!=='string'||!claim.emailCipher.startsWith('v2.')) return false;
  try{
    const {rows}=await pool.query(
      `SELECT id FROM users WHERE id=$1 AND contact_credential_generation=$2
       AND otp_code=$3 AND otp_expires_at=$4::timestamptz AND otp_expires_at>clock_timestamp()
       AND email_blind_index=$5 AND email_encrypted=$6 AND is_active IS TRUE AND deleted_at IS NULL
       AND email_verified IS NOT TRUE AND (otp_locked_until IS NULL OR otp_locked_until<=clock_timestamp())${purposeMode?usersOtpPurpose.eligible:''} FOR SHARE`,
      [claim.userId,claim.generation,claim.stored,claim.expiresAt,claim.emailIndex,claim.emailCipher]);
    return rows.length===1&&rows[0].id===claim.userId;
  }catch(_){return false;}
}
module.exports=Object.freeze({verificationStaffAuthorized,recheckVerificationResend});

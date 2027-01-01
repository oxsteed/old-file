'use strict';
const usersOtpPurpose=require('./usersOtpPurpose');

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX=/^[0-9a-f]{64}$/;
const validGeneration=value=>typeof value==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(value)&&BigInt(value)<=9223372036854775807n;
const validCipher=value=>typeof value==='string'&&value.startsWith('v2.')&&value.length>3;
const validIndex=value=>typeof value==='string'&&HEX.test(value);

// Caller must already have atomically claimed the credential using the
// authenticated contact tuple. This is a fresh autocommit query on the
// application's pool, never part of a provider/outbox transaction. FOR SHARE
// waits for a conflicting current writer, and the row lock is released when
// the statement finishes. No lock is held across any provider call.
// The residual race after this read is real; this is not delivery atomicity.
async function recheckRecoveryDelivery(pool, claim) {
  if (!claim||typeof claim.userId!=='string'||!UUID.test(claim.userId)||!validGeneration(claim.generation)||
      !(claim.expiresAt instanceof Date)||!Number.isFinite(claim.expiresAt.getTime())||
      !validIndex(claim.emailIndex)||!validCipher(claim.emailCipher)) return false;
  const args=[claim.userId,claim.generation,claim.stored,claim.expiresAt,claim.emailIndex,claim.emailCipher];
  let query;
  if(claim.kind==='reset'){
    if(typeof claim.stored!=='string'||!/^v1\.[0-9a-f]{64}$/.test(claim.stored))return false;
    query=`SELECT id FROM users WHERE id = $1 AND contact_credential_generation = $2
      AND reset_token = $3 AND reset_token_expires = $4::timestamptz AND reset_token_expires > clock_timestamp()
      AND email_blind_index = $5 AND email_encrypted = $6 AND is_active IS TRUE AND deleted_at IS NULL FOR SHARE`;
  }else if(claim.kind==='otp_email'||claim.kind==='otp_sms'){
    const purposeMode=usersOtpPurpose.enabled();
    if(purposeMode?!usersOtpPurpose.storedMatches(claim.stored,claim.purpose,claim.kind==='otp_sms'?'sms':'email'):!validIndex(claim.stored))return false;
    if(purposeMode&&claim.kind==='otp_sms'&&claim.purpose!==usersOtpPurpose.CONTACT)return false;
    query=`SELECT id FROM users WHERE id = $1 AND contact_credential_generation = $2
      AND otp_code = $3 AND otp_expires_at = $4::timestamptz AND otp_expires_at > clock_timestamp()
      AND email_blind_index = $5 AND email_encrypted = $6 AND is_active IS TRUE AND deleted_at IS NULL
      AND (otp_locked_until IS NULL OR otp_locked_until <= clock_timestamp())`;
    if(claim.kind==='otp_sms'){
      if(!validIndex(claim.phoneIndex)||!validCipher(claim.phoneCipher)||typeof claim.verifiedAlias!=='string'||!claim.verifiedAlias)return false;
      query+=' AND phone_blind_index = $7 AND phone_encrypted = $8 AND phone_verified IS TRUE AND email_verified IS TRUE AND phone_number IS NOT DISTINCT FROM $9';
      args.push(claim.phoneIndex,claim.phoneCipher,claim.verifiedAlias);
    }
    if(purposeMode)query+=usersOtpPurpose.statePredicate(claim.purpose);
    query+=' FOR SHARE';
  }else return false;
  try{
    const {rows}=await pool.query(query,args);
    return rows.length===1&&rows[0].id===claim.userId;
  }catch(_){
    // No identifier, contact, credential hash, key or provider detail is
    // emitted. A failed fresh read suppresses delivery.
    return false;
  }
}
module.exports=Object.freeze({recheckRecoveryDelivery});

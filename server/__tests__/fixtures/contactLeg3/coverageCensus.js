'use strict';
// Test-only proof shape. No DB, no activation, no claim of live readiness.
// A real operator must supply a consistent complete snapshot and explicit-key
// proof under a separately authorized release. Never output IDs/PII/ciphers.
const crypto=require('node:crypto');
const {normalizeEmail,normalizePhone}=require('../../../security/contactFields');
const {createUserContactReader}=require('../../../security/userContactRead');
const {derivedContactMetadata}=require('../../../security/userContactWriteMode');
const erased=email=>!email||/^(?:deleted_.*@oxsteed\.(?:removed|invalid)|erased\+.*@invalid\.oxsteed\.com)$/i.test(email);
function census(rows,env,now){
 const reader=createUserContactReader({encrypted:true,env});
 const report={syntheticOnly:true,productionReady:false,active:0,recoverableAdminDeletion:0,erased:0,unresolvedDeletion:0,integrityFailures:0};
 for(const row of rows){
   const email=normalizeEmail(row.email),phone=normalizePhone(row.phone);
   const retained=row.deleted_at!=null&&row.deletion_type==='admin'&&row.deletion_finalized_at==null&&
      Number.isFinite(new Date(row.deletion_scheduled_at).getTime())&&new Date(row.deletion_scheduled_at).getTime()>now&&/^[a-f0-9]{64}$/i.test(row.original_email_hash||'');
   if(row.deleted_at==null||retained){
     if(row.deleted_at==null)report.active++;else report.recoverableAdminDeletion++;
     try{
       const contact=reader.hydrate(row,['email','phone']);
       if(erased(email)||contact.email!==email||contact.phone!==phone||
          (retained&&crypto.createHash('sha256').update(email).digest('hex')!==row.original_email_hash.toLowerCase())||
          row.is_internal_contact_domain!==derivedContactMetadata('email',email)||
          row.contact_phone_us_shape!==derivedContactMetadata('phone',phone))throw Error('coverage mismatch');
     }catch{report.integrityFailures++;}
   }else{
     // A retained expired/unreviewed contact is NOT a proven tombstone.
     if(erased(email)&&phone===null&&['email_encrypted','email_blind_index','phone_encrypted','phone_blind_index'].every(k=>row[k]===null))report.erased++;
     else report.unresolvedDeletion++;
   }
 }
 report.syntheticSnapshotCongruent=report.integrityFailures===0&&report.unresolvedDeletion===0;
 return report;
}
module.exports={census};

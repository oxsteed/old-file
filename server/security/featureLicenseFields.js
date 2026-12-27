'use strict';
const activation=require('./featureLicenseActivation');
const {keyringStatus,encryptValue,decryptValue,classifyCiphertext}=require('../utils/encryptionKeyring');
const AppError=require('../utils/appError');

const COLUMN='license_number_encrypted';
const CONTEXT=Object.freeze({purpose:'identity',table:'platform_feature_licenses',column:COLUMN});
const PREFIX='feature-license-number:v1:';
const BINDING='__license_feature_key';
const UNKNOWN='license_number_unavailable';
function unavailable(){
  return new AppError('Feature license verification unavailable; review required.',503,'feature_license_encryption_unavailable');
}
function binding(key){
  // The existing TEXT primary key is the exact feature key. No trimming,
  // case change, normalization or guessed identity in cryptographic AAD.
  if(typeof key!=='string'||!key.length||key.includes('\0'))throw unavailable();
  return {...CONTEXT,rowId:key};
}
function explicitIdentityKey(env=process.env){
  const status=keyringStatus(env);
  if(!status.configured||status.mode!=='explicit-wrapped'||status.kekSource!=='OXSTEED_KEK'||!status.activeKeyIds.identity)throw unavailable();
  return status.activeKeyIds.identity;
}
function canonicalNumber(value){
  // PostgreSQL TEXT NOT NULL permits historical empty/untrimmed strings.
  // Preserve every exact byte of that stored value. New writes still use
  // the existing required/trim/max validation in recordLicense.
  if(typeof value!=='string'||value.includes('\0'))throw unavailable();
  return value;
}
function encryptLicenseNumber(key,number,env=process.env){
  explicitIdentityKey(env);
  try{return encryptValue(PREFIX+canonicalNumber(number),binding(key),env);}
  catch(_){throw unavailable();}
}
function decryptLicenseNumber(key,ciphertext,env=process.env){
  explicitIdentityKey(env);
  try{
    if(classifyCiphertext(ciphertext).format!=='v2')throw unavailable();
    const value=decryptValue(ciphertext,binding(key),env);
    if(!value.startsWith(PREFIX))throw unavailable();
    return canonicalNumber(value.slice(PREFIX.length));
  }catch(_){throw unavailable();}
}
function projectLicenseNumber({strict=activation.strictRead}={}){
  return strict?`l.feature_key AS ${BINDING}, l.${COLUMN}`:'l.license_number';
}
function hydrateFeatureLicenseRow(row,{strict=activation.strictRead,env=process.env}={}){
  if(!row)return row;
  const {[COLUMN]:ciphertext,[BINDING]:owner,...safe}=row;
  if(!strict)return safe;
  // LEFT JOIN absence is not an invalid encrypted current license, and an
  // existing row with missing ciphertext must never become a fabricated
  // valid record. Discard any legacy plaintext mistakenly supplied.
  delete safe.license_number;
  if(owner===null&&ciphertext===null){
    safe.license_number=null;
    return safe;
  }
  try{
    if(owner!==safe.key)throw unavailable();
    safe.license_number=decryptLicenseNumber(owner,ciphertext,env);
  }catch(_){
    safe.license_number=null;
    safe[UNKNOWN]=true;
  }
  return safe;
}
function auditMirrorProtected(){
  // This is a hard activation blocker, NOT a boolean a caller may set.
  // The current record/remove actions mirror the raw number into immutable
  // admin audit JSONB. Replace this blocker only with reviewed protected
  // event writes + authorized readback; never rewrite historical evidence.
  return false;
}
function assertLicenseAuditAvailable(){
  if((activation.dualWrite||activation.strictRead)&&!auditMirrorProtected())
    throw new AppError('License record changes require protected audit evidence before encryption activation.',503,'feature_license_audit_protection_required');
}
function stageLicenseNumber(key,number,{dualWrite=activation.dualWrite,env=process.env}={}){
  return dualWrite?encryptLicenseNumber(key,number,env):null;
}
module.exports={COLUMN,CONTEXT,BINDING,UNKNOWN,canonicalNumber,explicitIdentityKey,encryptLicenseNumber,decryptLicenseNumber,
  projectLicenseNumber,hydrateFeatureLicenseRow,stageLicenseNumber,auditMirrorProtected,assertLicenseAuditAvailable};

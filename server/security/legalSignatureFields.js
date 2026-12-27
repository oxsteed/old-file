'use strict';
const activation=require('./legalSignatureActivation');
const {keyringStatus,encryptValue,decryptValue,classifyCiphertext}=require('../utils/encryptionKeyring');
const AppError=require('../utils/appError');

const FIELDS=Object.freeze(['signature_first_name','signature_last_name','first_name','last_name']);
const SHADOWS=Object.freeze(FIELDS.map(field=>field+'_encrypted'));
const BINDINGS=Object.freeze(['id','user_id','document_id','document_type','version_number']);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX='legal-signature:v1:';
const isUUID=value=>typeof value==='string'&&UUID.test(value);
function unavailable(){return new AppError('Legal signature evidence unavailable; review required.',503,'legal_signature_encryption_unavailable');}
function explicitIdentityKey(env=process.env){
  const status=keyringStatus(env);
  if(!status.configured||status.mode!=='explicit-wrapped'||status.kekSource!=='OXSTEED_KEK'||!status.activeKeyIds.identity)throw unavailable();
  return status.activeKeyIds.identity;
}
function canonicalName(value,field){
  if(!FIELDS.includes(field))throw unavailable();
  if(value===null)return value;
  // Preserve SQL NULL, empty, whitespace, and byte-exact stored Unicode.
  // PostgreSQL VARCHAR counts code points, not UTF-16 code units.
  if(typeof value!=='string'||value.includes('\0')||Array.from(value).length>(field.startsWith('signature_')?100:255)
    ||Buffer.from(value,'utf8').toString('utf8')!==value)throw unavailable();
  return value;
}
function binding(row,field){
  if(!FIELDS.includes(field)||!row||!isUUID(row.id)||!isUUID(row.user_id)
    ||!(row.document_id===null||isUUID(row.document_id))
    ||!(row.document_type===null||(typeof row.document_type==='string'&&!row.document_type.includes('\0')&&Array.from(row.document_type).length<=100&&Buffer.from(row.document_type,'utf8').toString('utf8')===row.document_type))
    ||(row.document_id===null&&row.document_type===null)
    ||!Number.isInteger(row.version_number)||row.version_number<(-2147483648)||row.version_number>2147483647)throw unavailable();
  // Keep both real document identities without inventing a mapping. JSON
  // tuple disambiguates nullable columns, and field context separates copies.
  return {purpose:'identity',table:'user_legal_acceptances',column:field+'_encrypted',
    rowId:JSON.stringify(BINDINGS.map(key=>row[key]))};
}
function encryptName(row,field,value,env=process.env){
  explicitIdentityKey(env);
  try{return encryptValue(PREFIX+JSON.stringify(canonicalName(value,field)),binding(row,field),env);}
  catch(_){throw unavailable();}
}
function decryptName(row,field,ciphertext,env=process.env){
  explicitIdentityKey(env);
  try{
    if(classifyCiphertext(ciphertext).format!=='v2')throw unavailable();
    const plaintext=decryptValue(ciphertext,binding(row,field),env);
    if(!plaintext.startsWith(PREFIX))throw unavailable();
    return canonicalName(JSON.parse(plaintext.slice(PREFIX.length)),field);
  }catch(_){throw unavailable();}
}
function projectSignatures(alias='',{strict=activation.strictRead}={}){
  const prefix=alias?alias+'.':'';
  return (strict?['document_id',...SHADOWS]:['first_name','last_name']).map(column=>prefix+column).join(', ');
}
function hydrateSignatures(row,{strict=activation.strictRead,env=process.env}={}){
  if(!row)return row;
  const safe={...row};
  if(strict){
    // Validate all independent retained evidence, even authenticated null
    // legacy fields. Never use supplied plaintext on a shadow failure.
    for(const field of FIELDS)safe[field]=decryptName(row,field,row[field+'_encrypted'],env);
  }
  for(const field of [...SHADOWS,'signature_first_name','signature_last_name','document_id'])delete safe[field];
  return safe;
}
function auditMirrorProtected(){
  // Mandatory separately reviewed protected audit writer+authorized decoder;
  // not an overrideable flag. Never rewrite old legal evidence here.
  return false;
}
function freshAcceptanceSchemaReady(){
  // Actual ordered 145/162/587 leaves document_id NOT NULL while modern
  // type-based insert omits it. Separate reviewed schema/policy required.
  return false;
}
function assertSignatureAuditAvailable(){
  if((activation.dualWrite||activation.strictRead)&&!auditMirrorProtected())
    throw new AppError('Legal signature recording requires protected audit evidence before encryption activation.',503,'legal_signature_audit_protection_required');
  if((activation.dualWrite||activation.strictRead)&&!freshAcceptanceSchemaReady())
    throw new AppError('Legal signature schema review required before encryption activation.',503,'legal_signature_schema_review_required');
}
module.exports={FIELDS,SHADOWS,BINDINGS,explicitIdentityKey,canonicalName,binding,encryptName,decryptName,projectSignatures,hydrateSignatures,auditMirrorProtected,freshAcceptanceSchemaReady,assertSignatureAuditAvailable};

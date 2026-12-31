'use strict';
const activation=require('./creditBankExportCongruenceActivation');
const {loadKeyring,bootstrapKeyId,deriveBootstrapDek,classifyCiphertext,_internals,hashTinValue,verifyTinHash}=require('../utils/encryptionKeyring');
const {fingerprintInput,normalizeAccountNumber}=require('./creditPayoutFingerprintInput');
const {validateDestinationDetails}=require('../services/creditPayoutDestinationFormats');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_CIPHER=32768;
const failure=()=>Object.assign(new Error('Bank payout destination proof unavailable'),{code:'bank_payout_destination_proof_unavailable'});
function assert(ok){if(!ok)throw failure();}
function id(v){const x=String(v);assert(/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n&&(typeof v!=='number'||Number.isSafeInteger(v)));return x;}
function keyBytes(v){assert(typeof v==='string'&&/^[a-f0-9]{64}$/i.test(v));return Buffer.from(v,'hex');}
function prepare(env){
 try{
  const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,
   ENCRYPTION_KEY:env.ENCRYPTION_KEY,OXSTEED_TIN_HMAC_KEY:env.OXSTEED_TIN_HMAC_KEY});
  const ring=loadKeyring(pinned),active=ring.activeByPurpose.get('payout');
  assert(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&active.keyId!==bootstrapKeyId('payout'));
  const kek=keyBytes(pinned.OXSTEED_KEK),tin=keyBytes(pinned.OXSTEED_TIN_HMAC_KEY),legacy=pinned.ENCRYPTION_KEY?keyBytes(pinned.ENCRYPTION_KEY):null;
  assert(!tin.equals(kek)&&(!legacy||(!kek.equals(legacy)&&!tin.equals(legacy)))&&
   !active.dek.equals(kek)&&!active.dek.equals(deriveBootstrapDek(kek,'payout'))&&
   (!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,'payout')))));
  const seen=new Set();for(const k of ring.keys.values()){const v=k.dek.toString('hex');assert(!seen.has(v)&&!k.dek.equals(tin));seen.add(v);}
  return {ring,pinned};
 }catch{throw failure();}
}
function text(value,max,min=1){
 assert(typeof value==='string'&&value.length>=min&&[...value].length<=max&&!value.includes('\0')&&Buffer.from(value,'utf8').toString('utf8')===value);
 return value;
}
// Exact aliases are only mounted in the future strict export lane. Current
// legacy SELECT remains byte-identical while the literal gate is OFF.
const DESTINATION_PROOF_SELECT=', d.id AS destination_proof_id, d.country_code AS destination_country_code, d.currency_code AS destination_currency_code, d.account_last4 AS destination_last4, d.account_fingerprint AS destination_fingerprint';
function prove(row,keys){
 try{
  assert(row&&id(row.destination_id)===id(row.destination_proof_id)&&UUID.test(row.user_id)&&row.user_id===row.destination_user_id);
  assert(/^[A-Z]{2}$/.test(row.country_code)&&/^[A-Z]{3}$/.test(row.currency_code)&&
   row.country_code===row.destination_country_code&&row.currency_code===row.destination_currency_code);
  assert(typeof row.encrypted_details==='string'&&row.encrypted_details.length<=MAX_CIPHER);
  const format=classifyCiphertext(row.encrypted_details);
  assert(format.format==='v2'&&format.wellFormed===true&&keys.ring.keys.get(format.keyId)?.purpose==='payout');
  const raw=_internals.decryptWithKeyring(keys.ring,row.encrypted_details,{purpose:'payout',table:'credit_payout_destinations',column:'encrypted_details',rowId:row.destination_user_id},keys.pinned);
  assert(Buffer.byteLength(raw,'utf8')<=8192);
  const details=JSON.parse(raw);
  assert(details&&Object.keys(details).join(',')==='accountNumber,bankCode,bankName,holderName'&&JSON.stringify(details)===raw);
  assert(text(details.accountNumber,34,4)===normalizeAccountNumber(details.accountNumber)&&
   text(details.holderName,160,2)===row.holder_name&&text(details.bankName,160,2)===row.bank_name&&
   (details.bankCode===null||text(details.bankCode,40)===details.bankCode.toUpperCase())&&details.bankCode===row.bank_code);
  const checked=validateDestinationDetails({countryCode:row.country_code,currencyCode:row.currency_code,bankCode:details.bankCode,accountNumber:details.accountNumber});
  assert(Object.keys(checked.errors).length===0&&checked.bankCode===details.bankCode&&checked.accountNumber===details.accountNumber);
  assert(details.accountNumber.slice(-4)===row.destination_last4);
  // Only current explicit dedicated TIN generation accepted in this stage.
  // Existing unversioned/derived-key fingerprints require owner provenance
  // and separate conversion; never guess or silently fall back on mismatch.
  assert(typeof row.destination_fingerprint==='string'&&/^v2\.tin-hmac-1\.[a-f0-9]{64}$/.test(row.destination_fingerprint));
  const value=fingerprintInput({countryCode:row.country_code,bankCode:details.bankCode,accountNumber:details.accountNumber});
  assert(verifyTinHash(value,row.destination_fingerprint,keys.pinned)&&hashTinValue(value,keys.pinned)===row.destination_fingerprint);
  return Object.freeze(details);
 }catch{throw failure();}
}
function prepareExport(){return activation.strictExportCongruence?prepare(process.env):null;}
function proveForExport(row,keys){assert(activation.strictExportCongruence===true&&keys);return prove(row,keys);}
module.exports=Object.freeze({prepareExport,proveForExport,DESTINATION_PROOF_SELECT,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({prepare,prove})}:{})});

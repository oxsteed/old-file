'use strict';

/**
 * One writer for property vendor licenses: legacy + authenticated ciphertext
 * are born together; the caller has already resolved business authority.
 * The field is not searched or used for dedupe, so no blind index is needed.
 * AAD binds to the globally unique vendor row ID. Transfers create a new ID,
 * decrypt source and re-encrypt, never transplant a ciphertext.
 */
const crypto = require('crypto');
const { encryptValue, decryptValue, loadKeyring, PURPOSES, deriveBootstrapDek, classifyCiphertext } = require('../utils/encryptionKeyring');
const { PROPERTY_VENDOR_STRICT_READ } = require('./propertyVendorReadActivation');

const LICENSE_PAYLOAD_PREFIX = 'property-vendor-license:v1:';
const LICENSE_CONTEXT = Object.freeze({ purpose: 'identity', table: 'property_vendors', column: 'license_number_encrypted' });
const WRITABLE = new Set(['name', 'trade', 'contact_name', 'email', 'phone', 'insurance_expires_on', 'license_number', 'status', 'notes']);

function context(vendorId) {
  if (!vendorId) throw new Error('Vendor license requires a row binding');
  return { ...LICENSE_CONTEXT, rowId: String(vendorId) };
}

function requireExplicitIdentityKeyring(env = process.env) {
  try {
    const ring=loadKeyring(env),active=ring.activeByPurpose.get('identity');
    if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId.includes('bootstrap'))throw Error();
    const roots=[env.OXSTEED_KEK,env.ENCRYPTION_KEY].filter(Boolean).map(v=>{
      if(!/^[a-f0-9]{64}$/i.test(v.trim()))throw Error();return Buffer.from(v.trim(),'hex');
    });
    if(roots.length===2&&roots[0].equals(roots[1]))throw Error();
    const seen=new Set();
    for(const key of ring.keys.values()){
      const hex=key.dek.toString('hex');
      if(seen.has(hex)||roots.some(root=>root.equals(key.dek)))throw Error();seen.add(hex);
    }
    if(roots.some(root=>PURPOSES.some(p=>deriveBootstrapDek(root,p).equals(active.dek))))throw Error();
    return active.keyId;
  } catch { throw new Error('Explicit vendor identity keyring required'); }
}

function validateLicense(value) {
  if (value !== null && (typeof value !== 'string' || [...value].length > 80)) throw new Error('Vendor license is invalid');
}
function licenseColumns(vendorId, value, env = process.env) {
  const normalized = value ?? null;
  validateLicense(normalized);
  if (PROPERTY_VENDOR_STRICT_READ) requireExplicitIdentityKeyring(env);
  // Null is authenticated just like any exact string (including empty).
  return {
    license_number: normalized,
    license_number_encrypted: encryptValue(LICENSE_PAYLOAD_PREFIX + JSON.stringify(normalized), context(vendorId), env),
    license_number_present: normalized !== null,
  };
}

// Explicit projections preserve the prior DTO. Strict reads project only a
// operational presence marker, never the legacy field.
const VENDOR_FIELDS = ['id','business_id','name','trade','contact_name','email','phone','insurance_expires_on','status','notes','created_by','created_at','updated_at'];
function licenseReadProjection(alias = 'v') {
  return PROPERTY_VENDOR_STRICT_READ
    ? `${alias}.license_number_encrypted, ${alias}.license_number_present`
    : `${alias}.license_number`;
}
function vendorReadProjection(alias = 'v') {
  return VENDOR_FIELDS.map(field => `${alias}.${field}`).concat(licenseReadProjection(alias)).join(', ');
}
function decryptCipher(row, env) {
  if (typeof row.license_number_encrypted !== 'string' || !row.license_number_encrypted.startsWith('v2.')) {
    throw new Error('Vendor license ciphertext is invalid');
  }
  let decoded;
  try {
    const plain = decryptValue(row.license_number_encrypted, context(row.id), env);
    if (!plain.startsWith(LICENSE_PAYLOAD_PREFIX)) throw new Error();
    const typed = plain.slice(LICENSE_PAYLOAD_PREFIX.length);
    decoded = JSON.parse(typed);
    validateLicense(decoded);
    if (JSON.stringify(decoded) !== typed) throw new Error();
  } catch {
    throw new Error('Vendor license ciphertext is invalid');
  }
  return decoded;
}

function checkMarker(row, value) {
  if (row.license_number_present != null && row.license_number_present !== (value !== null)) {
    throw new Error('Vendor license representations disagree');
  }
}
function decryptVendorLicense(row, env = process.env) {
  if (!row) return null;
  const legacy = row.license_number ?? null;
  if (row.license_number_encrypted != null) {
    const result = decryptCipher(row, env);
    checkMarker(row, result);
    if (Object.hasOwn(row, 'license_number') && result !== legacy) throw new Error('Vendor license representations disagree');
    return result;
  }
  if (row.license_number_present != null) throw new Error('Vendor license ciphertext missing');
  return legacy;
}
function strictVendorLicense(row, env = process.env) {
  requireExplicitIdentityKeyring(env);
  if (!row || !Object.hasOwn(row, 'license_number_encrypted') || !Object.hasOwn(row, 'license_number_present')) throw new Error('Vendor license projection incomplete');
  if (typeof row.license_number_present !== 'boolean' || row.license_number_encrypted == null) throw new Error('Vendor license ciphertext missing');
  const result = decryptCipher(row, env);
  checkMarker(row, result);
  if (Object.hasOwn(row, 'license_number') && result !== (row.license_number ?? null)) throw new Error('Vendor license representations disagree');
  return result;
}
function vendorLicenseForDisplay(row, env = process.env) {
  return PROPERTY_VENDOR_STRICT_READ ? strictVendorLicense(row, env) : row.license_number;
}
function vendorLicenseForTransfer(row, env = process.env) {
  return PROPERTY_VENDOR_STRICT_READ ? strictVendorLicense(row, env) : decryptVendorLicense(row, env);
}
function transferLicenseProjection(alias='v') {
  return PROPERTY_VENDOR_STRICT_READ ? licenseReadProjection(alias) : `${alias}.license_number, ${alias}.license_number_encrypted, ${alias}.license_number_present`;
}
function serializeVendor(row, env = process.env) {
  if (!row) return row;
  const { license_number_encrypted, license_number_present, ...rest } = row;
  if (PROPERTY_VENDOR_STRICT_READ) rest.license_number = vendorLicenseForDisplay(row, env);
  return rest;
}
function serializeWrittenVendor(row, env = process.env) {
  if (!row) return row;
  // RETURNING contains both representations for integrity validation. Only
  // the verified value and previously public fields leave the writer.
  const value = decryptVendorLicense(row, env);
  if (PROPERTY_VENDOR_STRICT_READ) strictVendorLicense(row, env);
  const {license_number_encrypted, license_number_present, ...rest} = row;
  if (Object.hasOwn(row,'license_number') || Object.hasOwn(row,'license_number_encrypted')) rest.license_number=value;
  return rest;
}

function writerFields(id, fields, env) {
  if (!fields || Object.keys(fields).some(k => !WRITABLE.has(k))) throw new Error('Unexpected vendor writer field');
  const next = { ...fields };
  if (Object.hasOwn(fields, 'license_number')) Object.assign(next, licenseColumns(id, fields.license_number, env));
  return next;
}

const drift=()=>new Error('Vendor license persisted integrity unavailable');
function checkedXid(value){if(typeof value!=='string'||!/^\d+$/.test(value))throw drift();return value;}
async function transactionId(db){
 const {rows}=await db.query('SELECT pg_current_xact_id()::text AS transaction_id');
 if(rows?.length!==1)throw drift();return checkedXid(rows[0].transaction_id);
}
function matches(row,expected){
 return row&&String(row.id)===String(expected.id)&&String(row.business_id)===String(expected.business_id)&&
  row.created_by===expected.created_by&&row.license_number===expected.license_number&&
  row.license_number_encrypted===expected.license_number_encrypted&&row.license_number_present===expected.license_number_present;
}
async function verifyPersisted(db,result,expected,xid,env,{fresh=false}={}){
 const returned=result.rows?.[0];
 if(result.rowCount!==1||result.rows.length!==1||!matches(returned,expected))throw drift();
 const {rows}=await db.query(`SELECT id,business_id,created_by,license_number,license_number_encrypted,license_number_present,
  pg_current_xact_id()::text AS transaction_id FROM public.property_vendors WHERE id=$1 AND business_id=$2 FOR UPDATE`,[expected.id,expected.business_id]);
 const stored=rows?.[0];
 if(rows?.length!==1||!matches(stored,expected)||stored.transaction_id!==xid||
  strictVendorLicense(stored,env)!==expected.license_number)throw drift();
 if(fresh&&classifyCiphertext(stored.license_number_encrypted).keyId!==requireExplicitIdentityKeyring(env))throw drift();
 return returned;
}
async function insertVendorRow(db, { businessId, actor, fields }, env = process.env) {
  const id = crypto.randomUUID();
  const values = writerFields(id, { license_number: null, ...fields }, env);
  const columns = Object.keys(values);
  const args=[id,businessId,actor,...columns.map(k=>values[k])];
  if(PROPERTY_VENDOR_STRICT_READ){
    const xid=await transactionId(db);
    // The strict branch cannot insert under a new/autocommit XID. Re-read
    // the actual stored pair after RETURNING, before any caller effect.
    const result=await db.query(`INSERT INTO property_vendors(id, business_id, created_by, ${columns.join(',')})
     SELECT $1,$2,$3,${columns.map((_,i)=>`$${i+4}`).join(',')} WHERE pg_current_xact_id()::text=$${args.length+1} RETURNING *`,[...args,xid]);
    return verifyPersisted(db,result,{id,business_id:businessId,created_by:actor,...values},xid,env,{fresh:true});
  }
  const { rows: [row] } = await db.query(
    `INSERT INTO property_vendors(id, business_id, created_by, ${columns.join(',')})
     VALUES($1,$2,$3,${columns.map((_, i) => `$${i + 4}`).join(',')}) RETURNING *`,args);
  return row;
}

async function updateVendorRow(db, { businessId, vendorId, fields }, env = process.env) {
  // Caller owns a transaction. Lock and verify the prior representation even
  // when a new license is supplied (otherwise a corrupt old cipher is erased).
  const priorSql=PROPERTY_VENDOR_STRICT_READ
    ? 'SELECT id, license_number, license_number_encrypted, license_number_present,business_id,created_by,pg_current_xact_id()::text AS transaction_id FROM property_vendors WHERE id::text=$1 AND business_id=$2 FOR UPDATE'
    : 'SELECT id, license_number, license_number_encrypted, license_number_present FROM property_vendors WHERE id::text=$1 AND business_id=$2 FOR UPDATE';
  const {rows:[prior]} = await db.query(priorSql,[String(vendorId),businessId]);
  if (!prior) return undefined;
  decryptVendorLicense(prior, env);
  if (PROPERTY_VENDOR_STRICT_READ) strictVendorLicense(prior, env);
  const values = writerFields(String(vendorId), fields, env);
  const columns = Object.keys(values);
  if (!columns.length) throw new Error('Missing vendor writer fields');
  const args=[String(vendorId),businessId,...columns.map(k=>values[k])];
  const sql=`UPDATE property_vendors SET ${columns.map((k, i) => `${k}=$${i + 3}`).join(',')}, updated_at=NOW()
     WHERE id::text=$1 AND business_id=$2`;
  if(PROPERTY_VENDOR_STRICT_READ){
    const xid=checkedXid(prior.transaction_id);
    if(String(prior.id)!==String(vendorId)||String(prior.business_id)!==String(businessId))throw drift();
    const result=await db.query(sql+` AND pg_current_xact_id()::text=$${args.length+1} RETURNING *`,[...args,xid]);
    return verifyPersisted(db,result,{...prior,...values},xid,env,{fresh:Object.hasOwn(values,'license_number')});
  }
  const {rows:[row]}=await db.query(sql+' RETURNING *',args);
  return row;
}

module.exports = { LICENSE_CONTEXT, LICENSE_PAYLOAD_PREFIX, requireExplicitIdentityKeyring, licenseColumns, decryptVendorLicense, strictVendorLicense, vendorReadProjection, transferLicenseProjection, vendorLicenseForDisplay, vendorLicenseForTransfer, serializeVendor, serializeWrittenVendor, insertVendorRow, updateVendorRow };

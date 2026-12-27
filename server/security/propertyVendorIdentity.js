'use strict';

/**
 * One writer for property vendor licenses: legacy + authenticated ciphertext
 * are born together; the caller has already resolved business authority.
 * The field is not searched or used for dedupe, so no blind index is needed.
 * AAD binds to the globally unique vendor row ID. Transfers create a new ID,
 * decrypt source and re-encrypt, never transplant a ciphertext.
 */
const crypto = require('crypto');
const { encryptValue, decryptValue, keyringStatus } = require('../utils/encryptionKeyring');
const { PROPERTY_VENDOR_STRICT_READ } = require('./propertyVendorReadActivation');

const LICENSE_PAYLOAD_PREFIX = 'property-vendor-license:v1:';
const LICENSE_CONTEXT = Object.freeze({ purpose: 'identity', table: 'property_vendors', column: 'license_number_encrypted' });
const WRITABLE = new Set(['name', 'trade', 'contact_name', 'email', 'phone', 'insurance_expires_on', 'license_number', 'status', 'notes']);

function context(vendorId) {
  if (!vendorId) throw new Error('Vendor license requires a row binding');
  return { ...LICENSE_CONTEXT, rowId: String(vendorId) };
}

function requireExplicitIdentityKeyring(env = process.env) {
  const status = keyringStatus(env);
  const keyId = status.activeKeyIds?.identity;
  if (!status.configured || status.mode !== 'explicit-wrapped' || status.kekSource !== 'OXSTEED_KEK'
      || !keyId || keyId.includes('bootstrap') || (env.ENCRYPTION_KEY &&
        String(env.ENCRYPTION_KEY).trim().toLowerCase() === String(env.OXSTEED_KEK).trim().toLowerCase())) {
    throw new Error('Explicit vendor identity keyring required');
  }
  return keyId;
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

async function insertVendorRow(db, { businessId, actor, fields }, env = process.env) {
  const id = crypto.randomUUID();
  const values = writerFields(id, { license_number: null, ...fields }, env);
  const columns = Object.keys(values);
  const { rows: [row] } = await db.query(
    `INSERT INTO property_vendors(id, business_id, created_by, ${columns.join(',')})
     VALUES($1,$2,$3,${columns.map((_, i) => `$${i + 4}`).join(',')}) RETURNING *`,
    [id, businessId, actor, ...columns.map(k => values[k])]);
  return row;
}

async function updateVendorRow(db, { businessId, vendorId, fields }, env = process.env) {
  // Caller owns a transaction. Lock and verify the prior representation even
  // when a new license is supplied (otherwise a corrupt old cipher is erased).
  const {rows:[prior]} = await db.query('SELECT id, license_number, license_number_encrypted, license_number_present FROM property_vendors WHERE id::text=$1 AND business_id=$2 FOR UPDATE',[String(vendorId),businessId]);
  if (!prior) return undefined;
  decryptVendorLicense(prior, env);
  if (PROPERTY_VENDOR_STRICT_READ) strictVendorLicense(prior, env);
  const values = writerFields(String(vendorId), fields, env);
  const columns = Object.keys(values);
  if (!columns.length) throw new Error('Missing vendor writer fields');
  const { rows: [row] } = await db.query(
    `UPDATE property_vendors SET ${columns.map((k, i) => `${k}=$${i + 3}`).join(',')}, updated_at=NOW()
     WHERE id::text=$1 AND business_id=$2 RETURNING *`,
    [String(vendorId), businessId, ...columns.map(k => values[k])]);
  return row;
}

module.exports = { LICENSE_CONTEXT, LICENSE_PAYLOAD_PREFIX, requireExplicitIdentityKeyring, licenseColumns, decryptVendorLicense, strictVendorLicense, vendorReadProjection, transferLicenseProjection, vendorLicenseForDisplay, vendorLicenseForTransfer, serializeVendor, serializeWrittenVendor, insertVendorRow, updateVendorRow };

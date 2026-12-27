'use strict';

/**
 * One writer for property vendor licenses: legacy + authenticated ciphertext
 * are born together; the caller has already resolved business authority.
 * The field is not searched or used for dedupe, so no blind index is needed.
 * AAD binds to the globally unique vendor row ID. Transfers create a new ID,
 * decrypt source and re-encrypt, never transplant a ciphertext.
 */
const crypto = require('crypto');
const { encryptValue, decryptValue } = require('../utils/encryptionKeyring');

const LICENSE_CONTEXT = Object.freeze({ purpose: 'identity', table: 'property_vendors', column: 'license_number_encrypted' });
const WRITABLE = new Set(['name', 'trade', 'contact_name', 'email', 'phone', 'insurance_expires_on', 'license_number', 'status', 'notes']);

function context(vendorId) {
  if (!vendorId) throw new Error('Vendor license requires a row binding');
  return { ...LICENSE_CONTEXT, rowId: String(vendorId) };
}

function licenseColumns(vendorId, value, env = process.env) {
  if (value === null || value === undefined) return { license_number: null, license_number_encrypted: null };
  if (typeof value !== 'string' || [...value].length > 80) throw new Error('Vendor license is invalid');
  return {
    license_number: value,
    license_number_encrypted: encryptValue(value, context(vendorId), env),
  };
}

function strictRead(env) {
  // Hard OFF by default; activation needs separately reviewed operator
  // coverage proof. Never toggle this in startup or a backfill job.
  return /^(true|1)$/i.test(String(env.PROPERTY_VENDOR_LICENSE_STRICT_READ || '').trim());
}

function decryptVendorLicense(row, env = process.env) {
  if (!row) return null;
  const legacy = row.license_number ?? null;
  if (row.license_number_encrypted != null) {
    if (typeof row.license_number_encrypted !== 'string' || !row.license_number_encrypted.startsWith('v2.')) {
      throw new Error('Vendor license ciphertext is invalid');
    }
    const result = decryptValue(row.license_number_encrypted, context(row.id), env);
    if (Object.hasOwn(row, 'license_number') && result !== legacy) throw new Error('Vendor license representations disagree');
    return result;
  }
  if (legacy !== null && strictRead(env)) throw new Error('Vendor license legacy read is disabled');
  return legacy;
}

function serializeVendor(row, env = process.env) {
  if (!row) return row;
  const { license_number_encrypted, ...rest } = row;
  if (Object.hasOwn(row, 'license_number') || Object.hasOwn(row, 'license_number_encrypted')) {
    rest.license_number = decryptVendorLicense(row, env);
  }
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
  const values = writerFields(String(vendorId), fields, env);
  const columns = Object.keys(values);
  if (!columns.length) throw new Error('Missing vendor writer fields');
  const { rows: [row] } = await db.query(
    `UPDATE property_vendors SET ${columns.map((k, i) => `${k}=$${i + 3}`).join(',')}, updated_at=NOW()
     WHERE id::text=$1 AND business_id=$2 RETURNING *`,
    [String(vendorId), businessId, ...columns.map(k => values[k])]);
  return row;
}

module.exports = { LICENSE_CONTEXT, licenseColumns, decryptVendorLicense, serializeVendor, insertVendorRow, updateVendorRow };

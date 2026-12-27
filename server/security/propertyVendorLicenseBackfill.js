'use strict';

// Dedicated operator-only backfill, not imported by startup or workers.
const { licenseColumns, decryptVendorLicense, strictVendorLicense, requireExplicitIdentityKeyring } = require('./propertyVendorIdentity');
const { classifyCiphertext } = require('../utils/encryptionKeyring');

function bounded(value, fallback, maximum, name) {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(n) || n < 1 || n > maximum) throw new Error(`Invalid ${name}`);
  return n;
}

async function missingCount(db) {
  const { rows } = await db.query(`SELECT COUNT(*)::int AS missing FROM property_vendors
    WHERE license_number_present IS NULL`);
  return rows[0].missing;
}

async function runVendorLicenseBackfill(db, { apply = false, batchSize, maxBatches, env = process.env } = {}) {
  const size = bounded(batchSize, 100, 500, 'batch-size');
  const batches = bounded(maxBatches, 10, 100, 'max-batches');
  const activeKeyId = apply ? requireExplicitIdentityKeyring(env) : null;
  const before = await missingCount(db);
  const report = { mode: apply ? 'apply' : 'dry-run', activeKeyId, keyringMode: apply ? 'explicit-wrapped' : null, before, converted: 0, concurrent: 0, errors: 0, batches: 0, remaining: before };
  if (!apply || !before) return report;
  for (let batch = 0; batch < batches; batch += 1) {
    const { rows } = await db.query(`SELECT id, license_number, license_number_encrypted, license_number_present FROM property_vendors
      WHERE license_number_present IS NULL
      ORDER BY id LIMIT $1`, [size]);
    if (!rows.length) break;
    report.batches += 1;
    let progressed = 0;
    for (const row of rows) {
      try {
        const value = decryptVendorLicense(row, env);
        const present = value !== null;
        const cipher = licenseColumns(row.id, value, env).license_number_encrypted;
        if (classifyCiphertext(cipher).keyId !== activeKeyId) throw new Error('Vendor license generation mismatch');
        // CAS: a concurrent new writer either filled the ciphertext or
        // changed legacy. Neither may be overwritten by this sweep.
        const result = await db.query(`UPDATE property_vendors SET license_number_encrypted=$1, license_number_present=$2
          WHERE id=$3 AND license_number IS NOT DISTINCT FROM $4 AND license_number_encrypted IS NOT DISTINCT FROM $5 AND license_number_present IS NULL`,
        [cipher, present, row.id, row.license_number, row.license_number_encrypted]);
        if (result.rowCount === 1) { report.converted += 1; progressed += 1; }
        else report.concurrent += 1;
      } catch {
        // No value, row ID, key, or raw DB exception escapes this operator report.
        report.errors += 1;
      }
    }
    if (!progressed) break;
  }
  report.remaining = await missingCount(db);
  return report;
}

async function verifyVendorLicenseCoverage(db, { batchSize, maxBatches, env = process.env } = {}) {
  const size = bounded(batchSize, 100, 500, 'batch-size');
  const batches = bounded(maxBatches, 10, 100, 'max-batches');
  const activeKeyId = requireExplicitIdentityKeyring(env);
  const report = { mode: 'verify', activeKeyId, keyringMode: 'explicit-wrapped', checked: 0, missing: 0, invalid: 0, activeGeneration: 0, retiredGeneration: 0, nullLicenses: 0, emptyLicenses: 0, batches: 0, complete: false, zeroCoverageDebt: false };
  let after = null;
  for (let batch = 0; batch < batches; batch += 1) {
    const { rows } = await db.query(`SELECT id, license_number, license_number_encrypted, license_number_present FROM property_vendors
      WHERE ($1::uuid IS NULL OR id > $1::uuid) ORDER BY id LIMIT $2`, [after, size]);
    if (!rows.length) { report.complete = true; break; }
    report.batches += 1;
    for (const row of rows) {
      report.checked += 1;
      if (row.license_number_present == null) report.missing += 1;
      else {
        try {
          const value = strictVendorLicense(row, env);
          if (classifyCiphertext(row.license_number_encrypted).keyId === activeKeyId) report.activeGeneration += 1;
          else report.retiredGeneration += 1;
          if (value === null) report.nullLicenses += 1;
          else if (value === '') report.emptyLicenses += 1;
        } catch { report.invalid += 1; }
      }
    }
    after = rows[rows.length - 1].id;
    if (rows.length < size) { report.complete = true; break; }
  }
  // Do not publish row cursors/ids; an incomplete scan is not cutover proof.
  report.zeroCoverageDebt = report.complete && report.missing === 0 && report.invalid === 0 && report.retiredGeneration === 0 && report.activeGeneration === report.checked;
  return report;
}
module.exports = { runVendorLicenseBackfill, verifyVendorLicenseCoverage };

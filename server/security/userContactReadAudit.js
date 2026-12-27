'use strict';

// Pure integrity check for a reviewed, separately authorized readiness audit.
// Not a sweeper, database reader, proof issuer, activation switch or report
// from production. Callers supply a complete consistent snapshot of active
// records. Never return raw row IDs, key values, ciphertext, index or plaintext.
const { decryptValue } = require('../utils/encryptionKeyring');
const { blindIndex } = require('../utils/blindIndex');
const { normalizeEmail, normalizePhone } = require('./contactFields');

function auditUserContactRows(rows, env = process.env) {
  const counts = {
    activeRows: 0, skippedDeleted: 0, missingPlaintextEmail: 0,
    email: { missingCipherOrIndex: 0, inconsistentNull: 0, corrupt: 0, indexMismatch: 0, plaintextMismatch: 0 },
    phone: { missingCipherOrIndex: 0, inconsistentNull: 0, corrupt: 0, indexMismatch: 0, plaintextMismatch: 0 },
  };
  for (const row of rows) {
    if (row.deleted_at !== null && row.deleted_at !== undefined) { counts.skippedDeleted++; continue; }
    counts.activeRows++;
    for (const [field, normalize] of [['email', normalizeEmail], ['phone', normalizePhone]]) {
      const tally = counts[field];
      const plain = normalize(row[field]);
      const cipher = row[`${field}_encrypted`];
      const index = row[`${field}_blind_index`];
      if (field === 'email' && !plain) counts.missingPlaintextEmail++;
      if (!plain) {
        if (cipher !== null || index !== null) tally.inconsistentNull++;
        continue;
      }
      if (!cipher || !index) { tally.missingCipherOrIndex++; continue; }
      let decoded;
      try {
        if (typeof cipher !== 'string' || !cipher.startsWith('v2.')) throw Error('not v2');
        decoded = decryptValue(cipher, {
          purpose: 'contact', table: 'users', column: `${field}_encrypted`, rowId: row.id,
        }, env);
      } catch (_) { tally.corrupt++; continue; }
      if (decoded !== plain) tally.plaintextMismatch++;
      try {
        if (blindIndex(`contact-${field}`, field, decoded, env) !== index) tally.indexMismatch++;
      } catch (_) { tally.indexMismatch++; }
    }
  }
  return counts;
}

module.exports = { auditUserContactRows };

'use strict';

// Explicit owner-run bounded command. Hard-OFF before DB or storage imports,
// so source merge cannot initiate a scan or change the actual data.
const encryption = require('../security/staffDocumentUploadEncryption');
async function main(args) {
  if (!encryption.STAGE_STAFF_DOCUMENT_ENCRYPTION) throw Object.assign(new Error('disabled'), { code: 'staff_document_encryption_stage_disabled' });
  const [operation, confirmation, afterFlag, afterId, limitFlag, rawLimit] = args;
  const limit = Number(rawLimit);
  if (args.length !== 6 || !['--backfill', '--verify', '--scan-orphan-page'].includes(operation) || confirmation !== '--owner-approved-bounded-run'
    || (operation === '--scan-orphan-page' ? afterFlag !== '--cursor' || !afterId || afterId.length > 4099 :
      afterFlag !== '--after-id' || !/^(0|[1-9][0-9]{0,18})$/.test(afterId)) || limitFlag !== '--limit'
    || !Number.isSafeInteger(limit) || limit < 1 || limit > 10)
    throw Object.assign(new Error('usage'), { code: 'staff_document_encryption_usage' });
  const db = require('../db');
  const storage = require('../utils/storage');
  const { enqueueStorageDeletion, sweepEncryptedStaffShadows } = require('../services/storageCleanupService');
  const { withTransaction } = require('../utils/transaction');
  try {
    const run = operation === '--backfill' ? encryption.backfillBatch : encryption.verifyBatch;
    const result = operation === '--scan-orphan-page'
      ? await sweepEncryptedStaffShadows({ cursor: afterId === 'START' ? null : afterId, limit })
      : await run({ db, transaction: withTransaction, storage, queue: enqueueStorageDeletion, afterId, limit });
    console.log(JSON.stringify({ operation, ...result, activationApproved: false }));
    if (result.failed || result.missing || result.skipped === true) process.exitCode = 1;
  } finally { await db.end(); }
}
if (require.main === module) main(process.argv.slice(2)).catch(error => {
  const code = String(error.code || '');
  console.error(JSON.stringify({ success: false, code: code.startsWith('staff_document_encryption_') ? code : 'staff_document_encryption_failed' }));
  process.exitCode = 1;
});
module.exports = { main };

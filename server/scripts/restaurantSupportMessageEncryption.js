'use strict';

// Owner-only bounded command. Refuses before DB import while hard OFF.
const encryption = require('../security/restaurantSupportMessageEncryption');
async function main(args) {
  if (!encryption.STAGE_RESTAURANT_SUPPORT_MESSAGES) throw Object.assign(new Error('disabled'), { code: 'support_message_encryption_stage_disabled' });
  const [operation, confirmation, cursorFlag, afterId, limitFlag, rawLimit] = args;
  const limit = Number(rawLimit);
  if (args.length !== 6 || !['--backfill','--verify','--rotate'].includes(operation) || confirmation !== '--owner-approved-bounded-run'
    || cursorFlag !== '--after-id' || !/^(0|[1-9][0-9]{0,18})$/.test(afterId) || limitFlag !== '--limit'
    || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw Object.assign(new Error('usage'), { code: 'support_message_encryption_usage' });
  const db = require('../db');
  const { withTransaction } = require('../utils/transaction');
  try {
    const report = await encryption.ownerBatch({ db, transaction: withTransaction, afterId, limit, verify: operation === '--verify', rotate: operation === '--rotate' });
    console.log(JSON.stringify({ operation, ...report, activationApproved: false }));
    if (report.failed || report.missing || report.activeKeyMismatch) process.exitCode = 1;
  } finally { await db.end(); }
}
if (require.main === module) main(process.argv.slice(2)).catch(err => {
  const code = String(err.code || '');
  console.error(JSON.stringify({ success: false, code: code.startsWith('support_message_encryption_') ? code : 'support_message_encryption_failed' }));
  process.exitCode = 1;
});
module.exports = { main };

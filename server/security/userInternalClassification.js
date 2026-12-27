'use strict';

// Explicit maintenance helpers only. Not invoked by application startup,
// requests, existing sweeper or the hard-disabled read gate. A separately
// owner-authorized operation may call bounded backfill and verify a complete
// consistent snapshot; these functions return counts, never contact values.
async function backfillInternalClassificationBatch(client, { batchSize = 100 } = {}) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw Error('Invalid classification batch size');
  const result = await client.query(`WITH pending AS (
    SELECT id FROM users
      WHERE is_internal_contact_domain IS DISTINCT FROM users_internal_system_classification(email)
      ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED
  ) UPDATE users u SET is_internal_contact_domain = users_internal_system_classification(u.email)
    FROM pending WHERE u.id = pending.id`, [batchSize]);
  return { updated: result.rowCount };
}
async function auditInternalClassification(client) {
  const { rows } = await client.query(`SELECT COUNT(*)::bigint AS covered,
      COUNT(*) FILTER (WHERE is_internal_contact_domain IS NULL)::bigint AS unclassified,
      COUNT(*) FILTER (WHERE is_internal_contact_domain IS DISTINCT FROM users_internal_system_classification(email))::bigint AS mismatched
    FROM users`);
  // Retain exact pg bigint decimal strings; never imply an empty read proved
  // anything. Verification is not activation and must be bound to actual DB.
  const row = rows[0];
  if (!row || !['covered', 'unclassified', 'mismatched'].every(key => /^\d+$/.test(String(row[key])))) throw Error('Classification coverage unavailable');
  return { covered: String(row.covered), unclassified: String(row.unclassified), mismatched: String(row.mismatched) };
}
module.exports = { backfillInternalClassificationBatch, auditInternalClassification };

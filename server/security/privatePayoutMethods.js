'use strict';

const { payout, failure } = require('./privateRecords');
const display = require('./legacyPayoutDisplayEncryption');
const displayFlags = require('./legacyPayoutDisplayActivation');

// Read both companions with the owner-scoped method in one snapshot. No
// shadow fields leave this module, including on a create/update response.
async function list(db, userId, { billing = false, ids = null } = {}) {
  try {
    if (!payout.strict || !displayFlags.dualWrite) throw failure();
    const session = payout.begin();
    const keys = display.prepareKeys();
    const { rows } = await db.query(
      `SELECT s.id, s.helper_id, s.method_type, s.status, s.is_primary, s.account_holder_name,
          s.bank_name, s.account_last_four, s.routing_number_last_four, s.account_type,
          s.paypal_email, s.stripe_account_id, s.verified_at, s.created_at, s.updated_at,
          ${payout.projection}, d.method_id AS sidecar_id,
          CASE WHEN octet_length(d.bank_name_encrypted)<=8192 THEN d.bank_name_encrypted END AS bank_name_encrypted,
          CASE WHEN octet_length(d.routing_number_last_four_encrypted)<=8192 THEN d.routing_number_last_four_encrypted END AS routing_number_last_four_encrypted
         FROM public.payout_methods s ${payout.join}
         LEFT JOIN public.payout_method_display_private d ON d.method_id=s.id
        WHERE s.helper_id=$1 AND ($2::uuid[] IS NULL OR s.id=ANY($2::uuid[]))
        ORDER BY s.is_primary DESC, ${billing ? 's.updated_at' : 's.created_at'} DESC`,
      [userId, ids]);
    if (ids && rows.length !== new Set(ids).size) throw failure();
    return { rows: rows.map(row => {
      const bank = display.readDisplay(row, userId, keys);
      const { sidecar_id, bank_name_encrypted, routing_number_last_four_encrypted, ...source } = row;
      return { ...session.read(source, { userId }), ...bank };
    }) };
  } catch { throw failure(); }
}

// History retains the existing method-type/Stripe projections. Never hydrate
// a foreign method through an affiliate program's payout reference.
async function hydrateHistory(db, userId, rows) {
  if (!payout.strict) return;
  const ids = [...new Set(rows.map(row => row.payout_method_id).filter(Boolean))];
  const methods = ids.length ? (await list(db, userId, { ids })).rows : [];
  const byId = new Map(methods.map(method => [method.id, method]));
  for (const row of rows) {
    const method = byId.get(row.payout_method_id);
    if (row.payout_method_id && !method) throw failure();
    for (const field of ['account_holder_name', 'bank_name', 'paypal_email']) {
      row[field] = method?.[field] ?? null;
    }
  }
}

// Verify the row before committing even a status-only update. No primary
// transition or post-commit notification may survive a failed strict read.
async function update(pool, sql, params) {
  const [, userId, makePrimary] = params;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(sql, params);
    const response = result.rows.length
      ? await list(client, userId, { ids: [result.rows[0].id] }) : result;
    // A processor can revoke verification between the initial controller
    // check and the UPDATE. Recheck the locked row before a primary switch.
    if (makePrimary === true && response.rows.length &&
        !['verified', 'active'].includes(response.rows[0].status)) throw failure();
    await client.query('COMMIT');
    return response;
  } catch {
    await client.query('ROLLBACK');
    throw failure();
  } finally { client.release(); }
}

module.exports = { strict: payout.strict, begin: payout.begin, list, hydrateHistory, update };

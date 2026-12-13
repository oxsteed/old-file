'use strict';

// G18R-B2 (D-1952): resolve the admins who may act on a permission in ONE
// query, with the grant predicate inside the SQL. The old shape sampled an
// arbitrary LIMIT 5 of admins and filtered by grant afterwards, so eligible
// admins outside the sample were never notified and ineligible ones inside
// it crowded the queue. Semantics mirror adminAuth.hasGlobalGrant exactly:
// super-admins always qualify; a regular admin needs an active, unrevoked,
// unexpired GLOBAL (region-free) direct grant, or an active delegation grant
// whose grantor still holds the permission (or is a super-admin).
//
// Sweep fix (2026-12-13): the fan-out no longer caps at the 100 oldest
// eligible admins, which silently starved every newer admin. Eligible
// admins are paged internally (keyset on created_at/id, batches of at
// most MAX_FANOUT) until exhausted, so ALL eligible admins are
// returned. A high safety ceiling (MAX_FANOUT_TOTAL) still bounds a
// pathological admin table; hitting it logs a warning and sets
// `truncated`/`totalEligible` on the returned array instead of
// silently dropping the tail. Callers that loop over the result
// send in bounded-concurrency chunks (see the affiliate, enforcement,
// and profile-visibility callers).

const db = require('../db');
const logger = require('../utils/logger');

// Batch (page) size for the internal keyset walk, not a total cap.
const MAX_FANOUT = 100;
// Safety ceiling on total eligible admins returned in one fan-out.
const MAX_FANOUT_TOTAL = 5000;

const ELIGIBLE_WHERE = `
      WHERE u.is_active = TRUE
        AND u.deleted_at IS NULL
        AND (
          u.role = 'super_admin'
          OR (
            u.role = 'admin'
            AND (
              EXISTS (
                SELECT 1 FROM admin_permission_grants g
                 WHERE g.grantee_id = u.id
                   AND g.permissions ? $1
                   AND g.expires_at > NOW()
                   AND g.revoked_at IS NULL
                   AND g.region_id IS NULL
              )
              OR EXISTS (
                SELECT 1
                  FROM delegation_grants d
                  JOIN users grantor ON grantor.id = d.grantor_admin_id
                  LEFT JOIN admin_permission_grants grantor_grant
                    ON grantor_grant.grantee_id = d.grantor_admin_id
                   AND grantor_grant.permissions ? $1
                   AND grantor_grant.expires_at > NOW()
                   AND grantor_grant.revoked_at IS NULL
                   AND grantor_grant.region_id IS NULL
                 WHERE d.grantee_admin_id = u.id
                   AND d.scopes @> ARRAY[$1]::text[]
                   AND d.status = 'active'
                   AND d.expires_at > NOW()
                   AND grantor.is_active = TRUE
                   AND grantor.deleted_at IS NULL
                   AND grantor.role IN ('admin', 'super_admin')
                   AND (grantor.role = 'super_admin' OR grantor_grant.id IS NOT NULL)
              )
            )
          )
        )`;

async function listAdminsWithGlobalGrant(permission, { limit = MAX_FANOUT, runner = db } = {}) {
  // `limit` is the page size of the internal walk (bounded), never a
  // cap on how many eligible admins are returned.
  const pageSize = Math.min(MAX_FANOUT, Math.max(1, Number.parseInt(limit, 10) || MAX_FANOUT));
  const collected = [];
  let cursor = null;
  // Fetch one row past the ceiling so truncation is detected, never
  // guessed: exactly-at-ceiling with nobody left is complete.
  while (collected.length <= MAX_FANOUT_TOTAL) {
    const want = Math.min(pageSize, MAX_FANOUT_TOTAL + 1 - collected.length);
    const params = [permission, want];
    let keyset = '';
    if (cursor) {
      params.push(cursor.created_at, cursor.id);
      keyset = 'AND (u.created_at, u.id) > ($3::timestamptz, $4::uuid)';
    }
    const { rows } = await runner.query(
      `SELECT u.id, u.role, u.created_at
         FROM users u
        ${ELIGIBLE_WHERE}
          ${keyset}
        ORDER BY u.created_at ASC, u.id ASC
        LIMIT $2`,
      params,
    );
    collected.push(...rows);
    if (rows.length < want) break;
    cursor = rows[rows.length - 1];
  }
  const truncated = collected.length > MAX_FANOUT_TOTAL;
  const admins = truncated ? collected.slice(0, MAX_FANOUT_TOTAL) : collected;
  if (truncated) {
    logger.warn('Admin grant fan-out hit the safety ceiling; newest eligible admins were not notified', {
      permission,
      ceiling: MAX_FANOUT_TOTAL,
    });
  }
  // Honest shape without breaking array callers: flags ride on the
  // array; totalEligible is exact only when not truncated (null when
  // the tail was cut, since the full count was never read).
  admins.truncated = truncated;
  admins.totalEligible = truncated ? null : admins.length;
  return admins;
}

module.exports = { listAdminsWithGlobalGrant, MAX_FANOUT, MAX_FANOUT_TOTAL };

'use strict';

// G18R-B2 (D-1952): resolve the admins who may act on a permission in ONE
// query, with the grant predicate inside the SQL. The old shape sampled an
// arbitrary LIMIT 5 of admins and filtered by grant afterwards, so eligible
// admins outside the sample were never notified and ineligible ones inside
// it crowded the queue. Semantics mirror adminAuth.hasGlobalGrant exactly:
// super-admins always qualify; a regular admin needs an active, unrevoked,
// unexpired GLOBAL (region-free) direct grant, or an active delegation grant
// whose grantor still holds the permission (or is a super-admin).

const db = require('../db');

const MAX_FANOUT = 100;

async function listAdminsWithGlobalGrant(permission, { limit = MAX_FANOUT, runner = db } = {}) {
  const bounded = Math.min(MAX_FANOUT, Math.max(1, Number.parseInt(limit, 10) || MAX_FANOUT));
  const { rows } = await runner.query(
    `SELECT u.id, u.role
       FROM users u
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
        )
      ORDER BY u.created_at ASC, u.id ASC
      LIMIT $2`,
    [permission, bounded]
  );
  return rows;
}

module.exports = { listAdminsWithGlobalGrant, MAX_FANOUT };

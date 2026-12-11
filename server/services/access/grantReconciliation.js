'use strict';

/**
 * Grant reconciliation (D-1934).
 *
 * A capability can be granted outside the request flow (admin grant, invite
 * auto-grant, legacy backfill, lender invite, franchise sync). When that
 * happens, an open DRAFT request for the same user, capability and subject
 * key is stale: the applicant already holds the capability, and leaving the
 * draft open makes the inbox render a granted capability as an unsubmitted
 * application with a "Continue" button, and the menu badge counts it as
 * needing attention. This helper withdraws those drafts in the same
 * transaction as the grant insert, with an append-only decision row so the
 * request history explains itself.
 *
 * Scope is drafts only. A submitted, in-review, or needs-information
 * request is left for the reviewer to close: a review in flight must never
 * be silently erased by a parallel grant.
 */

async function withdrawOpenDraftsForGrant(client, { userId, capability, subjectKey = 'self', grantId = null } = {}) {
  if (!client || !userId || !capability) return 0;
  const { rows } = await client.query(
    `SELECT * FROM access_requests
      WHERE applicant_id = $1 AND capability = $2 AND subject_key = $3
        AND status = 'draft'
      ORDER BY id FOR UPDATE`,
    [userId, capability, subjectKey],
  );
  for (const row of rows) {
    // eslint-disable-next-line no-await-in-loop
    await client.query(
      `INSERT INTO access_request_decisions
         (request_id, action, from_status, to_status, request_version, actor_id, actor_type,
          policy_version, evidence_revision, public_reason_code, internal_note)
       VALUES ($1, 'withdraw', 'draft', 'withdrawn', $2, NULL, 'system', $3, $4, 'superseded_by_grant', $5)`,
      [
        row.id,
        row.version + 1,
        row.policy_version,
        row.evidence_revision,
        grantId
          ? `Superseded by grant ${grantId}: the capability was granted, so this draft was closed.`
          : 'Superseded by a grant: the capability was granted, so this draft was closed.',
      ],
    );
    // eslint-disable-next-line no-await-in-loop
    await client.query(
      `UPDATE access_requests
          SET status = 'withdrawn', version = version + 1, updated_at = NOW(),
              assigned_reviewer_id = NULL
        WHERE id = $1`,
      [row.id],
    );
  }
  return rows.length;
}

module.exports = { withdrawOpenDraftsForGrant };

'use strict';

/**
 * Control-state slice 1 (D-1230/D-1233/D-1234): grant minting that happens
 * ONLY after an email is verified.
 *
 * Two entry points, both run inside the caller's verification transaction
 * so the mint is atomic with the verification itself:
 *
 *   - mintVerifiedInviteGrants(client, { userId, email }): called from the
 *     email-verification completion paths (verifyOTP and
 *     verifyRegistrationOTP). Redeems every still-valid
 *     platform_feature_invites row addressed to the verified email and
 *     mints the platform_feature_grants (source 'invite'). An unverified
 *     signup gets nothing: this function never runs before verification,
 *     and expired/revoked/locked invites mint nothing.
 *   - mintInvestorInviteGrants(client, { userId, invitationId, grantedBy }):
 *     called from investor acceptInvitation, whose OTP step already proved
 *     the email. The invite IS the admission (D-1234): the admission flips
 *     to 'approved' and investor.participate + investor.reporting
 *     access_grants are minted, plus an overview-only reporting audience
 *     (the reporting gate requires an audience row, not just the grant).
 *
 * Nothing here moves money or touches a ledger. A minted investor grant
 * still does not open a money or reporting path on its own: the activation
 * resolver holds it as activation_incomplete until identity, authority,
 * eligibility and agreement evidence exists, and the invest controller
 * rechecks per opportunity. The Didit gate (slice 2) and two-admin
 * sign-off (slice 3) layer onto that activation; they do not block the
 * mint (D-1235).
 *
 * Callers invalidate the feature-registry user cache after commit when
 * the returned list is non-empty; invalidating inside the transaction
 * could let a concurrent read re-cache the pre-grant state.
 */

const { grantAccess } = require('./featureAccessService')._internals;
const { withdrawOpenDraftsForGrant } = require('./grantReconciliation');
const accessService = require('./accessService');

const INVESTOR_CAPABILITIES = ['investor.participate', 'investor.reporting'];
const INVITED_AUDIENCE_KEY = 'invited-investor';
const INVITED_AUDIENCE_DATASETS = ['overview'];

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function isMissingRelation(err) {
  return err && (err.code === '42P01' || err.code === '42703');
}

/**
 * Mint platform_feature_grants for every live invite addressed to the
 * verified email and either genuinely unbound or already bound to this
 * exact account. A recycled address cannot inherit an earlier account's
 * invite. The caller's verification transaction owns claim and grant.
 */
async function mintFeatureInviteGrants(client, { userId, email }) {
  const normalized = normalizeEmail(email);
  if (!userId || !normalized) return [];
  let rows;
  try {
    ({ rows } = await client.query(
      `SELECT id, feature_key, created_by FROM platform_feature_invites
        WHERE status = 'sent' AND expires_at > clock_timestamp() AND email = $1
          AND (user_id IS NULL OR user_id = $2)
        ORDER BY id FOR UPDATE`,
      [normalized, userId],
    ));
  } catch (err) {
    // Deployments without the access-control tables yet must never break
    // email verification: there is simply nothing to mint.
    if (isMissingRelation(err)) return [];
    throw err;
  }
  const minted = [];
  for (const invite of rows || []) {
    // eslint-disable-next-line no-await-in-loop
    const claimed = await client.query(
      `UPDATE platform_feature_invites
          SET status = 'redeemed', redeemed_by = $2, redeemed_at = clock_timestamp(),
              user_id = COALESCE(user_id, $2)
        WHERE id = $1 AND status = 'sent' AND expires_at > clock_timestamp()
          AND email = $3 AND (user_id IS NULL OR user_id = $2)
        RETURNING id`,
      [invite.id, userId, normalized],
    );
    // Expiry or a conflicting claim must never materialize a grant. The
    // exact invite row is locked above and the mutation repeats its fence.
    if (!claimed.rows.length) continue;
    if (claimed.rows.length !== 1 || claimed.rows[0].id !== invite.id) throw new Error('Invite claim unavailable');
    // eslint-disable-next-line no-await-in-loop
    const grantId = await grantAccess(client, {
      key: invite.feature_key,
      userId,
      source: 'invite',
      sourceId: invite.id,
      grantedBy: invite.created_by,
    });
    minted.push({ inviteId: invite.id, featureKey: invite.feature_key, grantId });
  }
  return minted;
}

async function mintInvestorGrant(client, { userId, capability, grantedBy }) {
  const { rows } = await client.query(
    `INSERT INTO access_grants
       (user_id, capability, subject_type, subject_id, subject_key, status,
        provenance, provenance_reason, granted_by, granted_at,
        status_changed_at, status_changed_by, status_reason_code, version)
     VALUES ($1, $2, 'self', NULL, 'self', 'active', 'admin', 'investor_invite',
             $3, NOW(), NOW(), $3, 'investor_invite', 1)
     ON CONFLICT (user_id, capability, subject_key) DO UPDATE
       SET status = 'active', provenance = 'admin',
           provenance_reason = 'investor_invite',
           granted_by = EXCLUDED.granted_by, granted_at = NOW(),
           -- G17-B19: a fresh invite mint clears any past expires_at, or
           -- the resolver keeps denying the invited holder.
           expires_at = NULL,
           status_changed_at = NOW(), status_changed_by = EXCLUDED.granted_by,
           status_reason_code = 'investor_invite',
           version = access_grants.version + 1, updated_at = NOW()
     RETURNING id`,
    [userId, capability, grantedBy],
  );
  // D-1934: the invite grant supersedes any open draft for the same
  // capability; without this the draft keeps rendering as an unsubmitted
  // application (and a badge) for a capability the user already holds.
  await withdrawOpenDraftsForGrant(client, { userId, capability, subjectKey: 'self', grantId: rows[0].id });
  return rows[0].id;
}

/**
 * Mint both investor capability grants for an accepted invitation and the
 * overview-only reporting audience the reporting gate requires. Also flips
 * the admission to 'approved': the invite is the admission (D-1234).
 * Idempotent on every leg (grant upsert, audience upsert, admission
 * conditional update), so a retry mints nothing twice.
 */
async function mintInvestorInviteGrants(client, { userId, invitationId, grantedBy }) {
  if (!userId || !invitationId) return [];
  const granted = [];
  for (const capability of INVESTOR_CAPABILITIES) {
    // eslint-disable-next-line no-await-in-loop
    const grantId = await mintInvestorGrant(client, { userId, capability, grantedBy });
    granted.push({ capability, grantId });
    if (capability === 'investor.reporting') {
      // eslint-disable-next-line no-await-in-loop
      const scope = await accessService.resolveInvestorScope(userId, client);
      const { rows: existing } = await client.query(
        'SELECT id FROM investor_reporting_audiences WHERE grant_id = $1',
        [grantId],
      );
      if (!existing.length) {
        // eslint-disable-next-line no-await-in-loop
        await client.query(
          `INSERT INTO investor_reporting_audiences
             (user_id, grant_id, audience_key, datasets, entity_ids, opportunity_ids)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [userId, grantId, INVITED_AUDIENCE_KEY, INVITED_AUDIENCE_DATASETS,
            scope.entityIds, scope.opportunityIds],
        );
        // eslint-disable-next-line no-await-in-loop
        await client.query(
          `INSERT INTO investor_reporting_audience_events
             (user_id, grant_id, kind, datasets, entity_ids, reason_code)
           VALUES ($1, $2, 'granted', $3, $4, 'investor_invite')`,
          [userId, grantId, JSON.stringify(INVITED_AUDIENCE_DATASETS), scope.entityIds],
        );
      } else {
        // Re-activation keeps the reviewer's datasets (never narrows an
        // approved scope) and refreshes only the live position scope.
        // eslint-disable-next-line no-await-in-loop
        await client.query(
          `UPDATE investor_reporting_audiences
              SET status = 'active', revoked_at = NULL,
                  entity_ids = $2, opportunity_ids = $3, updated_at = NOW()
            WHERE grant_id = $1`,
          [grantId, scope.entityIds, scope.opportunityIds],
        );
      }
    }
  }
  await client.query(
    `UPDATE investor_admissions SET status = 'approved', updated_at = NOW()
      WHERE invitation_id = $1 AND status = 'pending_review'`,
    [invitationId],
  );
  await accessService.bumpProjection(client, userId);
  return granted;
}

/**
 * Everything a verified email unlocks: feature invites addressed to the
 * email, plus any investor invitation this user already consumed whose
 * admission is still sitting in pending_review (accepted before this
 * slice minted grants at accept time). Returns the minted feature
 * invites; investor grants are returned under `investor`.
 */
async function mintVerifiedInviteGrants(client, { userId, email }) {
  const feature = await mintFeatureInviteGrants(client, { userId, email });
  const investor = [];
  try {
    const { rows } = await client.query(
      `SELECT a.invitation_id, i.created_by
         FROM investor_admissions a
         JOIN investor_invitations i ON i.id = a.invitation_id
        WHERE a.user_id = $1 AND a.status = 'pending_review'
          AND i.consumed_at IS NOT NULL AND i.revoked_at IS NULL`,
      [userId],
    );
    for (const row of rows || []) {
      // eslint-disable-next-line no-await-in-loop
      const granted = await mintInvestorInviteGrants(client, {
        userId,
        invitationId: row.invitation_id,
        grantedBy: row.created_by,
      });
      investor.push({ invitationId: row.invitation_id, granted });
    }
  } catch (err) {
    if (!isMissingRelation(err)) throw err;
  }
  return { feature, investor };
}

module.exports = {
  INVESTOR_CAPABILITIES,
  INVITED_AUDIENCE_KEY,
  INVITED_AUDIENCE_DATASETS,
  mintFeatureInviteGrants,
  mintInvestorInviteGrants,
  mintVerifiedInviteGrants,
};

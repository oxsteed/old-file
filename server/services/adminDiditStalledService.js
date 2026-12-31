'use strict';

/**
 * G4R-A2 (2026-12-11 Group 4 audit): a Didit identity verification that
 * stalls in pending / in_review was invisible to ops. The helper sees
 * their own status, but the admin surface only had a per-user
 * enforcement toggle, so nobody could see who had been waiting or for
 * how long.
 *
 * This lists verifications that actually started (a Didit session was
 * minted) and are still pending / in_review past a threshold (48 hours
 * by default), oldest first, with the age of the current session.
 *
 * Privacy contract (control-state rule): the response carries a verdict
 * and match summary only. For a stalled verification there is no verdict
 * or match yet, so verdict echoes the pending status and match_summary
 * is null. Document numbers, national IDs, addresses, document images,
 * identity hashes, and session payloads are never selected and the
 * serializer is a whitelist, so a future column cannot leak by accident.
 */

const { adminDiditStalledContactRead: contactRead } = require('../security/userContactRead');
const pool = require('../db');

const DEFAULT_THRESHOLD_HOURS = 48;
const MIN_THRESHOLD_HOURS = 1;
const MAX_THRESHOLD_HOURS = 720;
const MAX_LIMIT = 100;

function clampInt(value, fallback, min, max) {
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(parsed, max));
}

// The age basis is the current session's start: the mint ledger row for
// the user's current session when present, else the verification row
// created for that session, else the user row's last update (legacy
// sessions minted before the ledger existed). Users who never started
// verification (didit_status defaults to 'pending' with no session) are
// not stalled and never appear.
const BASE_FROM = `
  FROM users u
  CROSS JOIN LATERAL (
    SELECT COALESCE(
      (SELECT MAX(m.minted_at) FROM didit_session_mints m
        WHERE m.user_id = u.id AND m.session_id = u.didit_session_id),
      (SELECT MAX(iv.created_at) FROM identity_verifications iv
        WHERE iv.didit_session_id = u.didit_session_id),
      u.updated_at
    ) AS started_at
  ) started
  WHERE u.didit_status IN ('pending', 'in_review')
    AND u.didit_session_id IS NOT NULL
    AND u.deleted_at IS NULL
    AND started.started_at <= NOW() - ($1 || ' hours')::interval`;

function serializeStalled(row, now = new Date()) {
  const startedAt = row.started_at ? new Date(row.started_at) : null;
  const ageHours = startedAt && !Number.isNaN(startedAt.getTime())
    ? Math.max(0, Math.floor((now.getTime() - startedAt.getTime()) / 3600000))
    : null;
  // Whitelist only. Anything else on the row (document data, hashes,
  // session payloads) is dropped here even if a query ever selects it.
  return {
    user_id: row.id,
    email: row.email || null,
    first_name: row.first_name || null,
    last_name: row.last_name || null,
    role: row.role || null,
    didit_status: row.didit_status,
    didit_enforcement_required: Boolean(row.didit_enforcement_required),
    verdict: row.didit_status,
    match_summary: null,
    started_at: startedAt ? startedAt.toISOString() : null,
    age_hours: ageHours,
  };
}

async function listStalledDiditVerifications({
  thresholdHours,
  limit,
  offset,
  queryable = pool,
  now = new Date(),
} = {}) {
  const threshold = clampInt(
    thresholdHours, DEFAULT_THRESHOLD_HOURS, MIN_THRESHOLD_HOURS, MAX_THRESHOLD_HOURS,
  );
  const cappedLimit = clampInt(limit, 50, 1, MAX_LIMIT);
  const cappedOffset = clampInt(offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const { rows } = await queryable.query(
    `SELECT u.id, ${contactRead.project(['email'], 'u')}, u.first_name, u.last_name, u.role,
            u.didit_status, u.didit_enforcement_required,
            started.started_at
       ${BASE_FROM}
      ORDER BY started.started_at ASC${contactRead.encrypted ? ", u.id ASC" : ""}
      LIMIT $2 OFFSET $3`,
    [String(threshold), cappedLimit, cappedOffset],
  );
  const { rows: countRows } = await queryable.query(
    `SELECT COUNT(*)::int AS total ${BASE_FROM}`,
    [String(threshold)],
  );
  return {
    threshold_hours: threshold,
    total: countRows[0]?.total ?? rows.length,
    limit: cappedLimit,
    offset: cappedOffset,
    verifications: rows.map((row) => serializeStalled(contactRead.hydrate(row, ['email']), now)),
  };
}

module.exports = {
  DEFAULT_THRESHOLD_HOURS,
  listStalledDiditVerifications,
  serializeStalled,
};

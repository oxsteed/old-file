'use strict';

/**
 * #71 (D-1563): env pilot lists become ordinary, expiring grants.
 *
 * Each feature with a `pilotEnv` list (LENDER_PILOT_USER_IDS,
 * INVEST_PILOT_USER_IDS) is backfilled at server start: every listed,
 * existing user without a pilot grant for that feature gets one
 * (source 'pilot', expires after PILOT_GRANT_DAYS, default 180). The
 * backfill is idempotent and respects revocation: a user who already had
 * a pilot grant (even a revoked or expired one) is never re-granted, so
 * the admin screens — not the env list — decide from then on. The env
 * list keeps only its break-glass meaning (bypassing an env kill switch).
 */

const pool = require('../../db');
const logger = require('../../utils/logger');
const { FEATURES } = require('./featureCatalog');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pilotGrantDays() {
  const n = Number.parseInt(process.env.PILOT_GRANT_DAYS || '180', 10);
  return Number.isFinite(n) && n > 0 && n <= 730 ? n : 180;
}

function pilotIdsFor(envVar) {
  return [...new Set(String(process.env[envVar] || '').split(',').map((s) => s.trim()).filter((s) => UUID_RE.test(s)))];
}

async function backfillPilotGrants({ db = pool, features = FEATURES } = {}) {
  const results = [];
  for (const def of features) {
    if (!def.pilotEnv) continue;
    const ids = pilotIdsFor(def.pilotEnv);
    if (!ids.length) continue;
    // eslint-disable-next-line no-await-in-loop
    const { rows } = await db.query(
      `INSERT INTO platform_feature_grants (feature_key, user_id, source, expires_at)
       SELECT $1, u.id, 'pilot', NOW() + ($3::int * INTERVAL '1 day')
         FROM users u
        WHERE u.id = ANY($2::uuid[])
          AND EXISTS (SELECT 1 FROM platform_features f WHERE f.key = $1)
          AND NOT EXISTS (
            SELECT 1 FROM platform_feature_grants g
             WHERE g.feature_key = $1 AND g.user_id = u.id AND g.source = 'pilot'
          )
       ON CONFLICT (feature_key, user_id) WHERE revoked_at IS NULL DO NOTHING
       RETURNING user_id`,
      [def.key, ids, pilotGrantDays()],
    );
    results.push({ featureKey: def.key, listed: ids.length, granted: rows.length });
  }
  const granted = results.reduce((n, r) => n + r.granted, 0);
  if (granted) {
    logger.info('[access] pilot list backfilled into expiring grants', { results });
    try {
      require('./featureRegistry').invalidate();
    } catch { /* registry not loaded */ }
  }
  return { results, granted };
}

module.exports = { backfillPilotGrants, pilotIdsFor, pilotGrantDays };

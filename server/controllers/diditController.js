const { withTransaction } = require('../utils/transaction');
const { encrypt, decrypt } = require('../utils/encryption');
const { AppError } = require('../middleware/errorHandler');
// server/controllers/diditController.js
// Didit identity verification: session creation, status and skip.
//
// OxSteed Verify bridge rule (approved spec 2026-12-15 section 17):
// Didit is a bridge, never the permanent rail. The workflow behind
// DIDIT_WORKFLOW_ID must be configured in the Didit console at the
// shortest retention window with face template delete-with-session;
// retention is a workflow setting, not a session-create field, so no
// invented payload field is sent here. Verify reads only the verdict
// for Tier 2 and stores no document data. Replace the bridge when
// Verify reaches accuracy parity on Haitian documents.

const pool = require('../db');
const logger = require('../utils/logger');
const { isPracticeMode } = require('../practice/runtime');

const DIDIT_API_URL = 'https://verification.didit.me/v3/session/';
const { diditAllowUserSkip, isDiditIdentitySatisfied } = require('../utils/diditGate');
// Money-tier routing + encrypted event ledger (2026-12-17/18): one
// routing authority picks base ($0.43) vs Money Tier AML ($0.63);
// money fails closed when DIDIT_MONEY_WORKFLOW_ID is unset.
const {
  resolveRouting, pricingQuote, workflowIdForTier,
  SIGNAL_COLUMNS_SQL, signalsFromRow,
} = require('../services/diditWorkflowRouting');
const { recordVerificationEvent } = require('../services/verificationEventLedger');

// Locked user read plus server-derived money signals and ledger counts,
// in one query so routing can never race the mint it gates.
const DIDIT_USER_ROUTING_SQL = `SELECT didit_status, didit_verified_at, didit_session_id,
    didit_session_payload_ciphertext, identity_verified, id_verified,
    didit_enforcement_required, ${'${SIGNAL_COLUMNS_SQL}'}
  FROM users WHERE id = $1 FOR UPDATE`;

function routingFor(existing, purpose) {
  const routing = resolveRouting({
    purpose,
    signals: signalsFromRow(existing || {}),
    enforcementRequired: Boolean(existing?.didit_enforcement_required),
  });
  const pricing = pricingQuote(routing, {
    priorVerifiedCount: Number(existing?.ledger_verified_count || 0),
  });
  return { ...routing, pricing };
}

function routingBody(routing) {
  return {
    workflowTier: routing.tier,
    verificationPurpose: routing.purpose,
    routingReasons: routing.reasons,
    providerCostMinor: routing.providerCostMinor,
    pricing: routing.pricing,
  };
}

// ── Create a Didit session for a user ────────────────────
// Called by the frontend before launching the Didit SDK.
// Returns a session token and verification URL the SDK needs.
//
// Cost audit 2026-11-04 item 9: two changes. (1) The provider call runs
// OUTSIDE any row-lock transaction: the old code held the users row lock
// across a network call to Didit, stalling every concurrent verification
// read for that user. Now a short locked transaction only reads state,
// the provider call runs lock-free, and a second short locked transaction
// stores the result. (2) Fresh mints are capped per user per rolling 24h
// (DIDIT_DAILY_MINT_CAP, default 10); reuses never count, because only a
// stored fresh mint inserts a didit_session_mints row. The store phase
// re-checks verified/reuse/cap under the lock, so a concurrent mint
// cannot double-store or bust the cap; the loser reuses the winner's
// session and its own provider session is simply never stored.
const DIDIT_DAILY_MINT_CAP = () => {
  const raw = Number.parseInt(process.env.DIDIT_DAILY_MINT_CAP, 10);
  return Number.isFinite(raw) && raw >= 1 ? raw : 10;
};
const DIDIT_TERMINAL_STATUSES = ['failed', 'declined', 'expired', 'abandoned', 'canceled', 'cancelled', 'duplicate', 'skipped'];
// G13-A3-R1 (D-1926): the provider session lifetime. Didit documents 7
// days as the default; the workflow's own expiration setting lives in
// the console and cannot be read from the API, so a session minted
// without a provider-returned expiry is treated as dead 7 days after
// mint. The create response returns `expires_at`; that value is exact
// and wins whenever present.
const DIDIT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
function diditAlreadyVerified(existing) {
  return Boolean(existing && (existing.identity_verified || existing.id_verified || isDiditIdentitySatisfied({
    didit_status: existing.didit_status,
    didit_verified_at: existing.didit_verified_at,
    didit_enforcement_required: true,
  })));
}

function requireDiditPayload(data) {
  const sessionId = typeof data?.session_id === 'string' ? data.session_id.trim() : '';
  const sessionToken = typeof data?.session_token === 'string' ? data.session_token.trim() : '';
  const verificationUrl = typeof data?.url === 'string' ? data.url.trim() : '';
  if (!sessionId || !sessionToken || !/^https:\/\//i.test(verificationUrl)) {
    throw new AppError('Identity verification is temporarily unavailable', 503, 'didit_session_unavailable');
  }
  // G13-A3-R1 (D-1926): the provider returns `expires_at` for the
  // session; keep it when it parses, so the mint can store the exact
  // expiry instead of assuming the default TTL. Absent or unparseable
  // means "no provider expiry" — the mint falls back to the TTL.
  const rawExpiry = typeof data?.expires_at === 'string' ? data.expires_at.trim() : '';
  const expiresAt = rawExpiry && Number.isFinite(Date.parse(rawExpiry))
    ? new Date(rawExpiry).toISOString()
    : null;
  return { sessionId, sessionToken, verificationUrl, ...(expiresAt ? { expiresAt } : {}) };
}
// G13-A3-R1 (D-1926): true when the stored payload carries an expiry
// that has passed. The provider session is dead even though no expiry
// webhook arrived; the caller must mint fresh instead of reusing it.
function diditStoredExpiryPassed(existing, userId) {
  if (!existing?.didit_session_payload_ciphertext) return false;
  try {
    const saved = JSON.parse(decrypt(existing.didit_session_payload_ciphertext, { purpose: 'identity', table: 'users', column: 'didit_session_payload_ciphertext', rowId: userId }));
    const expiry = saved?.expiresAt || saved?.expires_at;
    return Boolean(expiry) && Number.isFinite(Date.parse(expiry)) && Date.parse(expiry) <= Date.now();
  } catch {
    return false;
  }
}
// G13-A3-R1 (D-1926): payloads minted before the expiry was stored carry
// no expiry to check. Their age comes from the mints ledger instead: a
// session older than the provider TTL is dead even without a webhook.
// No mint row means the age cannot be proven here (the backfill
// migration terminalizes those rows); reuse stands.
async function diditLegacySessionExpired(client, userId, sessionId) {
  const { rows } = await client.query(
    `SELECT minted_at FROM didit_session_mints WHERE user_id = $1 AND session_id = $2 ORDER BY minted_at DESC LIMIT 1`,
    [userId, sessionId]
  );
  const mintedAt = rows[0]?.minted_at;
  if (!mintedAt) return false;
  return Date.now() - new Date(mintedAt).getTime() > DIDIT_SESSION_TTL_MS;
}
async function diditReusableSession(client, existing, userId) {
  const saved = diditReusablePayload(existing, userId);
  if (!saved) return null;
  const expiry = saved.expiresAt || saved.expires_at;
  if (!expiry && existing?.didit_session_id
    && await diditLegacySessionExpired(client, userId, existing.didit_session_id)) return null;
  return saved;
}
// Reuse an open session only when its saved payload (URL/token) is
// present. Sessions created before migration 99988, or whose payload
// was cleared (e.g. a skipped status), have no URL to hand back; reusing
// them returned an empty session the client could never open, so a
// fresh session is created instead.
// G13-A3-R1: a stored expiry in the past also refuses reuse — the
// provider session is dead even though no expiry webhook arrived.
function diditReusablePayload(existing, userId) {
  if (!existing?.didit_session_id || !existing.didit_session_payload_ciphertext
    || DIDIT_TERMINAL_STATUSES.includes(String(existing.didit_status).toLowerCase())) return null;
  if (diditStoredExpiryPassed(existing, userId)) return null;
  try {
    const saved = JSON.parse(decrypt(existing.didit_session_payload_ciphertext, { purpose: 'identity', table: 'users', column: 'didit_session_payload_ciphertext', rowId: userId }));
    return (saved && (saved.verificationUrl || saved.verification_url)) ? saved : null;
  } catch {
    return null;
  }
}
function diditReuseBody(existing, saved, routing) {
  return { ...saved, sessionId: existing.didit_session_id, session_id: existing.didit_session_id, reused: true, status: existing.didit_status, ...(routing ? routingBody(routing) : {}) };
}
// A session minted on the base workflow never satisfies a money-tier
// requirement: reuse is refused so the AML workflow actually runs.
// Legacy payloads carry no tier and count as base.
function diditReusableForTier(saved, routing) {
  if (!saved) return null;
  if (routing?.tier === 'money' && saved.workflowTier !== 'money') return null;
  return saved;
}
// Verified on base is not verified for money: a money-tier user with no
// money-tier verified ledger event may mint an AML upgrade session.
function diditVerifiedSatisfies(existing, routing) {
  if (!diditAlreadyVerified(existing)) return false;
  if (routing?.tier !== 'money') return true;
  return Number(existing?.ledger_money_verified_count || 0) > 0;
}
async function diditMintsToday(client, userId) {
  const { rows } = await client.query(
    `SELECT COUNT(*) AS count FROM didit_session_mints WHERE user_id = $1 AND minted_at >= now() - INTERVAL '24 hours'`,
    [userId]
  );
  return Number(rows[0]?.count ?? 0);
}
async function createSession(req, res) {
  try {
    const userId = req.user.id;
    if (isPracticeMode()) {
      await pool.query(
        `UPDATE users
            SET didit_status = 'verified', didit_verified_at = COALESCE(didit_verified_at, NOW()),
                identity_verified = TRUE, identity_verified_at = COALESCE(identity_verified_at, NOW()),
                updated_at = NOW()
          WHERE id = $1`,
        [userId],
      );
      return res.status(409).json({
        error: 'identity_already_verified',
        message: 'Practice identity verification is simulated and already complete.',
        status: 'verified',
        practice: true,
      });
    }
    const purpose = req.body?.purpose || req.body?.verificationPurpose;
    // Phase 1: short locked read. Decides verified / reuse / cap, then
    // releases the lock before any network call.
    const phase1 = await withTransaction(pool, async (client) => {
      const { rows: existingRows } = await client.query(DIDIT_USER_ROUTING_SQL, [userId]);
      const existing = existingRows[0];
      const routing = routingFor(existing, purpose);
      if (diditVerifiedSatisfies(existing, routing)) {
        return { statusCode: 409, body: {
          error: 'identity_already_verified',
          message: 'Identity verification is already approved. A new session is not required.',
          status: 'verified',
        } };
      }
      const saved = diditReusableForTier(
        await diditReusableSession(client, existing, userId), routing);
      if (saved) return { statusCode: 200, body: diditReuseBody(existing, saved, routing) };
      if ((await diditMintsToday(client, userId)) >= DIDIT_DAILY_MINT_CAP()) {
        return { statusCode: 429, body: {
          error: 'didit_daily_mint_cap',
          message: 'Too many new verification sessions created today. Reuse the pending session or try again tomorrow.',
        } };
      }
      return { mint: true, routing, alreadyVerified: diditAlreadyVerified(existing) };
    }, 'didit_session_create');
    if (!phase1.mint) return res.status(phase1.statusCode).json(phase1.body);

    // Guard: if Didit is not configured, tell the client so it can offer a skip
    // path instead of showing a generic 502 error.
    const apiKey = process.env.DIDIT_API_KEY;
    const routing = phase1.routing;
    const workflowId = workflowIdForTier(routing.tier);
    const callbackUrl = process.env.DIDIT_CALLBACK_URL;
    if (!workflowId) {
      // Money tier without its AML workflow configured: fail closed.
      // Minting on the base workflow would silently skip AML.
      logger.error('[Didit] Money-tier session refused: DIDIT_MONEY_WORKFLOW_ID unset', { userId });
      return res.status(503).json({
        error: 'verification_unavailable',
        code: 'didit_money_workflow_unconfigured',
        message: 'Money-tier identity verification is not configured on this server.',
        ...routingBody(routing),
      });
    }
    if (!apiKey) {
      return res.status(503).json({
        error: 'verification_unavailable',
        message: 'Identity verification is not configured on this server.',
      });
    }

    // Provider call: no row lock held.
    const diditResponse = await fetch(DIDIT_API_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({
        workflow_id: workflowId,
        vendor_data: String(userId),
        ...(callbackUrl ? { callback: callbackUrl } : {}),
      }),
    });
    if (!diditResponse.ok) {
      logger.error('Didit API error:', { status: diditResponse.status });
      return res.status(502).json({ error: 'Failed to create Didit session' });
    }
    const diditData = await diditResponse.json();
    const { sessionId, sessionToken, verificationUrl, expiresAt } = requireDiditPayload(diditData);

    // Phase 2: store under the row lock, re-checking everything a
    // concurrent mint may have changed while the provider call ran.
    const result = await withTransaction(pool, async (client) => {
      const { rows: existingRows } = await client.query(DIDIT_USER_ROUTING_SQL, [userId]);
      const existing = existingRows[0];
      if (diditVerifiedSatisfies(existing, routing)) {
        return { statusCode: 409, body: {
          error: 'identity_already_verified',
          message: 'Identity verification is already approved. A new session is not required.',
          status: 'verified',
        } };
      }
      const saved = diditReusableForTier(
        await diditReusableSession(client, existing, userId), routing);
      if (saved) return { statusCode: 200, body: diditReuseBody(existing, saved, routing) };
      if ((await diditMintsToday(client, userId)) >= DIDIT_DAILY_MINT_CAP()) {
        return { statusCode: 429, body: {
          error: 'didit_daily_mint_cap',
          message: 'Too many new verification sessions created today. Reuse the pending session or try again tomorrow.',
        } };
      }
      // G13-A3-R1 (D-1926): store the session expiry with the payload so
      // reuse can refuse a dead session even when the expiry webhook
      // never arrives. The provider value is exact when present; the
      // 7-day default TTL is the fallback.
      const storedExpiresAt = expiresAt || new Date(Date.now() + DIDIT_SESSION_TTL_MS).toISOString();
      // A money-tier upgrade mint must not downgrade an already-verified
      // user to pending (that would lock them out mid-upgrade); the
      // webhook verdict settles the final status.
      const keepVerified = phase1.alreadyVerified || diditAlreadyVerified(existing);
      await client.query(
        `UPDATE users SET didit_session_id = $1,
           didit_status = CASE WHEN $4 THEN didit_status ELSE 'pending' END,
           didit_session_payload_ciphertext=$3 WHERE id = $2`,
        [sessionId, userId, encrypt(JSON.stringify({ verificationUrl, verification_url: verificationUrl, sessionToken, session_token: sessionToken, expiresAt: storedExpiresAt, expires_at: storedExpiresAt, workflowTier: routing.tier, verificationPurpose: routing.purpose }), { purpose: 'identity', table: 'users', column: 'didit_session_payload_ciphertext', rowId: userId }), keepVerified]
      );
      await client.query(`INSERT INTO didit_session_mints(user_id, session_id) VALUES ($1, $2)`, [userId, sessionId]);
      await recordVerificationEvent(client, {
        userId, workflowTier: routing.tier, purpose: routing.purpose,
        result: 'pending', sessionId, pricing: routing.pricing,
        providerCostMinor: routing.providerCostMinor,
        detail: { consentStatus: 'provider_consent_always' },
      });
      return { statusCode: 200, body: {
        sessionId,
        sessionToken,
        verificationUrl,
        session_id: sessionId,
        session_token: sessionToken,
        verification_url: verificationUrl,
        ...routingBody(routing),
      } };
    }, 'didit_session_store');
    return res.status(result.statusCode).json(result.body);
  } catch (err) {
    logger.error('Didit createSession error:', { err: err });
    if (err instanceof AppError && err.code === 'didit_session_unavailable') {
      return res.status(503).json({ error: 'verification_unavailable', code: err.code });
    }
    return res.status(500).json({ error: 'Failed to create verification session' });
  }
}

// ── Didit webhook callback ───────────────────────────────
// F-09: the legacy unmounted handleWebhook (plain HMAC, no timestamp window,
// no event dedupe) was removed. The only Didit webhook handler is
// webhookController.diditWebhook, mounted at /api/webhooks/didit and the
// /api/didit/webhook alias.

async function getStatus(req, res) {
  try {
    const userId = req.user.id;
    const { rows: [user] } = await pool.query(
      `SELECT didit_status, didit_verified_at, didit_session_id, didit_session_payload_ciphertext,
              didit_enforcement_required, ${'${SIGNAL_COLUMNS_SQL}'}
         FROM users WHERE id = $1`,
      [userId]
    );

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // G13-A3-R1 (D-1926): a pending session past its stored expiry reads
    // as expired even when the webhook never arrived, so the panel offers
    // a fresh start instead of polling a dead session. The row itself is
    // left for the next create (which mints fresh) or the backfill.
    const status = user.didit_status === 'pending' && diditStoredExpiryPassed(user, userId)
      ? 'expired'
      : user.didit_status;
    return res.json({
            status,
            hasSession: !!user.didit_session_id,
      verifiedAt: user.didit_verified_at,
      ...routingBody(routingFor(user, req.query?.purpose)),
    });

  } catch (err) {
    logger.error('Didit getStatus error:', { err: err });
    return res.status(500).json({ error: 'Failed to get verification status' });
  }
}

// ── Skip verification ────────────────────────────────────────────────────────
// Sets didit_status = 'skipped' when allowed (see DIDIT_ALLOW_USER_SKIP).
// Per-user didit_enforcement_required=true blocks skip (admin can clear or user must verify).
// Email-unverified accounts may not skip: verify the email first, then skip
// like any verified account. Without this, an unverified account could set
// 'skipped' and the API gate would treat it as identity-satisfied.
async function skipVerification(req, res) {
  try {
    const userId = req.user.id;
    const { rows } = await pool.query(
      `SELECT didit_enforcement_required, didit_status, email_verified FROM users WHERE id = $1`,
      [userId]
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'User not found' });
    if (row.didit_enforcement_required) {
      return res.status(403).json({
        error: 'Identity verification is required for your account and cannot be skipped.',
        code: 'DIDIT_ENFORCEMENT_ACTIVE',
      });
    }
    if (!row.email_verified) {
      return res.status(403).json({
        error: 'Verify your email address before choosing to skip identity verification.',
        code: 'DIDIT_EMAIL_UNVERIFIED',
      });
    }
    if (!diditAllowUserSkip()) {
      return res.status(403).json({
        error: 'Identity verification is required and cannot be skipped.',
        code: 'DIDIT_SKIP_DISABLED',
      });
    }

    await pool.query(
      `UPDATE users SET didit_status = 'skipped', updated_at = NOW() WHERE id = $1`,
      [userId]
    );
    return res.json({ ok: true, status: 'skipped' });
  } catch (err) {
    logger.error('Didit skipVerification error:', { err: err });
    return res.status(500).json({ error: 'Failed to skip verification' });
  }
}

// ── Helpers ──────────────────────────────────────────────
function maskEmail(email) {
  if (!email) return '***';
  const [local, domain] = email.split('@');
  return local.slice(0, 2) + '***@' + domain;
}

module.exports = { createSession, getStatus, skipVerification, requireDiditPayload };

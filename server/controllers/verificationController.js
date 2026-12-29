const { userContactRead: contactRead } = require('../security/userContactRead');
const crypto = require('crypto');
const stripe = require('../practice/stripeClient.js').getStripeClient();
const fetch = require('node-fetch');
const db = require('../db');
const { withTransaction } = require('../utils/transaction');
const { preflightBackgroundIdentity, insertBackgroundCheck, completeBackgroundCheck } = require('../security/backgroundCheckIdentity');
const { isPracticeMode } = require('../practice/runtime');
// Review P3-842: utils/pushNotification never exported sendPush, so every
// completed report crashed the webhook after the DB writes (and Checkr retried).
// (That util was deleted in notifications item 34; web push now goes through
// webPushService.sendToUser.)
const { sendNotification } = require('../services/notificationService');
const { sendEmail } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const { tNotif } = require('../utils/i18n');
const { isIdentityVerified } = require('../services/helperOnboarding');

const CHECKR_API = 'https://api.checkr.com/v1';

function requireIdentitySession(session) {
  const id = typeof session?.id === 'string' ? session.id.trim() : '';
  const url = typeof session?.url === 'string' ? session.url.trim() : '';
  if (!id || !/^https:\/\//i.test(url)) {
    throw new AppError('Identity verification is temporarily unavailable', 503, 'identity_verification_unavailable');
  }
  return { id, url };
}

// === CHECKR BACKGROUND CHECK ===

// Initiate background check
exports.initiateBackgroundCheck = async (req, res, next) => {
  try {
    const userId = req.user.id;
    if (isPracticeMode()) {
      await db.query(
        `UPDATE users
            SET background_check_status = 'passed', background_check_passed = TRUE,
                background_check_passed_at = COALESCE(background_check_passed_at, NOW()),
                background_check_expiry = NOW() + INTERVAL '1 year', updated_at = NOW()
          WHERE id = $1`,
        [userId],
      );
      await db.query(
        `UPDATE helper_profiles SET is_background_checked = TRUE, updated_at = NOW()
          WHERE user_id = $1`,
        [userId],
      );
      return res.json({ status: 'passed', result: 'clear', practice: true });
    }
    const { rows: users } = await db.query(
      `SELECT ${contactRead.encrypted ? 'id, ' + contactRead.project(['email', 'phone']) + ', first_name, last_name' : 'email, first_name, last_name, phone'}, zip_code FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`, [userId]
    );
    const user = contactRead.hydrate(users[0], ['email', 'phone']);

    // Check for existing pending/in-progress check
    const { rows: existing } = await db.query(
      `SELECT id FROM background_checks WHERE user_id = $1 AND status IN ('pending', 'invited', 'in_progress')`, [userId]
    );
    if (existing.length) throw new AppError('Background check already in progress', 400, 'invalid_state');

    // Verify local encryption/index keys before any external side effects.
    preflightBackgroundIdentity();

    // Create Checkr candidate
    const candidateResponse = await fetch(`${CHECKR_API}/candidates`, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${Buffer.from(`${process.env.CHECKR_API_KEY || ''}:`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
      first_name: user.first_name,
      last_name: user.last_name,
      email: user.email,
      phone: user.phone,
      zipcode: user.zip_code,
      }),
    });
    if (!candidateResponse.ok) {
      const text = await candidateResponse.text();
      throw new AppError(`Checkr candidate creation failed: ${text}`, 502, 'external_service_error');
    }
    const candidateRes = await candidateResponse.json();

    // Create invitation (sends Checkr email to candidate)
    const inviteResponse = await fetch(`${CHECKR_API}/invitations`, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${Buffer.from(`${process.env.CHECKR_API_KEY || ''}:`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
      candidate_id: candidateRes.data.id,
      package: 'tasker_standard',
      }),
    });
    if (!inviteResponse.ok) {
      const text = await inviteResponse.text();
      throw new AppError(`Checkr invitation creation failed: ${text}`, 502, 'external_service_error');
    }
    const inviteRes = await inviteResponse.json();

    // Store the row-bound encrypted dual representations.
    await insertBackgroundCheck(db, { userId, candidateId: candidateRes.data.id, invitationId: inviteRes.data.id });

    await db.query(
      `UPDATE users SET background_check_status = 'pending' WHERE id = $1`, [userId]
    );

    const rendered = renderOxSteedEmail({
      language: user.preferred_language,
      title: 'Your background check is underway',
      intro: "Results typically arrive in 1-3 business days. We'll notify you when it's complete.",
    });
    await sendEmail({
      to: user.email,
      subject: 'Background check in progress',
      language: user.preferred_language,
      html: rendered.html,
      text: 'Your background check is underway. Results typically arrive in 1-3 business days.'
    });

    res.json({ status: 'invited', message: 'Background check initiated. Check your email.' });
  } catch (err) {
    next(err);
  }
};

// Checkr webhook handler
exports.checkrWebhook = async (req, res, next) => {
  try {
    const secret = process.env.CHECKR_WEBHOOK_SECRET;
    if (!secret) {
      logger.error('CHECKR_WEBHOOK_SECRET is not configured');
      throw new AppError('Webhook secret not configured', 500, 'processing_error');
    }

    const incomingSignature = req.headers['x-checkr-signature'];
    if (!incomingSignature) {
      throw new AppError('Missing signature', 400, 'invalid_format');
    }

    const rawBody = req.body; // Buffer from express.raw()
    const computed = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    const computedBuf = Buffer.from(computed, 'utf8');
    const incomingBuf = Buffer.from(incomingSignature, 'utf8');
    if (computedBuf.length !== incomingBuf.length || !crypto.timingSafeEqual(computedBuf, incomingBuf)) {
      throw new AppError('Invalid signature', 401, 'no_auth');
    }

    const envelope = JSON.parse(rawBody.toString());
    const { type, data } = envelope;
    const report = data?.object || {};
    const eventId = envelope.id || envelope.event_id || report.id;
    const createdRaw = envelope.created_at || envelope.timestamp || report.created_at;
    const createdMs = Number.isFinite(Number(createdRaw))
      ? (Number(createdRaw) > 1e12 ? Number(createdRaw) : Number(createdRaw) * 1000)
      : Date.parse(String(createdRaw || ''));
    if (!eventId || !Number.isFinite(createdMs)) {
      throw new AppError('Webhook event envelope is incomplete', 400, 'invalid_format');
    }
    if (Math.abs(Date.now() - createdMs) > 24 * 60 * 60 * 1000) {
      throw new AppError('Webhook event is stale', 400, 'stale_webhook');
    }
    // A receipt must not commit before the authenticated row mutation and
    // synced status writes. Otherwise a crypto/DB failure permanently makes
    // the next delivery look like a processed duplicate.
    const outcome = await withTransaction(db, async client => {
      const receipt = await client.query(
        `INSERT INTO webhook_event_receipts (provider, event_id, event_type, object_type, object_id, event_created, status)
         VALUES ('checkr', $1, $2, 'report', $3, $4, 'processing')
         ON CONFLICT (provider, event_id) DO NOTHING
         RETURNING id`,
        [String(eventId), String(type || 'unknown'), report.id ? String(report.id) : null, Math.floor(createdMs / 1000)]
      );
      if (!receipt.rows.length) return { duplicate: true };

      let notification = null;
      if (type === 'report.completed') {
        const reportId = report.id;
        const candidateId = report.candidate_id;
        const result = report.adjudication || report.status;

        // Preserve P3-5-F08 exact candidate scope and watermark ordering.
        const { rows } = await completeBackgroundCheck(client, {
          candidateId, reportId, result: result === 'clear' ? 'clear' : 'consider',
          eventCreated: new Date(createdMs),
        });
        if (rows.length) {
          const userId = rows[0].user_id;
          const passed = result === 'clear';
          // P2-7-F11: keep both existing user status projections in sync.
          await client.query(
            `UPDATE users SET background_check_status = $1, background_check_passed = $3,
               background_check_passed_at = NOW(),
               background_check_expiry = NOW() + INTERVAL '1 year' WHERE id = $2`,
            [passed ? 'passed' : 'failed', userId, passed]
          );
          // Preserve the existing optional helper projection behavior without
          // leaving a failed SQL statement to abort the enclosing transaction.
          await client.query('SAVEPOINT background_helper_projection');
          try {
            await client.query(
              `UPDATE helper_profiles SET is_background_checked = $2 WHERE user_id = $1`, [userId, passed]
            );
          } catch {
            await client.query('ROLLBACK TO SAVEPOINT background_helper_projection');
          }
          await client.query('RELEASE SAVEPOINT background_helper_projection');
          if (passed) {
            await client.query(
              `INSERT INTO badges (user_id, type, label, expires_at)
               VALUES ($1, 'background_clear', 'Background Check Cleared', NOW() + INTERVAL '1 year')
               ON CONFLICT DO NOTHING`, [userId]
            );
          }
          const { rows: langRows } = await client.query(
            'SELECT preferred_language FROM users WHERE id = $1', [userId]
          );
          const userLang = langRows[0]?.preferred_language || 'en';
          const notificationType = passed ? 'background_check_passed' : 'background_check_failed';
          const localized = tNotif(notificationType, userLang);
          notification = {
            userId, passed, title: localized.title, body: localized.body,
            action_url: passed ? '/helper-dashboard' : '/settings',
            idempotencyKey: `checkr-report:${reportId}`,
          };
        }
      }
      await client.query(
        `UPDATE webhook_event_receipts SET status = 'processed', processed_at = NOW(), last_seen_at = NOW()
         WHERE provider = 'checkr' AND event_id = $1`, [String(eventId)]
      );
      return { notification };
    }, 'checkr_webhook');
    if (outcome.duplicate) return res.json({ received: true, duplicate: true });
    if (outcome.notification) await sendNotification({
      userId: outcome.notification.userId,
      type: outcome.notification.passed ? 'background_check_passed' : 'background_check_failed',
      title: outcome.notification.title,
      body: outcome.notification.body,
      action_url: outcome.notification.action_url,
      idempotencyKey: outcome.notification.idempotencyKey,
    });

    res.json({ received: true });
  } catch (err) {
    next(err);
  }
};

// Get background check status
exports.getBackgroundCheckStatus = async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT status, result, completed_at, expires_at FROM background_checks
       WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [req.user.id]
    );
    res.json({ backgroundCheck: rows[0] || null });
  } catch (err) {
    next(err);
  }
};

// === STRIPE IDENTITY VERIFICATION ===

// Create identity verification session
exports.createIdentitySession = async (req, res, next) => {
  try {
    const userId = req.user.id;

    if (isPracticeMode()) {
      await db.query(
        `UPDATE users
            SET identity_verified = TRUE,
                identity_verified_at = COALESCE(identity_verified_at, NOW()),
                didit_status = 'verified', didit_verified_at = COALESCE(didit_verified_at, NOW()),
                updated_at = NOW()
          WHERE id = $1`,
        [userId],
      );
      await db.query(
        `UPDATE helper_profiles SET is_identity_verified = TRUE, updated_at = NOW()
          WHERE user_id = $1`,
        [userId],
      );
      const returnUrl = new URL('/settings?identity=complete&practice=1', process.env.CLIENT_URL || process.env.APP_URL);
      return res.json({
        url: returnUrl.toString(),
        sessionId: `practice_${crypto.randomUUID()}`,
        status: 'verified',
        practice: true,
      });
    }
    if (!stripe) return next(new AppError('Identity verification is temporarily unavailable', 503, 'identity_verification_unavailable'));

    const session = await stripe.identity.verificationSessions.create({
      type: 'document',
      metadata: { userId: userId.toString() },
      options: {
        document: { require_matching_selfie: true },
      },
      return_url: `${process.env.APP_URL}/settings?identity=complete`,
    });

    const identitySession = requireIdentitySession(session);

    await db.query(
      `INSERT INTO identity_verifications (user_id, stripe_verification_session_id, status)
       VALUES ($1, $2, 'requires_input')
       ON CONFLICT (stripe_verification_session_id) DO NOTHING`,
      [userId, identitySession.id]
    );

    res.json({ url: identitySession.url, sessionId: identitySession.id });
  } catch (err) {
    logger.error('Stripe identity session creation failed', {
      userId: req.user?.id,
      type: err?.type,
      code: err?.code,
      message: err?.message,
    });

    if (err instanceof AppError && err.code === 'identity_verification_unavailable') {
      return next(err);
    }

    const rawMessage = `${err?.message || ''} ${err?.raw?.message || ''}`.toLowerCase();
    const missingPermission =
      rawMessage.includes('rak_identity_product_write') ||
      rawMessage.includes('does not have the required permissions') ||
      rawMessage.includes('identity verification');

    if (missingPermission) {
      return next(
        new AppError(
          'Identity verification is temporarily unavailable through this legacy endpoint. Please use the OxSteed verification flow instead.',
          503,
          'verification_unavailable'
        )
      );
    }

    next(err);
  }
};

// Stripe Identity webhook handler
exports.identityWebhook = async (req, res, next) => {
  try {
    const secret = process.env.STRIPE_IDENTITY_WEBHOOK_SECRET;
    if (!secret) {
      logger.error('STRIPE_IDENTITY_WEBHOOK_SECRET is not configured');
      throw new AppError('Webhook secret not configured', 500, 'processing_error');
    }

    const sig = req.headers['stripe-signature'];
    if (!sig) {
      throw new AppError('Missing signature', 400, 'invalid_format');
    }

    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, sig, secret);
    } catch (err) {
      logger.error('Stripe signature verification failed:', { err: err.message });
      throw new AppError('Webhook signature verification failed', 400, 'invalid_format');
    }

    const { type, data } = event;
    const eventId = event.id ? String(event.id) : null;
    let receiptId = null;
    // Per-session watermark (P3-5-F10): Stripe delivers events per session in
    // no guaranteed order. last_event_created_at records the newest event
    // applied; older events are ignored so an out-of-order requires_input
    // can never overwrite a newer verified state (or vice versa).
    const created = Number.isFinite(Number(event.created)) ? Number(event.created) : null;
    const eventCreatedTs = created ? new Date(created * 1000) : null;
    if (eventId) {
      const receipt = await db.query(
        `INSERT INTO webhook_event_receipts (provider, event_id, event_type, object_type, object_id, event_created, status)
         VALUES ('stripe_identity', $1, $2, 'verification_session', $3, $4, 'processing')
         ON CONFLICT (provider, event_id) DO NOTHING
         RETURNING id`,
        [eventId, String(type || 'unknown'), data?.object?.id ? String(data.object.id) : null, created]
      );
      if (!receipt.rows.length) return res.json({ received: true, duplicate: true });
      receiptId = receipt.rows[0]?.id || null;
    }

    if (type === 'identity.verification_session.verified') {
      const sessionId = data.object.id;
      const verifiedName = data.object.verified_outputs?.first_name + ' ' + data.object.verified_outputs?.last_name;

      const { rows: transitioned } = await db.query(
        `UPDATE identity_verifications
            SET status = 'verified', verified_name = $1, updated_at = NOW(),
                last_event_created_at = CASE WHEN $3::timestamptz IS NULL THEN last_event_created_at
                                            ELSE GREATEST(COALESCE(last_event_created_at, to_timestamp(0)), $3::timestamptz) END
          WHERE stripe_verification_session_id = $2
            AND (last_event_created_at IS NULL OR $3::timestamptz IS NULL OR last_event_created_at <= $3::timestamptz)
          RETURNING user_id`,
        [verifiedName, sessionId, eventCreatedTs]
      );
      // Audit H-1: Stripe Identity is recorded on identity_verifications
      // only. Didit is the sole identity provider for helper work
      // eligibility, so this webhook must not write users.id_verified,
      // users.identity_verified, users.didit_status or
      // helper_profiles.is_identity_verified.
      if (transitioned.length) {
        logger.info('[StripeIdentity] session verified; helper eligibility still requires Didit', {
          userId: transitioned[0].user_id,
        });
      }
    }

    if (type === 'identity.verification_session.requires_input') {
      const sessionId = data.object.id;
      const lastError = data.object.last_error?.reason || 'Verification requires additional input';
      await db.query(
        `UPDATE identity_verifications
            SET status = 'requires_input', last_error = $1, updated_at = NOW(),
                last_event_created_at = CASE WHEN $3::timestamptz IS NULL THEN last_event_created_at
                                            ELSE GREATEST(COALESCE(last_event_created_at, to_timestamp(0)), $3::timestamptz) END
          WHERE stripe_verification_session_id = $2
            AND (last_event_created_at IS NULL OR $3::timestamptz IS NULL OR last_event_created_at <= $3::timestamptz)`,
        [lastError, sessionId, eventCreatedTs]
      );
    }

    if (receiptId) {
      await db.query(
        `UPDATE webhook_event_receipts SET status = 'processed', processed_at = NOW(), last_seen_at = NOW()
         WHERE id = $1`,
        [receiptId]
      );
    }

    res.json({ received: true });
  } catch (err) {
    next(err);
  }
};

// Get identity verification status
// Item 153 / H-1: `verified` is derived from the same fact activation.js
// uses (a verified Didit check), never from the Stripe identity_verifications
// table, so a Stripe-only result reads as unverified. The Stripe row is
// still returned as `identity` for its detail (name, error).
exports.getIdentityStatus = async (req, res, next) => {
  try {
    const [{ rows: stripeRows }, { rows: userRows }] = await Promise.all([
      db.query(
        `SELECT status, verified_name, last_error, created_at FROM identity_verifications
         WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [req.user.id]
      ),
      db.query(
        `SELECT didit_status FROM users WHERE id = $1`,
        [req.user.id]
      ),
    ]);
    const stripe = stripeRows[0] || null;
    const user = userRows[0] || {};
    const verified = isIdentityVerified(user);
    const diditStatus = String(user.didit_status || '').toLowerCase();
    const source = verified ? 'didit' : null;
    const submitted = verified || ['pending', 'in_review'].includes(diditStatus);
    res.json({ identity: stripe, verified, submitted, source, didit_status: user.didit_status || null });
  } catch (err) {
    next(err);
  }
};

// === BADGE SYSTEM ===

function isUuid(v) {
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

exports.getUserBadges = async (req, res, next) => {
  try {
    const userId = req.params.userId || req.user?.id;
    // Sentry OXSTEED-BACKEND-3A: /badges/:userId is unauthenticated and the
    // param reached the uuid-typed query unvalidated, so /badges/undefined
    // (a client interpolating an undefined id) threw Postgres 22P02 and
    // 500'd. Reject anything that is not a UUID before the query runs.
    if (!isUuid(userId)) return res.status(400).json({ error: 'Invalid user id.' });
    const { rows } = await db.query(
      `SELECT type, label, earned_at, expires_at FROM badges
       WHERE user_id = $1 AND active = TRUE AND (expires_at IS NULL OR expires_at > NOW())`,
      [userId]
    );
    res.json({ badges: rows });
  } catch (err) {
    next(err);
  }
};

// Recalculate and award badges based on user stats
exports.recalculateBadges = async (userId) => {
  const { rows: users } = await db.query(
    `SELECT
       referrals_count AS jobs_completed,
       community_score,
       subscription_status,
       background_check_status,
       identity_verified,
       COALESCE(tier, membership_tier, 'free') AS tier
     FROM users
     WHERE id = $1`,
    [userId]
  );
  if (!users.length) return;
  const user = users[0];

  // Verified badge: active subscription + background check passed
  if (user.subscription_status === 'active' && user.background_check_status === 'passed') {
    await db.query(
      `INSERT INTO badges (user_id, type, label) VALUES ($1, 'verified', 'Verified Helper')
       ON CONFLICT DO NOTHING`, [userId]
    );
  }

  // Pro badge: tier2_pro subscription
  if (user.tier === 'tier2_pro') {
    await db.query(
      `INSERT INTO badges (user_id, type, label) VALUES ($1, 'pro', 'Pro Helper')
       ON CONFLICT DO NOTHING`, [userId]
    );
  }

  // Reliable badge: 10+ jobs, 4.0+ score
  if (user.jobs_completed >= 10 && parseFloat(user.community_score) >= 4.0) {
    await db.query(
      `INSERT INTO badges (user_id, type, label) VALUES ($1, 'reliable', 'Reliable')
       ON CONFLICT DO NOTHING`, [userId]
    );
  }

  // Top Helper badge: 25+ jobs, 4.5+ score
  if (user.jobs_completed >= 25 && parseFloat(user.community_score) >= 4.5) {
    await db.query(
      `INSERT INTO badges (user_id, type, label) VALUES ($1, 'top_helper', 'Top Helper')
       ON CONFLICT DO NOTHING`, [userId]
    );
  }
};

exports._requireIdentitySession = requireIdentitySession;

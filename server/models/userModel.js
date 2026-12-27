const { userContactRead: contactRead, authUserProjection } = require('../security/userContactRead');
const { contactWrite } = require('../security/userContactWriteMode');
const db      = require('../db');
const bcrypt = require('bcrypt');
const { ROLES } = require('../constants/roles');
const { TERMS_CONFIG } = require('../constants/termsConfig');
const { hashIP } = require('../utils/encryption');
const { issueBearerToken, bearerTokenCandidates } = require('../security/bearerTokens');
const { generateUserId, userContactColumns } = require('../security/contactFields');

const { withTransaction } = require('../utils/transaction');

// Strict contact validation happens inside the mutating SQL transaction so
// a corrupt returned contact cannot consume a token or commit a reset.
const contactMutation = (operation) => contactRead.encrypted
  ? withTransaction(db, operation, 'user_contact_model_mutation')
  : operation(db);

const SALT_ROUNDS = 12;

// ─── Hash Helpers ─────────────────────────────────────────────
const hashPassword = (plain) => bcrypt.hash(plain, SALT_ROUNDS);
// hashIP imported from encryption.js - normalizes ::ffff: IPv6-mapped IPv4 before hashing (L-40)

// ─── Find by ID ───────────────────────────────────────────────
// Returns safe user fields - never includes password_hash, reset tokens,
// or email verification tokens (M-42)
exports.findById = async (id) => {
  const { rows } = await db.query(
    `SELECT
       u.id, ${contactRead.project(['email'], 'u')}, u.first_name, u.last_name, ${contactRead.project(['phone'], 'u')},
       u.role, u.is_active, u.is_banned, u.is_verified,
       u.email_verified, u.onboarding_status, u.onboarding_completed,
       u.contact_completed, u.profile_completed, u.tier_selected,
       u.w9_completed, u.terms_accepted, u.membership_tier,
       u.city, u.state, u.zip_code,
       u.subscription_status, u.display_name_preference,
       u.profile_photo_url, u.bio,
       u.created_at, u.updated_at, u.last_login_at,
       u.didit_status, u.didit_verified_at,
       u.trial_started_at, u.trial_ends_at,
       hp.tier,
       hp.bio_short,
       hp.avg_rating,
       hp.completed_jobs_count,
       hp.is_background_checked,
       hp.stripe_account_id,
       hp.stripe_charges_enabled,
       hp.stripe_payouts_enabled,
       ca.stripe_account_id AS connect_stripe_account_id,
       ca.charges_enabled AS connect_charges_enabled,
       ca.payouts_enabled AS connect_payouts_enabled,
       ca.onboarding_complete AS connect_onboarding_complete,
       hp.service_city,
       hp.service_state,
       hp.service_radius_miles,
       p.slug  AS plan_slug,
       p.name  AS plan_name,
       s.status AS subscription_status_detail,
       s.current_period_end
     FROM users u
     LEFT JOIN helper_profiles hp ON hp.user_id = u.id
     LEFT JOIN connect_accounts ca ON ca.user_id = u.id
     LEFT JOIN subscriptions s
       ON s.user_id = u.id AND s.status IN ('active','trialing','past_due')
     LEFT JOIN plans p ON p.id = s.plan_id
     WHERE u.id = $1
       AND u.deleted_at IS NULL`,
    [id]
  );
  return contactRead.hydrate(rows[0], ['email', 'phone']) ?? null;
};

// ─── Find by Email (auth-only) ────────────────────────────────
// Returns the full user row including password_hash.
// ONLY use this in authentication flows (login, password reset).
// For all other uses, call findByEmailSafe() which excludes credentials (M-43).
exports.findByEmail = async (email) => {
  const lookup = contactRead.emailLookup(email, { legacyLower: true, legacyLowerValue: true });
  const { rows } = await db.query(
    `SELECT ${contactRead.encrypted ? authUserProjection() + ', password_hash, login_locked_until, failed_login_attempts, totp_enabled' : '*'} FROM users
     WHERE ${lookup.where}
       AND deleted_at IS NULL`,
    lookup.params
  );
  return contactRead.hydrate(rows[0], ['email', 'phone'], { matchedEmail: email }) ?? null;
};

// ─── Find by Email (safe, non-auth) ──────────────────────────
// Excludes password_hash, reset tokens, and verification tokens.
exports.findByEmailSafe = async (email) => {
  const lookup = contactRead.emailLookup(email, { legacyLower: true, legacyLowerValue: true });
  const { rows } = await db.query(
    `SELECT id, ${contactRead.project(['email'])}, first_name, last_name, ${contactRead.project(['phone'])}, role,
            is_active, is_banned, is_verified, email_verified,
            onboarding_status, subscription_status, profile_photo_url,
            city, state, zip_code, created_at, updated_at
     FROM users
     WHERE ${lookup.where}
       AND deleted_at IS NULL`,
    lookup.params
  );
  return contactRead.hydrate(rows[0], ['email', 'phone'], { matchedEmail: email }) ?? null;
};

// ─── Find by Username ─────────────────────────────────────────
// Returns only safe fields - excludes credentials (M-44)
exports.findByUsername = async (username) => {
  const { rows } = await db.query(
    `SELECT id, ${contactRead.project(['email'])}, first_name, last_name, ${contactRead.project(['phone'])}, role,
            is_active, is_banned, is_verified, email_verified,
            onboarding_status, subscription_status, profile_photo_url,
            city, state, zip_code, created_at, updated_at
     FROM users
     WHERE LOWER(username) = LOWER($1)
       AND deleted_at IS NULL`,
    [username]
  );
  return contactRead.hydrate(rows[0], ['email', 'phone']) ?? null;
};

// ─── Create User ──────────────────────────────────────────────
exports.create = async ({
  email,
  password,
  firstName,
  lastName,
  role    = ROLES.CUSTOMER,
  phone   = null,
  ip      = null,
  userAgent = null,
  language  = 'en',
}) => {
  // Validate role - cannot self-assign admin roles
  const allowedSelfRoles = [
    ROLES.CUSTOMER,
    ROLES.HELPER_FREE,
  ];
  if (!allowedSelfRoles.includes(role)) {
    throw new Error('Invalid role for self-registration.');
  }

  const passwordHash = await hashPassword(password);
  const ipHash       = hashIP(ip);
  const { token: verifyToken, stored: storedVerifyToken } = issueBearerToken();
  const verifyExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24h
  // D-3100: plaintext, ciphertext and blind indexes from one helper.
  const contact = userContactColumns(generateUserId(), { email, phone: phone ?? null });

  const { rows } = await db.query(
    contactWrite.choose(`INSERT INTO users (
       email, password_hash, first_name, last_name,
       role, phone, last_known_ip_hash,
       preferred_language,
       email_verify_token, email_verify_expires,
       email_blind_index, phone_blind_index,
       id, email_encrypted, phone_encrypted
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     RETURNING id, ${contactRead.project(['email'])}, first_name, last_name,
               role, created_at, email_verified`, `INSERT INTO users (
       is_internal_contact_domain, password_hash, first_name, last_name,
       role, contact_phone_us_shape, last_known_ip_hash,
       preferred_language,
       email_verify_token, email_verify_expires,
       email_blind_index, phone_blind_index,
       id, email_encrypted, phone_encrypted
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     RETURNING id, ${contactRead.project(['email'])}, first_name, last_name,
               role, created_at, email_verified`),
    [
      contactWrite.value(contact, 'email'),
      passwordHash,
      firstName.trim(),
      lastName.trim(),
      role,
      contactWrite.value(contact, 'phone'),
      ipHash,
      language,
      storedVerifyToken,
      verifyExpiry,
      contact.email_blind_index,
      contact.phone_blind_index,
      contact.id,
      contact.email_encrypted,
      contact.phone_encrypted,
    ]
  );

  const user = contactRead.hydrate(rows[0], ['email']);

  // Record T&C consent
  await exports.recordConsent({
    userId:       user.id,
    consentType:  'terms_of_service',
    version:      TERMS_CONFIG.terms_of_service.version,
    ip,
    userAgent,
  });

  await exports.recordConsent({
    userId:       user.id,
    consentType:  'privacy_policy',
    version:      TERMS_CONFIG.privacy_policy.version,
    ip,
    userAgent,
  });

  // Create helper profile if role is helper
  if (role === ROLES.HELPER_FREE) {
    await db.query(
      `INSERT INTO helper_profiles (user_id, tier)
       VALUES ($1, 'free')`,
      [user.id]
    );
  }

  return { user, verifyToken };
};

// ─── Verify Password ──────────────────────────────────────────
exports.verifyPassword = async (plain, hash) => {
  return bcrypt.compare(plain, hash);
};

// ─── Verify Email ─────────────────────────────────────────────
exports.verifyEmail = async (token) => {
  return contactMutation(async (client) => {
    const { rows } = await client.query(
    `UPDATE users
     SET email_verified       = true,
         email_verify_token   = NULL,
         email_verify_expires = NULL,
         updated_at           = now()
     WHERE email_verify_token   = ANY($1::text[])
       AND email_verify_expires > now()
       AND email_verified       = false
     RETURNING id, ${contactRead.project(['email'])}, first_name, role`,
    [bearerTokenCandidates(token)]
  );
  return contactRead.hydrate(rows[0], ['email']) ?? null;
  });
};

// ─── Update Subscription Status ───────────────────────────────
exports.updateSubscriptionStatus = async (userId, status) => {
  await db.query(
    `UPDATE users
     SET subscription_status = $1, updated_at = now()
     WHERE id = $2`,
    [status, userId]
  );
};

// ─── Upgrade Helper Tier ──────────────────────────────────────
exports.upgradeHelperTier = async (userId, tier) => {
  const validTiers = ['free', 'pro', 'broker'];
  if (!validTiers.includes(tier)) {
    throw new Error(`Invalid tier: ${tier}`);
  }

  // Map tier to role
  const tierRoleMap = {
    free:   ROLES.HELPER_FREE,
    pro:    ROLES.HELPER_PRO,
    broker: ROLES.HELPER_BROKER,
  };

  await db.query(
    `UPDATE users
     SET role = $1, updated_at = now()
     WHERE id = $2`,
    [tierRoleMap[tier], userId]
  );

  await db.query(
    `UPDATE helper_profiles
     SET tier = $1, updated_at = now()
     WHERE user_id = $2`,
    [tier, userId]
  );
};

// ─── Record Consent ───────────────────────────────────────────
exports.recordConsent = async ({
  userId,
  consentType,
  version,
  ip       = null,
  userAgent = null,
  contentVersion = null,
}) => {
  if (consentType === 'privacy_policy' && !contentVersion) {
    const { rows } = await db.query(`SELECT policy_version FROM activity_tracking_rollout
      WHERE id=1 AND legal_review_ref IS NOT NULL AND translations_reviewed
      AND state='effective' AND effective_at<=NOW()`);
    contentVersion = rows[0]?.policy_version || require('../constants/termsConfig').TERMS_CONFIG.privacy_policy.contentVersion;
  }
  await db.query(
    `INSERT INTO user_consents
       (user_id, consent_type, version, ip_hash, user_agent, content_version)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, consentType, version, hashIP(ip), userAgent, contentVersion]
  );
};

// ─── Soft Delete ──────────────────────────────────────────────
exports.softDelete = async (userId) => {
  await db.query(
    `UPDATE users
     SET deleted_at = now(),
         is_active  = false,
         email      = CONCAT('deleted_', id, '@oxsteed.invalid'),
         email_encrypted = NULL,
         email_blind_index = NULL,
         phone      = NULL,
         phone_number = NULL,
         phone_encrypted = NULL,
         phone_blind_index = NULL,
         updated_at = now()
     WHERE id = $1`,
    [userId]
  );
};

// ─── Update Last Login ────────────────────────────────────────
exports.touchLastLogin = async (userId, ip) => {
  await db.query(
    `UPDATE users
     SET last_login_at     = now(),
         last_known_ip_hash = $1,
         updated_at         = now()
     WHERE id = $2`,
    [hashIP(ip), userId]
  );
};

// ─── Password Reset ───────────────────────────────────────────
exports.setResetToken = async (email) => {
  const lookup = contactRead.emailLookup(email, { legacyLower: true, legacyLowerValue: true, param: 3 });
  const { token, stored: tokenHash } = issueBearerToken(); // D-2640: hash at rest only
  const expires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

  return contactMutation(async (client) => {
    const { rows } = await client.query(
    `UPDATE users
     SET reset_token         = $1,
         reset_token_expires = $2,
         updated_at          = now()
     WHERE ${lookup.where}
       AND deleted_at IS NULL
     RETURNING id, ${contactRead.project(['email'])}, first_name`,
    [tokenHash, expires, ...lookup.params]
  );

  return rows[0] ? { user: contactRead.hydrate(rows[0], ['email'], { matchedEmail: email }), token } : null;
  });
};

exports.resetPassword = async (token, newPassword) => {
  const hash = await hashPassword(newPassword);
  const tokenCandidates = bearerTokenCandidates(String(token), { legacyPlaintext: false }); // D-2640 dual-read

  return contactMutation(async (client) => {
    const { rows } = await client.query(
    `UPDATE users
     SET password_hash       = $1,
         reset_token         = NULL,
         reset_token_expires = NULL,
         updated_at          = now()
     WHERE reset_token         = ANY($2::text[])
       AND reset_token_expires > now()
     RETURNING id, ${contactRead.project(['email'])}, first_name`,
    [hash, tokenCandidates]
  );

  return contactRead.hydrate(rows[0], ['email']) ?? null;
  });
};

// ─── Feature flag check ───────────────────────────────────────
exports.getFeatureFlag = async (key) => {
  const { rows } = await db.query(
    `SELECT is_enabled FROM feature_flags WHERE key = $1`,
    [key]
  );
  return rows[0]?.is_enabled ?? false;
};

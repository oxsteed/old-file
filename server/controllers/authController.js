const { insertLoginAgreement } = require('../security/loginAgreementIpEncryption');
// Phase 2 - Auth controller (3-step registration, login, OTP, refresh, logout)
// + Customer Registration Flow (3-step)
// + 2FA (TOTP) support on login
// OxSteed v2
const { writeLastLoginIp } = require('../security/lastLoginIpEncryption');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const pendingAddressActivation=require('../security/pendingRegistrationAddressActivation');
const pendingAddress=require('../security/pendingRegistrationAddressEncryption');
const { withTransaction } = require('../utils/transaction');
const { maskEmail } = require('../utils/directQuote'); // Dec 2 audit batch (B6): never log a full email address
const { absoluteUrl } = require('../utils/publicSiteUrl'); // Dec 2 audit batch (A4): email links go through absoluteUrl
const jwt = require('jsonwebtoken');
const { authenticator } = require('@otplib/v12-adapter');
const pool = require('../db');
const { userIdEq } = require('../utils/schemaProbe');
const { generateTokens } = require('../middleware/auth');
const { tryVerifyAccessToken } = require('../utils/accessToken');
const { sendOTPEmail, sendPasswordResetEmail } = require('../utils/email');
const { sendOTPSMS } = require('../utils/sms');
const { TERMS_CONFIG } = require('../constants/termsConfig');
const { encrypt, decrypt, hashIP } = require('../utils/encryption');
const { getEffectiveTier, isTrialActive, trialDaysLeft, trialDefaults } = require('../utils/trial');
const { validate, rules } = require('../utils/validate');
const countriesUtil = require('../utils/countries');
const { isSignupPasswordValid } = require('../utils/signupValidation');
const logger = require('../utils/logger');
const supportChatThreads = require('../services/supportChatThreads');
const tokenRevocationService = require('../services/tokenRevocationService');
const { invalidateToken: invalidateCsrfToken, invalidateSessionToken: invalidateSessionCsrfToken, issueSessionCsrf } = require('../middleware/csrf');
const { AppError } = require('../middleware/errorHandler');
const { assertRegistrationsOpen } = require('../middleware/maintenanceGate'); // Review P3-7-F07
const { grantFreeTrialToUser } = require('./templateController');
const { checkAndAlertNewLogin } = require('../services/loginAlertService');
const { claimGuestQuoteRequestsForUser } = require('../services/quoteRequestClaim'); // Review P1-4-F01
const { claimGuestApplications } = require('../services/careers/applications'); // Dec 1 audit batch A5: claim guest career applications on verified registration / login
const { invalidateGuestHistoryAccessCodesForEmail } = require('../services/guestProfileChatVerification');
const { logSecurityEvent, extractRequestDetails } = require('../services/auditLoggerService');
const { assertLoginAgreement, recordLoginAgreement } = require('../services/loginAgreementService'); // Review P1-1-F05
const { consumeTotpCounter } = require('../services/totpReplayGuard'); // Domain 6 #7
const modeRoleUtil = require('../utils/modeRole');
const accessFlags = require('../services/access/flags');
const signupIntent = require('../services/access/signupIntent');
const accessModeGate = require('../services/access/modeGate');
const { readDeviceFingerprint } = require('../utils/deviceFingerprint'); // Review P2-6-F12
const { normalizeStoredPublicUrl } = require('../utils/storage');
const { issueBearerToken, bearerTokenCandidates, isStoredBearerHash } = require('../security/bearerTokens');
const { blindIndex } = require('../utils/blindIndex');
const { generateUserId, userContactColumns } = require('../security/contactFields');
const { finishUserContactSuccessorWrite } = require('../security/userContactSuccessor');
const { afterStreetWrite } = require('../security/userProfileStreetEncryption');
const { NORMALIZERS: contactNormalizers } = require('../utils/blindIndex');
const { verificationStaffAuthorized, recheckVerificationResend } = require('../security/verificationResendDelivery');
const usersOtpPurpose = require('../security/usersOtpPurpose');
const { recheckRecoveryDelivery } = require('../security/recoveryDeliveryRecheck');
const { userContactRead: contactRead, primarySessionContactRead: sessionContactRead, recoveryContactRead, verificationResendContactRead, authUserProjection, selfProfileContactRead, selfProfileUserProjection } = require('../security/userContactRead');
const { liftExpiredSuspension } = require('../utils/suspension');
const { isPracticeMode } = require('../practice/runtime');
const {
  isValidReferralLinkCode,
  resolveReferralLink,
  recordReferralAttribution,
} = require('../services/affiliateReferralLinks'); // Group 15 Slice 6b (D-822)
const SALT_ROUNDS = 12;
const TERMS_IP_HASH_MAX_LEN = 45;
const JWT_SECRET = process.env.JWT_SECRET;
const SUPPORTED_LANGUAGE_CODES = new Set(['en', 'es', 'fr', 'ht', 'ar']);

// Pentest fix: email OTP codes were stored as unsalted SHA-256 of a 6-digit
// code, trivially brute-forceable offline after any database read. Hash
// them with HMAC under a server secret instead, so a leaked hash alone
// reveals nothing. OTP_HMAC_SECRET allows key separation; it falls back to
// JWT_SECRET so no new deployment variable is required. NOTE: codes issued
// before this change (unsalted hashes, 10-15 minute expiry) stop verifying
// after deploy; affected users simply request a fresh code.
const OTP_HMAC_SECRET = process.env.OTP_HMAC_SECRET || JWT_SECRET;
function hashOtp(otp) {
  return crypto.createHmac('sha256', OTP_HMAC_SECRET).update(String(otp)).digest('hex');
}

// ── Existing-email decoy registration tokens (Nov 16, PR #797 Track E) ──
// Root cause of the test2 live dead end: startRegistration used to answer an
// already-registered email with a random token that matches no pending row.
// The client then called accept-terms with it and got 404 registration_expired
// ("Your registration has expired...") before any code step existed, and every
// retry repeated the same dead end because start issued a fresh useless token
// each time. The fix is a SIGNED decoy: the token is the HMAC of the email
// under OTP_HMAC_SECRET in a 30-minute bucket, so it is a uniform 64 hex
// characters, indistinguishable from a real random token to anyone without
// the server secret (the step-1 enumeration oracle stays closed: the start
// response shape is unchanged). accept-terms / verify-otp / resend-otp
// recognise a decoy (with the email the client sends) and answer 409
// email_already_registered instead of the false 404, so the user gets the
// "already registered, sign in" guidance. A decoy can only be issued by the
// server for an email that exists, and it grants nothing: no pending row, no
// code is ever sent for it. Stale decoys decay to 404 like stale real tokens
// because only the current and previous bucket verify.
const DECOY_REGISTRATION_TOKEN_TTL_MS = 30 * 60 * 1000;
function decoyRegistrationBucket(whenMs) {
  return Math.floor(whenMs / DECOY_REGISTRATION_TOKEN_TTL_MS);
}
function issueDecoyRegistrationToken(email) {
  const bucket = decoyRegistrationBucket(Date.now());
  return crypto.createHmac('sha256', OTP_HMAC_SECRET)
    .update(`registration-decoy:${email}:${bucket}`).digest('hex');
}
function isDecoyRegistrationToken(token, email) {
  if (typeof token !== 'string' || typeof email !== 'string') return false;
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || token.length !== 64 || !/^[0-9a-f]{64}$/.test(token)) return false;
  let presented;
  try { presented = Buffer.from(token, 'hex'); } catch { return false; }
  const nowBucket = decoyRegistrationBucket(Date.now());
  for (const bucket of [nowBucket, nowBucket - 1]) {
    const expected = crypto.createHmac('sha256', OTP_HMAC_SECRET)
      .update(`registration-decoy:${normalizedEmail}:${bucket}`).digest();
    if (presented.length === expected.length && crypto.timingSafeEqual(presented, expected)) return true;
  }
  return false;
}
function decoyRegistrationResponse(res) {
  return res.status(409).json({ error: 'This email is already registered. Sign in instead.', code: 'email_already_registered' });
}

// H10: minimum interval between OTP sends for the same account (users and
// pending_registrations). Stops OTP email/SMS bombing via re-request.
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

function registrationMetadata(pending, sentAt, otpExpires) {
  const sent = sentAt || pending.otp_last_sent_at;
  return {
    registrationExpiresAt: pending.expires_at || null,
    otpExpiresAt: otpExpires || pending.otp_expires_at || null,
    resendAvailableAt: sent ? new Date(new Date(sent).getTime() + OTP_RESEND_COOLDOWN_MS).toISOString() : null,
  };
}

// D-2427: one atomic failure bump for every pending-registration OTP
// path (verify, resume). Concurrent wrong guesses cannot overwrite each
// other's count, an active lock is never extended or cleared by a racing
// failure, and attempts survive resends (see resend paths below).
async function bumpPendingOtpFailure(token) {
  // Internal callers may already hold the stored form (resume reads the
  // row by email); match it exactly instead of through candidates,
  // which refuse stored-shaped presented values by design (D-2640).
  const candidates = isStoredBearerHash(token) ? [token] : bearerTokenCandidates(token);
  const { rows } = await pool.query(
    `UPDATE pending_registrations SET
        otp_attempts = COALESCE(otp_attempts, 0) + 1,
        otp_locked_until = CASE
          WHEN COALESCE(otp_attempts, 0) + 1 >= 3 THEN NOW() + interval '1 hour'
          ELSE otp_locked_until
        END
      WHERE token = ANY($1::text[])
        AND (otp_locked_until IS NULL OR otp_locked_until <= NOW())
      RETURNING otp_attempts, otp_locked_until`,
    [candidates],
  );
  return rows[0] || null;
}

function registrationLockResponse(res, until, error = 'Account locked') {
  return res.status(429).json({ error, code: 'otp_locked', lockoutUntil: until,
    retryAfterMs: Math.max(0, new Date(until).getTime() - Date.now()) });
}

function normalizedRegistrationRegion(country, value) {
  const regions = countriesUtil.getRegions(country);
  const codeBased = Array.isArray(regions) && regions.every(region => /^[A-Z]{2,3}$/.test(region));
  return codeBased ? String(value || '').trim().toUpperCase() : String(value || '').trim();
}

// ── H8d: refresh-token cookie transport ──────────────────────────────────────
// Web clients receive the refresh token as an httpOnly + Secure + SameSite
// cookie so XSS cannot steal it out of localStorage. Native/mobile and
// pre-existing clients keep working: the JSON body still carries the token
// and /auth/refresh + /auth/logout accept it from the body OR the cookie.
// SameSite=Lax is the CSRF defense for the cookie path (cross-site POSTs do
// not carry it); the explicit Authorization: Bearer header flow is untouched.
// Cookie names/options live in utils/authCookies (shared with passkey,
// internal-access and registration controllers).
const { recordSessionContext } = require('../utils/sessionContext');
const { insertSession, setIssuedSessionCookies } = require('../utils/sessionIssuance');
// B6 (D-1013): admin sessions are 12h absolute, never extended by
// remember-me, and refused at refresh after 30 idle minutes.
const {
  isAdminRole,
  adminRefreshWindowMs,
  adminIdleTimeoutMinutes,
  checkAdminSessionAllowlist,
} = require('../utils/adminSessionPolicy');

// Refuse login/refresh for an admin whose request does not match their
// optional session allow-list. Empty list = no restriction.
async function assertAdminSessionAllowed(user, req) {
  if (!isAdminRole(user.role)) return;
  const check = await checkAdminSessionAllowlist(pool, user.id, req);
  if (!check.allowed) {
    throw new AppError('This session is not allowed from this network or device.', 401, 'session_allowlist_mismatch');
  }
}
const {
  REFRESH_COOKIE_NAME,
  clearRefreshTokenCookie,
  isCookieSecure,
  bodyTokens,
} = require('../utils/authCookies');

function parseCookies(req) {
  const header = req.headers?.cookie;
  const out = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      out[name] = part.slice(idx + 1).trim();
    }
  }
  return out;
}

// Refresh token source: explicit body value first (native/mobile + existing
// web sessions), httpOnly cookie second (current web sessions).
async function currentSessionIdFromRequest(req) {
  const token = getRefreshTokenFromRequest(req);
  if (!token) return null;
  const hashed = crypto.createHash('sha256').update(token).digest('hex');
  const { rows } = await pool.query(
    'SELECT id FROM sessions WHERE refresh_token = $1 AND user_id = $2 AND is_valid = true AND is_revoked = false',
    [hashed, req.user.id]
  );
  return rows[0]?.id || null;
}

// G-28: identify the calling session for a mode switch so only it is
// revoked. Prefer the access token's sid (parseAuthIdentity sets req.csrfSid
// from it; it matches sessions.csrf_sid), fall back to the refresh token
// the way changePassword already does. Returns null when the caller cannot
// be identified: the switch then revokes nothing rather than every session.
// Other devices keep their sessions and pick up the new role/mode at
// refresh; security revocations (password change, compromise) still revoke
// all sessions through their own paths.
async function currentSessionForModeSwitch(req) {
  const columns = 'id, remember_me, absolute_expires_at, created_at';
  if (req.csrfSid) {
    const { rows } = await pool.query(
      `SELECT ${columns} FROM sessions WHERE user_id = $1 AND csrf_sid = $2 AND is_valid = true ORDER BY created_at DESC LIMIT 1`,
      [req.user.id, req.csrfSid],
    );
    if (rows[0]) return rows[0];
  }
  const token = getRefreshTokenFromRequest(req);
  if (!token) return null;
  const hashed = crypto.createHash('sha256').update(token).digest('hex');
  const { rows } = await pool.query(
    `SELECT ${columns} FROM sessions WHERE refresh_token = $1 AND user_id = $2 ORDER BY is_valid DESC, created_at DESC LIMIT 1`,
    [hashed, req.user.id],
  );
  return rows[0] || null;
}

async function currentSessionIdForModeSwitch(req) {
  return (await currentSessionForModeSwitch(req))?.id || null;
}

// D-2760: a mode/profile re-mint continues the same session family: the
// remember-me window and the absolute deadline carry over instead of
// resetting to 7 days / a fresh 90-day cap on every switch.
function familyContinuity(sessionRow) {
  if (!sessionRow) return {};
  let absoluteExpiresAt = sessionRow.absolute_expires_at || null;
  if (!absoluteExpiresAt && sessionRow.created_at) {
    const started = new Date(sessionRow.created_at).getTime();
    if (!Number.isNaN(started)) {
      absoluteExpiresAt = new Date(started + sessionAbsoluteMaxDays() * 86400000).toISOString();
    }
  }
  return { rememberMe: sessionRow.remember_me === true, absoluteExpiresAt };
}

function getRefreshTokenFromRequest(req) {
  return req.body?.refreshToken || parseCookies(req)[REFRESH_COOKIE_NAME] || null;
}

// Modes a user may self-select when signing up through the unified /join flow.
// Mirrors the CHECK constraint on pending_registrations.default_mode (mig 270).
const SELF_SELECTABLE_MODES = Object.freeze([
  'customer',
  'helper',
  'logistics',
  'business_owner',
  'restaurant_customer',
  'restaurant_owner',
  'restaurant_manager',
  'restaurant_staff',
  'restaurant_runner',
  'consultant',
  'tool_owner',
  'franchise_applicant',
  'life_only',
]);

// Modes that imply users.role='helper' at the DB level so existing
// role-based RBAC keeps working. Everything else maps to 'customer'.
const MODES_REQUIRING_HELPER_ROLE = new Set([
  'helper',
  'business_owner',
  'restaurant_owner',
  'restaurant_manager',
  'restaurant_staff',
  'restaurant_runner',
  'consultant',
  'tool_owner',
]);

function normalizeDefaultMode(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim().toLowerCase();
  // Investor access is private and invite-only. Treat the old mode as an
  // omitted customer preference so stale links cannot create authority.
  if (s === 'investor') return null;
  return SELF_SELECTABLE_MODES.includes(s) ? s : null;
}

function resolveRequestLanguage(req, fallback = 'en') {
  const candidate =
    req?.body?.language ||
    req?.headers?.['x-preferred-language'] ||
    req?.headers?.['accept-language'] ||
    '';

  const parsed = String(candidate || '')
    .split(',')[0]
    .trim()
    .split('-')[0]
    .toLowerCase();

  return SUPPORTED_LANGUAGE_CODES.has(parsed) ? parsed : fallback;
}

function normalizeSupportedLanguage(raw, fallback = undefined) {
  const parsed = String(raw || '')
    .split(',')[0]
    .trim()
    .split(/[-_]/)[0]
    .toLowerCase();

  return SUPPORTED_LANGUAGE_CODES.has(parsed) ? parsed : fallback;
}

function formatAuthUser(user) {
  if (!user) return null;

      // Compute virtual onboarding_step from existing columns
    // Order matters: check from most-complete to least-complete
    let onboarding_step = 'registered';
    if (user.onboarding_completed || user.onboarding_status === 'onboarding_complete') {
      onboarding_step = 'active';
    } else if (user.w9_completed || user.terms_accepted) {
      onboarding_step = 'tax_complete';
    } else if (user.tier_selected) {
      onboarding_step = 'plan_selected';
    } else if (user.profile_completed) {
      onboarding_step = 'profile_complete';
    } else if (user.email_verified) {
      onboarding_step = 'email_verified';
    }

  return {
    id:                    user.id,
    first_name:            user.first_name,
    last_name:             user.last_name,
    email:                 user.email,
    phone:                 user.phone,
    bio:                   user.bio || null,
    profile_photo_url:     normalizeStoredPublicUrl(user.profile_photo_url || null),
    role:                  user.role,
    email_verified:        !!user.email_verified,
    is_verified:           !!user.is_verified,
    onboarding_status:     user.onboarding_status,
    onboarding_completed:  !!user.onboarding_completed,
    onboarding_step:       onboarding_step,
    contact_completed:     !!user.contact_completed,
    profile_completed:     !!user.profile_completed,
    tier_selected:         !!user.tier_selected,
    w9_completed:          !!user.w9_completed,
    terms_accepted:        !!user.terms_accepted,
    tier:                  user.tier || 'free',
    subscription_status:   user.subscription_status || 'none',
    membership_tier:       user.membership_tier,
    effective_tier:        getEffectiveTier(user),
    is_trial_active:       isTrialActive(user),
    trial_days_left:       trialDaysLeft(user),
    trial_ends_at:         user.trial_ends_at || null,
    didit_status:          user.didit_status || 'pending',
    didit_verified_at:     user.didit_verified_at || null,
    didit_enforcement_required: !!user.didit_enforcement_required,
    preferred_language:    user.preferred_language || 'en',
    id_verified:           !!user.id_verified,
    background_check_passed: !!user.background_check_passed,
    city:                  user.city,
    state:                 user.state,
    zip_code:              user.zip_code,
    address_line1:         user.address_line1 || null,
    address_line2:         user.address_line2 || null,
    country:               user.country || 'US',
    // D-1709: whether users.country is the user's own (migration 908) or
    // the 'US' default (migration 117). Clients prefill a country default
    // only when this is true; an unconfirmed 'US' must read as unknown.
    country_confirmed:     !!user.country_confirmed,
    display_name_preference: user.display_name_preference || 'first_name',
    business_name:         user.business_name || null,
    is_listed:             user.is_listed !== undefined ? !!user.is_listed : true,
    allow_guest_contact:   user.allow_guest_contact !== undefined ? !!user.allow_guest_contact : true,
    allow_booking:         user.allow_booking !== undefined ? !!user.allow_booking : true,
    allow_scheduling:      user.allow_scheduling !== undefined ? !!user.allow_scheduling : true,
    allow_live_chat:       user.allow_live_chat !== undefined ? !!user.allow_live_chat : true,
    stripe_account_id:     user.stripe_account_id || user.connect_stripe_account_id || null,
    stripe_charges_enabled: user.stripe_charges_enabled !== undefined
      ? !!user.stripe_charges_enabled
      : !!user.connect_charges_enabled,
    stripe_payouts_enabled: user.stripe_payouts_enabled !== undefined
      ? !!user.stripe_payouts_enabled
      : !!user.connect_payouts_enabled,
    stripe_connect_ready:  user.stripe_connect_ready !== undefined
      ? !!user.stripe_connect_ready
      : !!user.connect_charges_enabled,
    stripe_connect_onboarded: user.stripe_connect_onboarded !== undefined
      ? !!user.stripe_connect_onboarded
      : !!user.connect_onboarding_complete,
    default_mode:          user.default_mode || null,
    logistics_role:        user.logistics_role || null,
    internal_access_route: user.internal_access_route || null,
  };
}

// LOGIN - Updated to support 2FA
async function login(req, res, next) {
  try {
    const { email, password, rememberMe, termsAgreed, agreementName, operatingMode, defaultMode, default_mode } = req.body;
    const requestedOperatingModeRaw = operatingMode ?? defaultMode ?? default_mode;
    const requestedOperatingMode = normalizeDefaultMode(requestedOperatingModeRaw);
    if (requestedOperatingModeRaw !== undefined && requestedOperatingModeRaw !== null && requestedOperatingMode === null) {
      throw new AppError(
        'Invalid operating mode',
        400,
        'invalid_mode',
        { operatingMode: `Must be one of: ${SELF_SELECTABLE_MODES.join(', ')}` },
      );
    }

    const errs = validate(req.body, {
      email:    [rules.required, rules.email],
      password: [rules.required],
    });
    if (errs) {
      throw new AppError('Validation failed', 400, 'validation_failed', errs);
    }

    const normalizedEmail = String(email).trim().toLowerCase();

    const precheckLookup = sessionContactRead.emailLookup(normalizedEmail);
    const preCheckUser = await pool.query(`SELECT role FROM users WHERE ${precheckLookup.where}`, precheckLookup.params);
    const isAdminUser = preCheckUser.rows.length > 0 && ['admin', 'super_admin'].includes(preCheckUser.rows[0].role);

    const loginLookup = sessionContactRead.emailLookup(normalizedEmail, { alias: 'u', legacyDual: true });
    const { rows } = await pool.query(
      `SELECT u.id, u.first_name, u.last_name, ${sessionContactRead.project(['email', 'phone'], 'u')}, u.password_hash, u.role, u.is_active,
              u.email_verified, u.is_verified,
              COALESCE(u.is_suspended, FALSE) AS is_suspended,
              u.suspended_until,
              u.onboarding_status, u.onboarding_completed,
              u.contact_completed, u.profile_completed,
              u.tier_selected, u.w9_completed, u.terms_accepted,
              u.tier, u.membership_tier, u.subscription_status,
              u.id_verified, u.background_check_passed,
              u.city, u.state, u.zip_code, u.totp_enabled,
              u.country, u.country_confirmed,
              u.trial_started_at, u.trial_ends_at, u.didit_status, u.didit_verified_at,
              u.default_mode,
              u.failed_login_attempts, u.login_locked_until,
              COALESCE(u.didit_enforcement_required, FALSE) AS didit_enforcement_required,
              ca.stripe_account_id AS connect_stripe_account_id,
              ca.charges_enabled AS connect_charges_enabled,
              ca.payouts_enabled AS connect_payouts_enabled,
              ca.onboarding_complete AS connect_onboarding_complete
       FROM users u
       LEFT JOIN connect_accounts ca ON ca.user_id = u.id
      WHERE ${loginLookup.where} AND u.deleted_at IS NULL`,
      loginLookup.params
    );
    if (!rows[0]) {
      throw new AppError('Invalid email or password', 401, 'auth_failed');
    }

    let user = sessionContactRead.hydrate(rows[0], ['email', 'phone'], { matchedEmail: normalizedEmail });
    // Pentest fix: a distinct 403 for deactivated accounts let an
    // unauthenticated caller confirm an account exists and is deactivated.
    // Return the same generic 401 as for an unknown email or wrong
    // password. The 429 lockout below is kept: lockout behavior is
    // standard and does not identify the account state.
    if (user.is_suspended && user.suspended_until && new Date(user.suspended_until) <= new Date()) {
      try {
        await liftExpiredSuspension(pool, user);
      } catch (err) {
        logger.error('Expired login suspension lift failed', { userId: user.id, error: err.message });
        throw new AppError('Authentication temporarily unavailable', 503, 'suspension_state_unavailable');
      }
    }
    if (!user.is_active) {
      throw new AppError('Invalid email or password', 401, 'auth_failed');
    }

    // H10: per-account lockout. The IP-based authLimiter alone cannot stop
    // credential guessing spread across IPs.
    if (user.login_locked_until && new Date(user.login_locked_until) > new Date()) {
      throw new AppError(
        'Too many failed login attempts. Please try again later.',
        429, 'account_locked'
      );
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      // H10: per-email failed-attempt counter with escalating lockout.
      // Non-fatal: a counter write failure must not mask the 401.
      try {
        const attempts = (user.failed_login_attempts || 0) + 1;
        let lockMs = 0;
        if (attempts >= 15)      lockMs = 60 * 60 * 1000;
        else if (attempts >= 10) lockMs = 15 * 60 * 1000;
        else if (attempts >= 5)  lockMs = 5 * 60 * 1000;
        const lockUntil = lockMs ? new Date(Date.now() + lockMs) : null;
        await pool.query(
          'UPDATE users SET failed_login_attempts = $1, login_locked_until = $2 WHERE id = $3',
          [attempts, lockUntil, user.id]
        );
        if (lockUntil) {
          throw new AppError(
            'Too many failed login attempts. Please try again later.',
            429, 'account_locked'
          );
        }
      } catch (lockErr) {
        if (lockErr instanceof AppError) throw lockErr;
        logger.warn('Failed to record failed login attempt', { userId: user.id, error: lockErr.message });
      }
      throw new AppError('Invalid email or password', 401, 'auth_failed');
    }

    // Password was correct: clear the failed-attempt counter (MFA may still
    // be pending, but the credential check passed).
    if (user.failed_login_attempts || user.login_locked_until) {
      pool.query(
        'UPDATE users SET failed_login_attempts = 0, login_locked_until = NULL WHERE id = $1',
        [user.id]
      ).catch((e) => logger.warn('Failed to reset login attempts', { userId: user.id, error: e.message }));
    }

    // Domain 6 auth finding #13: the terms-agreement branch used to run
    // before the password check, so the error shape distinguished admin
    // emails from others without a password (role enumeration). It now
    // runs only after the password verifies: a wrong password returns the
    // identical generic 401 for every role.
    // D-2474: password and passkey share assertLoginAgreement (Unicode
    // signature, terms, account-name match). Admin exemption preserved.
    if (!isAdminUser) assertLoginAgreement({ termsAgreed, agreementName }, user);

    if (user.totp_enabled) {
      // Review P1-1-F05: carry the per-login digital signature into the MFA
      // token so the 2FA completion leg can write the same login_agreements
      // and user_consents records as the direct login path (TOTP-enabled
      // users previously skipped them entirely). Admins are exempt from the
      // signature, so no name is carried for them.
      const mfaToken = jwt.sign(
        {
          id: user.id,
          isMfaToken: true,
          rememberMe: rememberMe === true,
          ...(isAdminUser ? {} : { agreementName: String(agreementName).trim() }),
        },
        JWT_SECRET,
        { expiresIn: '15m' }
      );
      return res.status(200).json({
        requiresTwoFactor: true,
        mfaToken: mfaToken,
        message: 'Please provide your 2FA code to complete login.'
      });
    }
    // WP-004: under progressive access a sign-in mode choice may only pick a
    // view the account already holds; it is ignored (not an error) otherwise.
    let loginModeAllowed = true;
    if (!isAdminUser && requestedOperatingMode && requestedOperatingMode !== user.default_mode
        && accessModeGate.gateActive()) {
      const gate = await accessModeGate.checkModeChange({
        userId: user.id, currentRole: user.role, targetMode: requestedOperatingMode,
      });
      loginModeAllowed = gate.allowed;
    }
    if (!isAdminUser && loginModeAllowed && requestedOperatingMode && requestedOperatingMode !== user.default_mode) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const updatedUser = await modeRoleUtil.applyModeSwitchForLogin(client, user.id, requestedOperatingMode);
        if (!updatedUser || (sessionContactRead.encrypted && (updatedUser.id !== user.id || updatedUser.email !== user.email))) {
          await client.query('ROLLBACK');
          throw new AppError('Mode changed during sign in. Please try again.', 409, 'state_conflict');
        }
        // G-28: no session is revoked here. This is a fresh sign-in with no
        // calling session yet, and a mode choice at login must not log out
        // the user's other devices; they pick up the new role/mode at
        // refresh. Only the switch-role / profile paths revoke, and only
        // the calling session.
        await client.query('COMMIT');
        user = updatedUser;
      } catch (modeErr) {
        try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
        throw modeErr;
      } finally {
        client.release();
      }
    }

    // B6 (D-1013): an admin whose request does not match their optional
    // session allow-list cannot mint a session at all.
    await assertAdminSessionAllowed(user, req);
    const tokens = generateTokens(user);
    const hashedRefresh = crypto.createHash('sha256').update(tokens.refreshToken).digest('hex');
    // D-2760: one issuance truth (window, remember-me, absolute deadline,
    // cookie Max-Age). Admin 12h absolute; remember-me never extends it.
    const issued = await insertSession(pool, { user, tokens, rememberMe: rememberMe === true });
    await recordSessionContext(pool, hashedRefresh, req);
    setIssuedSessionCookies(res, tokens, issued);
    // Session-scoped CSRF: the login response itself carries the new
    // session's token, so a client holding a previous session's token
    // re-captures before its first POST instead of 403ing on stale state.
    await issueSessionCsrf(res, user.id, tokens.sid);

    // Log terms agreement for legal/compliance record
    try {
      const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
        || req.socket?.remoteAddress
        || req.ip
        || null;
      const ua = req.headers['user-agent'] || null;
      await insertLoginAgreement(pool, 'password', [user.id, String(agreementName).trim(), ip, ua]);
    } catch (logErr) {
      logger.warn('Failed to record login agreement', { userId: user.id, error: logErr.message });
    }

    // Record user_consents so TermsGate only re-triggers when versions are
    // bumped, not on every login. The status query uses DISTINCT ON ordered
    // by accepted_at DESC, so a new row per login is the correct pattern.
    try {
      const consentIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
        || req.socket?.remoteAddress || req.ip || null;
      const consentUa = req.headers['user-agent'] || null;
      const ipHash = hashIP(consentIp);
      for (const type of ['terms_of_service', 'privacy_policy']) {
        const version = TERMS_CONFIG[type]?.version;
        if (!version) continue;
        await pool.query(
          `INSERT INTO user_consents (user_id, consent_type, version, ip_hash, user_agent)
           VALUES ($1, $2, $3, $4, $5)`,
          [user.id, type, version, ipHash, consentUa]
        );
      }
    } catch (consentErr) {
      logger.warn('Failed to record login consent', { userId: user.id, error: consentErr.message });
    }

    // Record login history and update last_login_at (non-fatal)
    try {
      const loginIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
        || req.socket?.remoteAddress || req.ip || null;
      const loginUa = req.headers['user-agent'] || null;

      // Write last_login_at unconditionally — column exists since migration 001.
      await pool.query(
        `UPDATE users SET last_login_at = NOW() WHERE id = $1`,
        [user.id]
      ).catch(() => {});

      // last_login_ip was added in migration 154; write separately so a missing
      // column doesn't prevent last_login_at from being recorded.
      await writeLastLoginIp(pool, loginIp, user.id).catch(() => {});

      await pool.query(
        `INSERT INTO user_login_history (user_id, ip_address, user_agent, success) VALUES ($1, $2, $3, TRUE)`,
        [user.id, loginIp, loginUa]
      ).catch(() => {}); // table may not exist yet on older deploys
    } catch (_) {}

    // FIX #6: Send alert if login is from new/unfamiliar IP (fire-and-forget, don't block response)
    const alertIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
      || req.socket?.remoteAddress || req.ip || null;
    const alertUa = req.headers['user-agent'] || null;
    checkAndAlertNewLogin(user.id, alertIp, alertUa).catch(() => {});

    // Review P1-4-F01: attach the customer's prior guest quote requests so
    // they can manage them. Fire-and-forget; the helper never throws.
    claimGuestQuoteRequestsForUser(user.id, user.email);
    // Dec 1 audit batch (A5): attach the customer's prior guest career
    // applications the same way. Fire-and-forget; the helper never throws.
    claimGuestApplications(pool, user);

    res.json({
      success: true,
      message: 'Login successful',
      user: formatAuthUser(user),
      // ADM-037: an admin without TOTP gets a session (it is required for the
      // /admin/2fa-setup enrollment flow, whose /api/2fa/setup endpoints sit
      // behind plain `authenticate`), but every admin-privileged surface now
      // enforces the TOTP hard-block (requireAdmin, or requireAdminTotp on
      // the authenticate+requireRole surfaces), so the session cannot reach
      // any admin API until TOTP is enabled. Clients must funnel these
      // admins straight to enrollment instead of the dashboard.
      ...(isAdminUser && !user.totp_enabled ? { requiresTwoFactorSetup: true } : {}),
      ...bodyTokens(req, tokens)
    });
  } catch (err) {
    if (sessionContactRead.encrypted && err.code === 'user_contact_read_unavailable') {
      return next(new AppError('Invalid email or password', 401, 'auth_failed'));
    }
    next(err);
  }
}

// In strict mode, read/validate the full contact projection before minting
// the MFA session. Legacy mode keeps the historical read ordering.
async function loadMfaUserProjection(userId) {
  const { rows: rawFullRows } = await pool.query(
     `SELECT u.id, u.first_name, u.last_name, ${sessionContactRead.project(['email', 'phone'], 'u')}, u.role, u.email_verified, u.is_verified,
       u.onboarding_status, u.onboarding_completed, u.contact_completed, u.profile_completed,
       u.tier_selected, u.w9_completed, u.terms_accepted,
       u.tier, u.membership_tier, u.subscription_status, u.id_verified,
       u.background_check_passed, u.city, u.state, u.zip_code,
       u.country, u.country_confirmed,
       u.preferred_language, u.default_mode,
       u.trial_started_at, u.trial_ends_at, u.didit_status, u.didit_verified_at,
       COALESCE(u.didit_enforcement_required, FALSE) AS didit_enforcement_required,
       u.logistics_role,
       ca.stripe_account_id AS connect_stripe_account_id,
       ca.charges_enabled AS connect_charges_enabled,
       ca.payouts_enabled AS connect_payouts_enabled,
       ca.onboarding_complete AS connect_onboarding_complete
       FROM users u
       LEFT JOIN connect_accounts ca ON ca.user_id = u.id
       WHERE u.id = $1${sessionContactRead.encrypted ? ' AND u.deleted_at IS NULL' : ''}`,
      [userId]
    );
  return rawFullRows.map(row => sessionContactRead.hydrate(row, ['email', 'phone']));
}

// Complete login after 2FA verification
async function loginWith2FA(req, res, next) {
  try {
    // Accept both API naming conventions so native and web clients can share
    // this endpoint without a silent contract mismatch.
    const mfaToken = req.body.mfaToken || req.body.mfa_token;
    const token = req.body.token;
    const isBackupCode = req.body.isBackupCode ?? req.body.is_backup_code ?? false;
    if (!mfaToken) {
      return res.status(400).json({ error: 'MFA token required' });
    }

    let userId;
    let rememberMe = false;
    let agreementName = null;
    try {
      const decoded = jwt.verify(mfaToken, JWT_SECRET, { algorithms: ['HS256'] });
      if (!decoded.isMfaToken) throw new Error('Invalid token type');
      userId = decoded.id;
      rememberMe = decoded.rememberMe === true;
      agreementName = typeof decoded.agreementName === 'string' && decoded.agreementName.trim()
        ? decoded.agreementName.trim()
        : null;
      req.internalAccessId = decoded.internalAccessId || null;
      req.internalAccessRoute = decoded.internalAccessRoute || null;
    } catch (err) {
      return res.status(401).json({ error: 'Invalid or expired MFA token' });
    }

    if (!token) {
      return res.status(400).json({ error: '2FA code required' });
    }

    const { rows: auditRows } = await pool.query(
      `SELECT COUNT(*) FROM two_factor_audit_log 
       WHERE user_id = $1 AND success = false 
       AND created_at > NOW() - INTERVAL '15 minutes'`,
      [userId]
    );
    if (parseInt(auditRows[0].count) >= 5) {
      return res.status(429).json({ error: 'Too many failed 2FA attempts. Please try again in 15 minutes.' });
    }

    const { rows } = await pool.query(
      `SELECT id, ${sessionContactRead.project(['email'])}, role, is_active, totp_secret, totp_enabled, backup_codes FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [userId]
    );
    if (!rows[0] || !rows[0].totp_enabled) {
      return res.status(400).json({ error: 'Invalid request' });
    }
    const user = sessionContactRead.hydrate(rows[0], ['email']);
    if (!user.is_active) return res.status(403).json({ error: 'Account deactivated' });

    if (req.internalAccessId && req.internalAccessRoute) {
      const routeField = req.internalAccessRoute === 'operations'
        ? 'operations_enabled'
        : req.internalAccessRoute === 'compliance'
          ? 'compliance_enabled'
          : req.internalAccessRoute === 'admin_portal'
            ? 'admin_portal_enabled'
          : null;
      if (!routeField) {
        return res.status(401).json({ error: 'Invalid internal-access MFA session' });
      }

      const { rows: accessRows } = await pool.query(
        `SELECT id, is_active, ${routeField} AS route_enabled
         FROM logistics_internal_access_credentials
         WHERE id = $1 AND user_id = $2
         LIMIT 1`,
        [req.internalAccessId, userId]
      );
      if (!accessRows[0] || !accessRows[0].is_active || !accessRows[0].route_enabled) {
        return res.status(401).json({ error: 'Internal-access approval is no longer valid.' });
      }
    }

    let verified = false;
    if (isBackupCode) {
      const codes = user.backup_codes || [];
      let matchedCode = null;
      for (let i = 0; i < codes.length; i++) {
        if (await bcrypt.compare(token.toLowerCase().trim(), codes[i])) {
          matchedCode = codes[i];
          break;
        }
      }
      if (matchedCode) {
        const updatedCodes = codes.filter(code => code !== matchedCode);
        const { rows: updateRows } = await pool.query(
          'UPDATE users SET backup_codes = $1 WHERE id = $2 AND $3 = ANY(backup_codes) RETURNING id',
          [updatedCodes, userId, matchedCode]
        );
        verified = updateRows.length > 0;
      }
    } else {
      const decryptedSecret = decrypt(user.totp_secret, { purpose: 'tokens', table: 'users', column: 'totp_secret', rowId: user.id });
      authenticator.options = { window: 1 };
      verified = authenticator.verify({
        secret: decryptedSecret,
        token: token
      });
    }
    if (!verified) {
      await pool.query(
        'INSERT INTO two_factor_audit_log (user_id, action, ip_address, user_agent, success) VALUES ($1, $2, $3, $4, $5)',
        [userId, isBackupCode ? 'backup_code_failed' : 'totp_verify_failed', hashIP(req.ip), req.headers['user-agent'], false]
      );
      return res.status(401).json({ error: 'Invalid 2FA code' });
    }
    // Domain 6 #7: a TOTP code (not a single-use backup code) must not
    // verify twice in one step at another channel. Consume this step's
    // counter before issuing the session; a replay fails closed with the
    // same 401 as an invalid code.
    if (!isBackupCode && !(await consumeTotpCounter(pool, userId))) {
      await pool.query(
        'INSERT INTO two_factor_audit_log (user_id, action, ip_address, user_agent, success) VALUES ($1, $2, $3, $4, $5)',
        [userId, 'totp_verify_failed', hashIP(req.ip), req.headers['user-agent'], false]
      );
      return res.status(401).json({ error: 'Invalid 2FA code' });
    }
    // B6 (D-1013): allow-list gate, same as the password login path.
    await assertAdminSessionAllowed(user, req);
    const strictFullRows = sessionContactRead.encrypted ? await loadMfaUserProjection(user.id) : null;
    if (strictFullRows && (!strictFullRows[0] || strictFullRows[0].id !== user.id || strictFullRows[0].email !== user.email || strictFullRows[0].role !== user.role)) {
      return res.status(401).json({ error: 'Invalid or expired MFA token' });
    }
    const tokens = generateTokens(user);
    const hashedRefresh = crypto.createHash('sha256').update(tokens.refreshToken).digest('hex');
    const issued = await insertSession(pool, { user, tokens, rememberMe: rememberMe === true });
    await recordSessionContext(pool, hashedRefresh, req);

    // Review P1-1-F05: write the same per-login digital signature and
    // consent records as the direct login path. The signature name was
    // asserted in the first leg (password or passkey) and carried in the
    // signed MFA token; without this, every TOTP-enabled user skipped the
    // records entirely. recordLoginAgreement is non-fatal internally.
    if (agreementName) {
      await recordLoginAgreement(req, user, agreementName);
    }

    setIssuedSessionCookies(res, tokens, issued);

    // Session-scoped CSRF: same re-capture as the password-login path.
    await issueSessionCsrf(res, user.id, tokens.sid);

    // Record last_login_at and login history (non-fatal)
    try {
      const loginIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
        || req.socket?.remoteAddress || req.ip || null;
      const loginUa = req.headers['user-agent'] || null;
      await pool.query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [user.id]).catch(() => {});
      await writeLastLoginIp(pool, loginIp, user.id).catch(() => {});
      await pool.query(
        `INSERT INTO user_login_history (user_id, ip_address, user_agent, success) VALUES ($1, $2, $3, TRUE)`,
        [user.id, loginIp, loginUa]
      ).catch(() => {});
    } catch (_) {}

    // FIX #6: Send alert if login is from new/unfamiliar IP (fire-and-forget)
    checkAndAlertNewLogin(user.id, req.ip, req.headers['user-agent']).catch(() => {});

    const fullRows = strictFullRows || await loadMfaUserProjection(user.id);
    if (fullRows[0] && req.internalAccessRoute) {
      fullRows[0].internal_access_route = req.internalAccessRoute;
    }
    // Review P1-4-F01: attach the customer's prior guest quote requests so
    // they can manage them. Fire-and-forget; the helper never throws.
    if (fullRows[0]) claimGuestQuoteRequestsForUser(fullRows[0].id, fullRows[0].email);
    // Dec 1 audit batch (A5): attach prior guest career applications too.
    if (fullRows[0]) claimGuestApplications(pool, fullRows[0]);
    res.json({
      success: true,
      message: 'Login successful',
      user: formatAuthUser(fullRows[0]),
      ...bodyTokens(req, tokens)
    });
  } catch (err) {
    if (sessionContactRead.encrypted && err.code === 'user_contact_read_unavailable') return res.status(401).json({ error: 'Invalid or expired MFA token' }); logger.error('Login 2FA error', { error: err.message, stack: err.stack });
    next(err);
  }
}

async function requestOTP(req, res) {
  // F-07: every outcome returns the same 200 body, so the endpoint does not
  // reveal whether an account exists, is locked or is cooling down. The
  // code is delivered only to contact points already on the account: the
  // email address, or — when SMS is requested — the account's own
  // verified phone. A caller-supplied phone number is never a destination.
  const uniform = () => res.json({ message: 'OTP sent' });
  const purposeMode=usersOtpPurpose.enabled();
  const purpose=purposeMode?usersOtpPurpose.intent(req):null;
  if(purposeMode&&(!recoveryContactRead.encrypted||!verificationResendContactRead.encrypted||!usersOtpPurpose.requestAllowed(req,purpose)))return uniform();
  const actor=purposeMode&&purpose===usersOtpPurpose.EMAIL?usersOtpPurpose.typedActor(req):null;
  // All users.otp_code issuers must use the same authenticated recipient
  // semantics. Never allow strict OTP to run alongside legacy resend.
  if (recoveryContactRead.encrypted && !verificationResendContactRead.encrypted) return uniform();
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const wantsSms = req.body?.channel === 'sms' || Boolean(req.body?.phone);
    if (!email) return uniform();
    const lookup = recoveryContactRead.emailLookup(email);
    const otpContact = recoveryContactRead.encrypted
      ? `${recoveryContactRead.project(['email', 'phone'])}, phone_number` : 'phone, phone_number';
    const { rows: userRows } = await pool.query(
      `SELECT id, preferred_language, otp_locked_until, otp_last_sent_at, contact_credential_generation, ${otpContact}, phone_verified${recoveryContactRead.encrypted ? ', email_verified' : ''}
         FROM users WHERE ${lookup.where} AND is_active IS TRUE AND deleted_at IS NULL${purposeMode?usersOtpPurpose.statePredicate(purpose):''}${actor?' AND id=$'+(lookup.params.length+1)+' AND NOT EXISTS (SELECT 1 FROM users AS other_otp_owner WHERE other_otp_owner.email_blind_index=$1 AND other_otp_owner.id<>$'+(lookup.params.length+1)+' AND other_otp_owner.deleted_at IS NULL)':''}`,
      [...lookup.params,...(actor?[actor]:[])]
    );
    if (recoveryContactRead.encrypted && userRows.length !== 1) return uniform();
    const pending = recoveryContactRead.hydrate(userRows[0], recoveryContactRead.encrypted ? ['email', 'phone'] : ['phone'], { matchedEmail: email });
    if (!pending || (purposeMode&&(!usersOtpPurpose.stateMatches(purpose,pending)||(actor&&pending.id!==actor)))) return uniform();
    // H10: never clear an active OTP lockout via re-request.
    if (pending.otp_locked_until && new Date(pending.otp_locked_until) > new Date()) {
      return uniform();
    }
    // H10: per-account send cooldown (60s) to stop OTP email/SMS bombing.
    if (pending.otp_last_sent_at
        && Date.now() - new Date(pending.otp_last_sent_at).getTime() < OTP_RESEND_COOLDOWN_MS) {
      return uniform();
    }
    // The verified flag alone is not proof that an edited profile phone is
    // the last SMS-verified number. Require matching canonical destinations
    // in legacy mode too, without switching the contact reader.
    const canonicalPhone = pending.phone && contactNormalizers.phone(pending.phone);
    const verifiedPhone = pending.phone_number && contactNormalizers.phone(pending.phone_number);
    const matchedSmsTarget = wantsSms && canonicalPhone && canonicalPhone === verifiedPhone
      ? recoveryContactRead.verifiedSmsTarget(pending) : null;
    // SMS possession cannot establish email ownership. Strict issuance to
    // an ambiguous local number would also guess a country in the downstream
    // SMS provider adapter. Use only an explicitly verified, international
    // canonical destination on an already-email-verified account; otherwise
    // send the OTP to the authenticated email, never a guessed phone.
    const smsTarget = recoveryContactRead.encrypted
      ? (matchedSmsTarget && pending.email_verified === true && /^\+[1-9][0-9]{7,14}$/.test(canonicalPhone) ? canonicalPhone : null)
      : matchedSmsTarget;
    // The generation guard remains universal (including legacy). Strict
    // readers additionally bind the exact authenticated ciphertext/index
    // tuple and existing SMS verification destination to the same claim.
    const claimContact = recoveryContactRead.encrypted ? [lookup.params[0], userRows[0].email_encrypted, ...(smsTarget ? [userRows[0].phone_blind_index, userRows[0].phone_encrypted, pending.phone_number] : [])] : [];
    const claimPredicate = param => recoveryContactRead.encrypted ? ` AND email_blind_index = $${param} AND email_encrypted = $${param + 1}${smsTarget ? ` AND phone_blind_index = $${param + 2} AND phone_encrypted = $${param + 3} AND phone_verified IS TRUE AND email_verified IS TRUE AND phone_number IS NOT DISTINCT FROM $${param + 4}` : ''}` : '';
    if (wantsSms && !smsTarget) {
      logger.info('OTP SMS requested without a verified phone on file; sending by email', { userId: pending.id });
    }
    const otp = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    const stored=purposeMode?usersOtpPurpose.encode({purpose,channel:smsTarget?'sms':'email',userId:pending.id,generation:pending.contact_credential_generation,otp},OTP_HMAC_SECRET):hashOtp(otp);
    // Lock- and cooldown-aware claim (D-2427): a lock or send that landed
    // after the read above wins; attempts are preserved across re-issues
    // so resending cannot reset the guessing budget. Claim the send cooldown
    // before external delivery, and never reissue against a stale contact.
    const { rows: claimed } = await pool.query(
      `UPDATE users
          SET otp_code = $1, otp_expires_at = $2, otp_last_sent_at = NOW()
        WHERE id = $3 AND contact_credential_generation = $5
          AND is_active IS TRUE AND deleted_at IS NULL${purposeMode?usersOtpPurpose.statePredicate(purpose):''}
          AND (otp_locked_until IS NULL OR otp_locked_until <= NOW())
          AND (otp_last_sent_at IS NULL
               OR otp_last_sent_at <= NOW() - ($4::int * interval '1 millisecond'))${claimPredicate(6)}
        RETURNING id`,
      [stored, expiresAt, pending.id, OTP_RESEND_COOLDOWN_MS, pending.contact_credential_generation, ...claimContact]
    );
    if (!claimed.length || (recoveryContactRead.encrypted && (claimed.length !== 1 || claimed[0].id !== pending.id))) return uniform();
    if (recoveryContactRead.encrypted && !(await recheckRecoveryDelivery(pool, {
      kind: smsTarget ? 'otp_sms' : 'otp_email', userId: pending.id, generation: pending.contact_credential_generation,
      stored, expiresAt, ...(purposeMode?{purpose}:{}), emailIndex: lookup.params[0], emailCipher: userRows[0].email_encrypted,
      ...(smsTarget ? { phoneIndex: userRows[0].phone_blind_index, phoneCipher: userRows[0].phone_encrypted, verifiedAlias: pending.phone_number } : {}),
    }))) return uniform();
    const delivery = smsTarget
      ? await sendOTPSMS(smsTarget, otp)
      : await sendOTPEmail(recoveryContactRead.encrypted ? pending.email : email, otp, pending.preferred_language);
    if (purposeMode?delivery?.success!==true:(!delivery || delivery.success === false)) {
      if(purposeMode)logger.warn('OTP delivery unavailable');
      else logger.warn('OTP delivery failed', { userId: pending.id, channel: smsTarget ? 'sms' : 'email' });
      return uniform();
    }
    return uniform();
  } catch (err) {
    if (recoveryContactRead.encrypted) {
      logger.warn('OTP issuance unavailable');
      return uniform();
    }
    logger.error('OTP error', { err });
    res.status(500).json({ error: 'Failed to send OTP' });
  }
}

async function verifyOTP(req, res) {
  const purposeMode=usersOtpPurpose.enabled();
  const purpose=purposeMode?usersOtpPurpose.intent(req):null;
  const denied=()=>res.status(400).json({error:'Invalid or expired OTP'});
  if(purposeMode&&(!recoveryContactRead.encrypted||!verificationResendContactRead.encrypted||!usersOtpPurpose.verifyAllowed(req,purpose)))return denied();
  const actor=purposeMode&&purpose===usersOtpPurpose.EMAIL?usersOtpPurpose.typedActor(req):null;
  if (recoveryContactRead.encrypted && !verificationResendContactRead.encrypted) return res.status(400).json({ error: 'Invalid or expired OTP' });
  try {
    const { email, otp } = req.body;
    if (recoveryContactRead.encrypted && (typeof email !== 'string' || !email.trim())) return res.status(400).json({ error: 'Invalid or expired OTP' });
    const lookup = recoveryContactRead.emailLookup(email.toLowerCase());
    const { rows } = await pool.query(
      `SELECT id, ${recoveryContactRead.project(['email'])}, otp_code, otp_expires_at, otp_attempts, otp_locked_until, contact_credential_generation, role, country, membership_tier${purposeMode?', email_verified':''} FROM users WHERE ${lookup.where} AND is_active IS TRUE AND deleted_at IS NULL${purposeMode?usersOtpPurpose.statePredicate(purpose):''}${actor?' AND id=$'+(lookup.params.length+1)+' AND NOT EXISTS (SELECT 1 FROM users AS other_otp_owner WHERE other_otp_owner.email_blind_index=$1 AND other_otp_owner.id<>$'+(lookup.params.length+1)+' AND other_otp_owner.deleted_at IS NULL)':''}`,
      [...lookup.params,...(actor?[actor]:[])]
    );
    // Return same 400 for missing user to prevent account enumeration.
    if (!rows[0] || (recoveryContactRead.encrypted && rows.length !== 1)) return res.status(400).json({ error: 'Invalid or expired OTP' });
    const user = recoveryContactRead.hydrate(rows[0], ['email'], { matchedEmail: email });
    // A legacy/untyped or wrong-purpose stored credential never enters the
    // new guessing/consumption path. Do not charge its other's attempt budget.
    if(purposeMode&&(!usersOtpPurpose.stateMatches(purpose,user)||(actor&&user.id!==actor)||!usersOtpPurpose.storedMatches(user.otp_code,purpose)))return denied();
    const verifiedLookup = recoveryContactRead.encrypted ? [lookup.params[0], rows[0].email_encrypted] : [];
    const verifiedPredicate = param => recoveryContactRead.encrypted ? ` AND email_blind_index = $${param} AND email_encrypted = $${param + 1}` : '';

    if (user.otp_locked_until && new Date(user.otp_locked_until) > new Date()) {
      return res.status(429).json({ error: 'Account locked due to too many failed attempts. Try again in 1 hour.', lockUntil: user.otp_locked_until });
    }

    const expired = new Date(user.otp_expires_at) < new Date();
    const bufA = Buffer.from(user.otp_code || '');
    const hashedIncomingOtp = purposeMode?usersOtpPurpose.incoming(user.otp_code,purpose,user.id,user.contact_credential_generation,otp,OTP_HMAC_SECRET):
      (typeof otp === 'string' && otp.length > 0) ? hashOtp(otp) : '';
    const bufB = Buffer.from(hashedIncomingOtp);
    const otpValid = bufA.length > 0 && bufA.length === bufB.length &&
      crypto.timingSafeEqual(bufA, bufB);

    if (!otpValid || expired) {
      const { rows: bumped } = await pool.query(
        `UPDATE users SET
            otp_attempts = COALESCE(otp_attempts, 0) + 1,
            otp_locked_until = CASE
              WHEN COALESCE(otp_attempts, 0) + 1 >= 3 THEN NOW() + interval '1 hour'
              ELSE otp_locked_until
            END
          WHERE id = $1 AND contact_credential_generation = $2
            AND is_active IS TRUE AND deleted_at IS NULL
            AND (otp_locked_until IS NULL OR otp_locked_until <= NOW())${verifiedPredicate(3)}${purposeMode?usersOtpPurpose.statePredicate(purpose)+' AND otp_code=$5 AND otp_expires_at IS NOT DISTINCT FROM $6::timestamptz':''}
          RETURNING otp_attempts, otp_locked_until`,
        [user.id, user.contact_credential_generation, ...verifiedLookup,...(purposeMode?[user.otp_code,user.otp_expires_at]:[])],
      );
      if (!bumped.length) {
        const { rows: locked } = await pool.query(
          `SELECT id FROM users WHERE id = $1 AND contact_credential_generation = $2 AND is_active IS TRUE AND deleted_at IS NULL AND otp_locked_until > NOW()${verifiedPredicate(3)}${purposeMode?usersOtpPurpose.statePredicate(purpose):''}`,
          [user.id, user.contact_credential_generation, ...verifiedLookup]
        );
        if (locked.length) return res.status(429).json({ error: 'Account locked due to too many failed attempts. Try again in 1 hour.' });
        return res.status(400).json({ error: 'Invalid or expired OTP' });
      }
      const newAttempts = bumped[0]?.otp_attempts || 1;
      if (newAttempts >= 3) {
        return res.status(429).json({ error: 'Too many failed attempts. Locked for 1 hour.' });
      }
      return res.status(400).json({ error: 'Invalid or expired OTP', attemptsRemaining: 3 - newAttempts });
    }
    const { rows: verifyRows, minted } = await withTransaction(pool, async (client) => {
      const result = await client.query(
        purposeMode&&purpose===usersOtpPurpose.CONTACT
          ? `UPDATE users SET otp_code = NULL, otp_expires_at = NULL, otp_attempts = 0, otp_locked_until = NULL WHERE id = $1 AND otp_code = $2 AND contact_credential_generation = $3 AND is_active IS TRUE AND deleted_at IS NULL AND otp_expires_at > NOW() AND (otp_locked_until IS NULL OR otp_locked_until <= NOW())${verifiedPredicate(4)}${usersOtpPurpose.statePredicate(purpose)} RETURNING id, role, country, membership_tier`
          : `UPDATE users SET email_verified = true, otp_code = NULL, otp_expires_at = NULL, otp_attempts = 0, otp_locked_until = NULL WHERE id = $1 AND otp_code = $2 AND contact_credential_generation = $3 AND is_active IS TRUE AND deleted_at IS NULL AND otp_expires_at > NOW() AND (otp_locked_until IS NULL OR otp_locked_until <= NOW())${verifiedPredicate(4)}${purposeMode?usersOtpPurpose.statePredicate(purpose):''} RETURNING id${purposeMode?', role, country, membership_tier':''}`,
        [user.id, user.otp_code, user.contact_credential_generation, ...verifiedLookup]
      );
      let minted = { feature: [], investor: [] };
      if(purposeMode&&result.rows.length&&(result.rows.length!==1||result.rows[0].id!==user.id))throw Error('users OTP purpose unavailable');
      if (result.rows.length && (!purposeMode||purpose===usersOtpPurpose.EMAIL)) {
        const verifiedUser=purposeMode?result.rows[0]:user;
        const role = ['customer', 'helper', 'business', 'restaurant', 'broker'].includes(verifiedUser.role) ? verifiedUser.role : undefined;
        const tier = ['starter', 'pro', 'elite'].includes(verifiedUser.membership_tier) ? verifiedUser.membership_tier : undefined;
        const country = /^[A-Z]{2}$/.test(String(verifiedUser.country || '').toUpperCase())
          ? String(verifiedUser.country).toUpperCase()
          : undefined;
        await require('../growth/emit').emitDomainEvent(client, 'account.verified', {
          ...(role ? { role } : {}),
          ...(tier ? { tier } : {}),
          ...(country ? { country } : {}),
        }, { userId: user.id, req });
        // Slice 1 (D-1233): the verification itself unlocks any invite
        // addressed to this email. Minted in this transaction so a
        // verified email and its grants can never disagree; an unverified
        // account reaches no invite at all.
        minted = await require('../services/access/inviteAutoGrant').mintVerifiedInviteGrants(client, { userId: user.id, email: user.email });
      }
      return { rows: result.rows, minted };
    }, 'account_verified_growth');
    if (verifyRows.length === 0) {
      return res.status(400).json({ error: 'Invalid or expired OTP' });
    }
    if (minted?.feature?.length || minted?.investor?.length) {
      try { require('../services/access/featureRegistry').invalidateUser(user.id); } catch { /* cache only; grants are already committed */ }
    }
    res.json({ message: purposeMode&&purpose===usersOtpPurpose.CONTACT?'OTP verified':'Email verified' });
  } catch (err) {
    if (recoveryContactRead.encrypted) {
      logger.warn('OTP verification unavailable');
      if (err.code === 'user_contact_read_unavailable') return res.status(400).json({ error: 'Invalid or expired OTP' });
    } else logger.error('Verify OTP error', { err });
    res.status(500).json({ error: 'Verification failed' });
  }
}

// Hard cap on a refresh-token family (P1-109). Configurable; rotation carries
// the original deadline forward instead of sliding it.
function sessionAbsoluteMaxDays() {
  const n = Number(process.env.SESSION_ABSOLUTE_MAX_DAYS || 90);
  return Number.isFinite(n) && n > 0 ? n : 90;
}

function resolveSessionAbsoluteDeadline(session) {
  const explicit = session.absolute_expires_at ? new Date(session.absolute_expires_at) : null;
  if (explicit && !Number.isNaN(explicit.getTime())) return explicit;
  const startedRaw = session.created_at ? new Date(session.created_at) : new Date();
  const started = Number.isNaN(startedRaw.getTime()) ? new Date() : startedRaw;
  return new Date(started.getTime() + sessionAbsoluteMaxDays() * 86400000);
}

// Refresh-token reuse grace window: a legitimate client can present a
// just-rotated token twice (double-submit, or a retry after a dropped
// response that never delivered the rotated token).
// Auth audit item 11: the grace now covers ONLY the first in-window
// replay of the same token value. The first replay writes
// sessions.refresh_replay_noted_at; a second replay (marker already set)
// is a confirmed rotation replay and revokes the family regardless of
// grace age, as does any replay outside the window. A rotation child
// with an unparseable created_at is treated as outside grace (fail
// closed: recency cannot be established, so the double-submit case
// cannot be confirmed). The caller still throws the same token_reuse
// error in every case, so the response reveals nothing new about
// whether a family revoke happened.
const REFRESH_REUSE_GRACE_MS = 60 * 1000;

// Pentest fix, scoped by H8d: on a suspected refresh-token theft, revoke
// only the compromised token family, never the user's other browser
// sessions. Without this, an attacker who stole a refresh token and
// rotated it first kept their rotated session after the legitimate user's
// replay was (correctly) rejected.
// The distinguisher matters: only rotation-consumed tokens have a child
// session (rotation INSERTs set parent_session_id and
// regenerated_from_session_id to the consumed session). Trigger-superseded
// rows (new login) and logout-invalidated rows have no rotation child, so
// revoking on those would hand anyone holding any stale token a
// kill-all-sessions button. Those cases return without revoking.
// Family scope is by session-chain id, never by user_id: the lookup and
// the revoke name session ids only, so other logins are untouched and no
// user-wide revocation marker is written.
// Returns true when the family was revoked, false otherwise. Diagnostics
// never turn a denied refresh into a successful one, nor mask the
// token_reuse error the caller throws.
async function revokeRefreshFamilyIfStolen(pool, sessionRow) {
  try {
    const { rows } = await pool.query(
      `SELECT id, created_at FROM sessions
        WHERE regenerated_from_session_id = $1 OR parent_session_id = $1
        ORDER BY created_at DESC LIMIT 1`,
      [sessionRow.id]
    );
    const child = rows[0];
    if (!child) return false;
    const rotatedAt = new Date(child.created_at).getTime();
    const withinGrace = !Number.isNaN(rotatedAt) && Date.now() - rotatedAt < REFRESH_REUSE_GRACE_MS;
    if (withinGrace && !sessionRow.refresh_replay_noted_at) {
      // First in-window replay: possible double-submit after a dropped
      // response. Note it and do not revoke yet; a second replay of the
      // same value is not a double-submit and revokes below.
      await pool.query(
        'UPDATE sessions SET refresh_replay_noted_at = NOW() WHERE id = $1',
        [sessionRow.id]
      );
      return false;
    }
    // Walk the rotation chain from the child, collecting every descendant
    // id (bounded: a legitimate rotation chain never approaches this).
    const familyIds = [sessionRow.id, child.id];
    const queue = [child.id];
    for (let depth = 0; depth < 100 && queue.length > 0; depth += 1) {
      const parentId = queue.shift();
      const { rows: next } = await pool.query(
        `SELECT id FROM sessions
          WHERE regenerated_from_session_id = $1 OR parent_session_id = $1`,
        [parentId]
      );
      for (const row of next) {
        if (!familyIds.includes(row.id)) {
          familyIds.push(row.id);
          queue.push(row.id);
        }
      }
    }
    await pool.query(
      'UPDATE sessions SET is_valid = false, is_revoked = true WHERE id = ANY($1)',
      [familyIds]
    );
    // Security alert on family revoke (structured log: the established
    // alerting surface for this path, matching the check-failed log
    // below).
    logger.error('Refresh token family revoked on reuse', { userId: sessionRow.user_id, familySize: familyIds.length });
    return true;
  } catch (err) {
    // Family-revoke diagnostics must never turn a denied refresh into a
    // successful one, nor mask the token_reuse error the caller throws.
    logger.error('Refresh family revoke check failed', { error: err.message });
    return false;
  }
}

async function refreshToken(req, res, next) {
  try {
    // H8d: accept the refresh token from the JSON body (native/mobile and
    // pre-existing web sessions) or the httpOnly cookie (current web).
    const token = getRefreshTokenFromRequest(req);
    if (!token) {
      throw new AppError('Refresh token is required', 401, 'no_token');
    }

    const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
    const { rows: sessionRows } = await pool.query(
      'SELECT s.id, s.user_id, s.is_valid, s.is_revoked, s.expires_at, s.absolute_expires_at, s.created_at, s.last_activity_at, s.refresh_replay_noted_at, s.csrf_sid, COALESCE(s.remember_me, FALSE) AS remember_me FROM sessions s WHERE s.refresh_token = $1 ORDER BY s.is_valid DESC, s.is_revoked ASC, s.created_at DESC LIMIT 1',
      [hashedToken]
    );
    if (!sessionRows[0]) {
      throw new AppError('Your session has expired. Please log in again.', 401, 'token_expired');
    }
    // Refresh-token reuse detection. A stale token can be left behind in a
    // second browser tab after a sign-in or token rotation. Treat only the
    // presented session as compromised: revoking every session for the user
    // turns a normal multi-tab race into a global logout and can interrupt
    // unrelated work such as a Media upload. Password changes, account
    // deletion, and explicit security actions still use the user-wide
    // revocation service below.
    // Note: check explicitly for false/true, not falsy, to handle mocks
    // that don't return these fields.
    const isInvalid = sessionRows[0].is_valid === false;
    const isRevoked = sessionRows[0].is_revoked === true;
    if (isInvalid || isRevoked) {
      // Pentest fix: refresh-token reuse revokes the compromised token
      // family only (H8d: the user's other browser sessions are untouched).
      // Previously a replayed token only earned a 401 while the attacker's
      // rotated session (minted from the stolen token) stayed live.
      await revokeRefreshFamilyIfStolen(pool, sessionRows[0]);
      throw new AppError('This browser session has expired. Please sign in again.', 401, 'token_reuse');
    }
    if (!sessionRows[0].is_valid) {
      throw new AppError('Your session has expired. Please log in again.', 401, 'token_expired');
    }
    // Server-side absolute expiry: the session row's expires_at is
    // authoritative, independent of any client cookie Max-Age.
    const sessionExpiresAt = sessionRows[0].expires_at ? new Date(sessionRows[0].expires_at) : null;
    if (sessionExpiresAt && !Number.isNaN(sessionExpiresAt.getTime()) && sessionExpiresAt.getTime() <= Date.now()) {
      throw new AppError('Your session has expired. Please log in again.', 401, 'token_expired');
    }
    // Absolute family deadline: rotation can never extend a session past it.
    let absoluteDeadline = resolveSessionAbsoluteDeadline(sessionRows[0]);
    if (absoluteDeadline.getTime() <= Date.now()) {
      throw new AppError('Your session has expired. Please log in again.', 401, 'token_expired');
    }

    // D-2761: validate BEFORE consuming. The old order consumed the token
    // first, so an idle/allow-list/suspension refusal (or any failure
    // between consume and insert) destroyed a session that a retry could
    // have recovered. Consumption now happens in the same statement as
    // the rotation insert below, after every check has passed.

    const { rows: userRows } = await pool.query(
      `SELECT id, first_name, last_name, ${sessionContactRead.project(['email', 'phone'])}, role,
              email_verified, is_verified,
              onboarding_status, onboarding_completed,
              contact_completed, profile_completed,
              tier_selected, w9_completed, terms_accepted,
              tier, membership_tier, subscription_status, id_verified, background_check_passed,
              city, state, zip_code,
              preferred_language,
              trial_started_at, trial_ends_at, didit_status, didit_verified_at,
              default_mode,
              COALESCE(is_active, TRUE) AS is_active,
              COALESCE(is_suspended, FALSE) AS is_suspended,
              suspended_until,
              COALESCE(didit_enforcement_required, FALSE) AS didit_enforcement_required
       FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [sessionRows[0].user_id]
    );
    if (!userRows[0]) {
      throw new AppError('User not found', 401, 'user_not_found');
    }
    const user = sessionContactRead.hydrate(userRows[0], ['email', 'phone']);
    // A refresh token must not be able to mint a new session after an account
    // has been deactivated or while an active suspension is in effect. Keep
    // the default values permissive for older test fixtures and installations
    // that do not return the optional account-state columns.
    if (user.is_suspended && user.suspended_until && new Date(user.suspended_until) <= new Date()) {
      await liftExpiredSuspension(pool, user);
    }
    if (user.is_active === false) {
      throw new AppError('Your account is inactive. Please contact support.', 403, 'account_inactive');
    }
    if (user.is_suspended === true) {
      const suspensionActive = !user.suspended_until || new Date(user.suspended_until) > new Date();
      if (suspensionActive) {
        throw new AppError('Your account is suspended. Please contact support.', 403, 'account_suspended');
      }
    }
    // B6 (D-1013): admin idle reauth. Activity is tracked by session
    // rotation: refresh mints a new row, so the row's created_at (or an
    // explicit last_activity_at when set) is the last refresh, and the
    // client only refreshes on activity (401 interceptor, 15-minute
    // access tokens). A row minted before the column existed falls back
    // to its creation (last rotation). An admin idle longer than
    // ADMIN_IDLE_TIMEOUT_MINUTES must log in again.
    if (isAdminRole(user.role)) {
      const lastActivityRaw = sessionRows[0].last_activity_at || sessionRows[0].created_at;
      const lastActivity = lastActivityRaw ? new Date(lastActivityRaw) : null;
      if (lastActivity && !Number.isNaN(lastActivity.getTime())
          && Date.now() - lastActivity.getTime() > adminIdleTimeoutMinutes() * 60 * 1000) {
        throw new AppError('Your session expired due to inactivity. Please log in again.', 401, 'idle_timeout');
      }
      // B6 (D-1013): legacy admin rows predate the explicit 12h absolute
      // deadline; clamp the family to 12h from now on first post-deploy refresh.
      const adminCap = new Date(Date.now() + adminRefreshWindowMs());
      if (absoluteDeadline.getTime() > adminCap.getTime()) absoluteDeadline = adminCap;
      // B6 (D-1013): the optional session allow-list is re-checked on refresh.
      await assertAdminSessionAllowed(user, req);
    }
    // Session-scoped CSRF: the rotated row inherits the consumed row's
    // sid, so the CSRF binding survives rotation. Rows minted before
    // session scoping have NULL csrf_sid: mint one now so the session
    // becomes scoped on its first post-deploy refresh.
    const sessionSid = sessionRows[0].csrf_sid || crypto.randomUUID();
    const tokens = generateTokens(user, { sid: sessionSid });
    const hashedRefresh = crypto.createHash('sha256').update(tokens.refreshToken).digest('hex');
    // P3-14-F13 (accepted): sessions.id stays SERIAL. Migration 200's comment
    // asks for random session IDs, but the guessable-token concern does not
    // apply to the PK: the actual session credential is the refresh token
    // (256-bit crypto-random, SHA-256 hashed at rest), and sessions.id is
    // internal-only — looked up by refresh_token, returned to the owning user
    // only in their own session list, and every mutation re-checks
    // user_id ownership. Changing the PK type would need an
    // ACCESS EXCLUSIVE rewrite of the hottest auth table plus matching
    // changes to the parent_session_id / regenerated_from_session_id FKs
    // (migration 703) for zero security gain, so the type is kept.
    // P1-1-F04: the rotated session inherits the remember-me window of the
    // consumed session (30 days) instead of an unconditional 7 days. The
    // absolute family deadline still caps the rotation.
    const rotatedRememberMe = !isAdminRole(user.role) && sessionRows[0].remember_me === true;
    const rotationWindowMs = isAdminRole(user.role)
      ? adminRefreshWindowMs()
      : (rotatedRememberMe ? 30 : 7) * 86400000;
    const newExpiry = new Date(Math.min(Date.now() + rotationWindowMs, absoluteDeadline.getTime()));
    // Atomic rotation (D-2761): consume the presented row and insert its
    // successor in ONE statement. Two racing refreshes cannot both rotate
    // (the loser inserts nothing and reads as reuse), and a failure can
    // never leave the presented token consumed with no successor.
    const { rows: newSessionRows } = await pool.query(
      `WITH consumed AS (
         UPDATE sessions SET is_valid = false, is_revoked = true
          WHERE id = $9 AND refresh_token = $10 AND is_valid = true
            AND is_revoked = false AND (expires_at IS NULL OR expires_at > NOW())
          RETURNING id
       )
       INSERT INTO sessions (user_id, refresh_token, expires_at, absolute_expires_at, access_token_hash,
                             parent_session_id, regenerated_from_session_id, remember_me, csrf_sid,
                             last_activity_at)
       SELECT $1, $2, $3::timestamptz, $4::timestamptz, $5, $6, $6, $7, $8, NOW()
         FROM consumed
       RETURNING expires_at`,
      [user.id, hashedRefresh, newExpiry.toISOString(), absoluteDeadline.toISOString(),
       crypto.createHash('sha256').update(tokens.accessToken).digest('hex'),
       sessionRows[0].id || null, rotatedRememberMe, sessionSid,
       sessionRows[0].id || null, hashedToken]
    );
    if (!newSessionRows?.length) {
      throw new AppError('This browser session has expired. Please sign in again.', 401, 'token_reuse');
    }
    await recordSessionContext(pool, hashedRefresh, req);
    setIssuedSessionCookies(res, tokens, {
      expiresAt: newSessionRows[0].expires_at || newExpiry,
      rememberMe: rotatedRememberMe,
    });
    // Session-scoped CSRF: the sid is unchanged by rotation, so the token
    // value is unchanged too; re-issuing it here keeps clients that
    // re-capture from responses in sync after every rotation.
    await issueSessionCsrf(res, user.id, sessionSid);
    res.json({
      success: true,
      user: formatAuthUser(user),
      ...bodyTokens(req, tokens)
    });
  } catch (err) {
    if (sessionContactRead.encrypted && err.code === 'user_contact_read_unavailable') return next(new AppError('Your session has expired. Please log in again.', 401, 'token_expired')); next(err);
  }
}

async function logout(req, res) {
  try {
    // H8d: the refresh token may arrive via body or the httpOnly cookie.
    const token = getRefreshTokenFromRequest(req);
    let userId = null;
    let logoutCsrfSid = null;
    const hadRefreshToken = !!token;

    if (typeof token === 'string' && token) {
      const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
      // Keep a live refresh claim recoverable if the revocation store fails.
      // Do not commit invalidated DB rows until the global token marker has
      // been recorded. A rejected/previously consumed claim cannot start
      // another user-wide revocation.
      const accepted = await withTransaction(pool, async (client) => {
        const { rows: invalidateRows } = await client.query(
          `UPDATE sessions SET is_valid = false, is_revoked = true
           WHERE refresh_token = $1 AND is_valid IS TRUE AND is_revoked IS NOT TRUE
             AND (expires_at IS NULL OR expires_at > NOW())
             AND (absolute_expires_at IS NULL OR absolute_expires_at > NOW())
           RETURNING id, user_id, csrf_sid`,
          [hashedToken]
        );
        if (!invalidateRows.length) return null;
        // Older schemas do not guarantee hash uniqueness. Ambiguous live
        // claims must roll back before any account-level or store mutation.
        if (invalidateRows.length !== 1) throw new Error('Invalid session authority');
        const row = invalidateRows[0];
        // Review P1-116: cookie-only logout ends every session for the user.
        if (row.user_id) {
          await client.query(
            'UPDATE sessions SET is_valid = false, is_revoked = true WHERE user_id = $1 AND is_valid = true',
            [row.user_id]
          );
          await tokenRevocationService.revokeAllUserTokens(row.user_id);
        }
        await tokenRevocationService.revokeRefreshToken(hashedToken);
        return row;
      }, 'logout_refresh');
      if (accepted?.user_id) {
        userId = accepted.user_id;
        logoutCsrfSid = accepted.csrf_sid || null;
      }
    }

    const authHeader = req.headers.authorization || '';
    const hadAccessTokenHeader = authHeader.startsWith('Bearer ');
    // A matched live refresh row already determines the logout owner.
    // Never let a second credential replace that identity. Only ordinary,
    // current access tokens may authorize the bearer-only session path.
    if (!userId && hadAccessTokenHeader) {
      const accessToken = authHeader.slice(7);
      const decoded = tryVerifyAccessToken(accessToken, JWT_SECRET);
      if (decoded && decoded.impersonation !== true && !decoded.impersonated_by && !decoded.isImpersonated) {
        const tokenId = crypto.createHash('sha256').update(accessToken).digest('hex');
        if (!(await tokenRevocationService.isRevoked(tokenId, decoded.id, decoded.iat))) {
          userId = decoded.id;
          logoutCsrfSid = decoded.sid;
          const { rows: invalidateRows } = await pool.query(
            `UPDATE sessions SET is_valid = false, is_revoked = true WHERE ${userIdEq('user_id')} RETURNING id`,
            [String(userId)]
          );
          // Record the global marker before revoking the presented token,
          // so a marker failure does not consume bearer retry authority.
          await tokenRevocationService.revokeAllUserTokens(userId);
          if (invalidateRows.length > 0) {
            await tokenRevocationService.revokeAccessToken(tokenId);
          }
        }
      }
    }

    // Require at least one credential (refresh token OR access-token header),
    // but make logout idempotent once a credential is provided.
    if (!hadRefreshToken && !hadAccessTokenHeader) {
      return res.status(400).json({ error: 'Refresh token or access token required' });
    }

    // Auth audit item 10: a pre-logout CSRF token must not survive the
    // session it was issued under. Never throws: a CSRF-store outage
    // must not turn a logout into a 500 (the access tokens are already
    // revoked above, so a surviving CSRF entry alone is not a credential).
    // Session-scoped CSRF: logout invalidates only the presented
    // session's token (from the accepted refresh row or accepted bearer).
    // Other sessions keep their CSRF tokens; this is safe alongside
    // the all-sessions revocation
    // above: a revoked session's cookie fails authenticate, so its
    // lingering CSRF key can never validate through a live session.
    // A legacy token without a sid falls back to the per-user key.
    if (userId) {
      try {
        if (logoutCsrfSid) await invalidateSessionCsrfToken(String(userId), logoutCsrfSid);
        else await invalidateCsrfToken(String(userId));
      } catch (csrfErr) {
        logger.warn('Logout CSRF invalidation failed', { userId, error: csrfErr.message });
      }
    }

    // AI support chat memory ends with the session (never throws).
    if (userId) {
      await supportChatThreads.clearSupportThread(userId);
    }

    // H8d: drop the httpOnly refresh cookie so the browser session ends even
    // when the token arrived via cookie.
    clearRefreshTokenCookie(res);
    // Audit fix: also clear the access token cookie.
    res.setHeader('Set-Cookie', [
      res.getHeader('Set-Cookie'),
      `oxsteed_access=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isCookieSecure() ? '; Secure' : ''}`
    ].filter(Boolean).flat());

    res.json({ message: 'Logged out' });
  } catch (err) {
    logger.error('Logout error', { err });
    res.status(500).json({ error: 'Logout failed' });
  }
}

// ===== CUSTOMER REGISTRATION FLOW (3-Step) =====
// Audit L1: this endpoint used to be an account-enumeration oracle (409 when
// the email exists, 200 when it does not). It now always returns the same
// 200 shape so it cannot be used to test whether an address is registered.
// The authoritative duplicate check stays at POST /auth/register/start,
// which returns 409 only after the rate-limited registration attempt.
async function checkEmail(req, res) {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email required' });
    res.json({ available: true });
  } catch (err) {
    logger.error('Check email error', { err });
    res.status(500).json({ error: 'Failed to check email' });
  }
}

async function checkZip(req, res) {
  try {
    const zip = String(req.body?.zip || '').trim();
    // Deprecated non-blocking probe. Signup is international, so postal/ZIP
    // availability is no longer used to gate account creation.
    res.json({ inMarket: true, supported: true, available: true, zip: zip || null });
  } catch (err) {
    logger.error('Check zip error', { err });
    res.status(500).json({ error: 'Failed to check zip code' });
  }
}

async function addToWaitlist(req, res) {
  try {
    const { email, zip } = req.body;
    if (!email || !zip) return res.status(400).json({ error: 'Email and zip code required' });
    const ipHash = crypto.createHash('sha256').update(req.ip || 'unknown').digest('hex');
    await pool.query(
      'INSERT INTO waitlist (email, zip_code, ip_hash) VALUES ($1, $2, $3) ON CONFLICT (email, zip_code) DO NOTHING',
      [email.toLowerCase(), zip, ipHash]
    );
    res.json({ message: 'Added to waitlist' });
  } catch (err) {
    logger.error('Waitlist error', { err });
    res.status(500).json({ error: 'Failed to add to waitlist' });
  }
}

async function startRegistration(req, res) {
  try {
    const {
      email, password, firstName, lastName, phone, zip,
      addressLine1, address_line1, city, state, country,
      ageConfirmed, ref, aff,
      defaultMode, default_mode,
    } = req.body;
    // Accept either camelCase or snake_case; null means "no preference recorded"
    // and is fine — the existing customer-only flow doesn't send this field.
    const modePref = normalizeDefaultMode(defaultMode ?? default_mode);
    // If a value was sent but didn't validate, reject so the user knows.
    const rawMode = defaultMode ?? default_mode;
    const legacyPrivateInvestor = typeof rawMode === 'string' && rawMode.trim().toLowerCase() === 'investor';
    if (rawMode !== undefined && rawMode !== null && modePref === null && !legacyPrivateInvestor) {
      return res.status(400).json({
        error: 'validation_failed',
        code: 'validation_failed',
        fields: { defaultMode: `Must be one of: ${SELF_SELECTABLE_MODES.join(', ')}` },
      });
    }
    // role written to pending_registrations.role — derived from mode so
    // existing role-based RBAC works on day one for helper-mode signups.
    // Progressive access (WP-001/002): with customer-first signup the choice
    // is an intent stored apart from authority; the pending row is customer.
    const customerFirst = accessFlags.customerFirstSignup();
    const intentFields = customerFirst ? signupIntent.startFields(req.body) : null;
    const dbRole = customerFirst
      ? 'customer'
      : (modePref && MODES_REQUIRING_HELPER_ROLE.has(modePref) ? 'helper' : 'customer');
    const storedMode = customerFirst ? 'customer' : modePref;
    const line1 = String(addressLine1 ?? address_line1 ?? '').trim();
    const cityTrim = String(city || '').trim();
    // Country defaults to 'US' so existing US-only clients (helper signup,
    // older builds) keep working without sending a country field.
    const countryCode = countriesUtil.normalizeCountry(country, 'US');
    const rawState = String(state || '').trim();
    const regionList = countriesUtil.getRegions(countryCode);
    const regionRequired = countriesUtil.hasRegions(countryCode);
    const postalRequired = countriesUtil.requiresPostalCode(countryCode);
    const usesRegionCodes = Array.isArray(regionList)
      && regionList.every((region) => /^[A-Z]{2,3}$/.test(String(region)));
    // Code-based region lists (US, CA, AU, IN) normalize to uppercase.
    // Name-based lists (GB, DE, FR) must keep exact casing to validate.
    const stateTrim = usesRegionCodes ? rawState.toUpperCase() : rawState;
    const normalized = {
      email: String(email || '').trim().toLowerCase(),
      password,
      firstName: String(firstName || '').trim(),
      lastName: String(lastName || '').trim(),
      phone: String(phone || '').trim(),
      zip: String(zip || '').trim(),
      addressLine1: line1,
      city: cityTrim,
      state: stateTrim,
      country: countryCode,
      ageConfirmed,
      ref: ref ? String(ref).trim() : null,
      aff: aff ? String(aff).trim() : null,
    };

    const errs = validate(normalized, {
      email: [rules.required, rules.email, rules.maxLen(254)],
      password: [rules.required, rules.minLen(8), rules.maxLen(128)],
      firstName: [rules.required, rules.minLen(1), rules.maxLen(100), rules.noScript],
      lastName: [rules.required, rules.minLen(1), rules.maxLen(100), rules.noScript],
      phone: [rules.required, rules.phone, rules.maxLen(20)],
      addressLine1: [rules.required, rules.minLen(1), rules.maxLen(255), rules.noScript],
      city: [rules.required, rules.minLen(1), rules.maxLen(100), rules.noScript],
      country: [rules.required, rules.country],
      state: regionRequired
        ? [rules.required, rules.maxLen(100), rules.regionFor(countryCode), rules.noScript]
        : [rules.maxLen(100), rules.regionFor(countryCode), rules.noScript],
      zip: postalRequired
        ? [rules.required, rules.maxLen(20), rules.postalFor(countryCode), rules.noScript]
        : [rules.maxLen(20), rules.postalFor(countryCode), rules.noScript],
    });
    const signupErrors = errs || {};
    // Attribution is an opaque referral code, not a free-form redirect or
    // approval input. Keep only the identifier format emitted by OxSteed and
    // reject malformed values before they reach pending-registration storage.
    if (normalized.ref && !/^[A-Za-z0-9_-]{1,50}$/.test(normalized.ref)) {
      signupErrors.ref = 'Referral code is invalid';
    }
    if (!isSignupPasswordValid(password)) signupErrors.password = 'Use 8–128 characters and at least two of uppercase letters, numbers, and symbols';
    if (normalized.ageConfirmed !== true) signupErrors.ageConfirmed = 'Age confirmation required';
    if (Object.keys(signupErrors).length) return res.status(400).json({ error: 'validation_failed', code: 'validation_failed', fields: signupErrors });
    const phoneClean = normalized.phone.replace(/\D/g, '');
    // International phone numbers can be 7–15 digits per E.164. Keep the old
    // 10/11-digit US auto-prefix only when country is US.
    if (phoneClean.length < 7 || phoneClean.length > 15) {
      return res.status(400).json({ error: 'Invalid phone number', code: 'validation_failed', fields: { phone: 'Invalid phone number' } });
    }
    // P2-6-F08: validate the referral code now, not silently at OTP verify
    // time. A typo'd or unknown code is a 400 so the user can fix it before
    // creating the account.
    let referrerIdForLink = null;
    if (normalized.ref) {
      const { rows: codeRows } = await pool.query(
        'SELECT id FROM users WHERE referral_code = $1', [normalized.ref]);
      if (!codeRows.length) {
        return res.status(400).json({
          error: 'This referral code is not valid. Check the code and try again.',
          code: 'invalid_referral_code',
          fields: { ref: 'Unknown referral code' },
        });
      }
      referrerIdForLink = codeRows[0].id;
    }
    // Slice 6b (D-822): a referral-link code rides with the `ref` code.
    // It is validated the same way, but an unknown, archived, suspended,
    // or mismatched code is ignored rather than a 400: the base `ref`
    // referral still applies and a stale shared link must never block
    // signup. Only a code that resolves to an active link on the
    // referrer's program is stored on the pending row.
    let referralLinkCode = null;
    if (normalized.aff && referrerIdForLink && isValidReferralLinkCode(normalized.aff)) {
      const link = await resolveReferralLink(pool, { code: normalized.aff, referrerId: referrerIdForLink });
      if (link) referralLinkCode = link.code;
    }
    let formattedPhone;
    if (countryCode === 'US') {
      if (phoneClean.length !== 10 && phoneClean.length !== 11) {
        return res.status(400).json({ error: 'Invalid phone number', code: 'validation_failed', fields: { phone: 'Invalid phone number' } });
      }
      formattedPhone = phoneClean.length === 11 ? '+' + phoneClean : '+1' + phoneClean;
    } else {
      // For non-US, accept whatever the user sent - prefix with the country's
      // dial code if they didn't include one. Always store in E.164-ish form.
      const dial = countriesUtil.getDialCode(countryCode);
      formattedPhone = String(normalized.phone).startsWith('+')
        ? '+' + phoneClean
        : (dial ? `+${dial}${phoneClean}` : '+' + phoneClean);
    }
    // Review P3-7-F07: 'new_user_registrations' kill-switch. Checked after
    // input validation (so invalid input still 400s without a settings
    // lookup) but before any account state is created.
    await assertRegistrationsOpen();

    const existingLookup = contactRead.emailLookup(normalized.email);
    const existing = await pool.query(`SELECT id FROM users WHERE ${existingLookup.where}`, existingLookup.params);
    // Pentest fix: the 409 let an unauthenticated caller confirm whether
    // any email has an account. Return the same success-shaped response as
    // for a new email, but create no pending registration and send nothing.
    // The token is a SIGNED decoy (see issueDecoyRegistrationToken): it is
    // indistinguishable from a real token here, so the step-1 oracle stays
    // closed, but accept-terms recognises it and answers 409
    // email_already_registered instead of the false 404 registration_expired
    // a random unissued token used to produce. Before this fix that 404 was
    // a dead end: the client cleared the token, the next submit issued
    // another useless token, and the user could never reach the code step.
    // Residual (documented, not hidden): accept-terms/verify-otp still
    // differentiate a decoy token (409) from a live token that receives a
    // real emailed code, so a prober who completes the full 3-step flow can
    // still infer existence one hop later. Fully closing that requires
    // fake-progression through the whole flow, which would also turn the
    // clear "already registered, sign in" guidance for real users into a
    // dead-end wait for a code that never arrives. That is a product
    // decision for the parent, not a silent change here.
    if (existing.rows.length > 0) {
      return res.json({
        token: issueDecoyRegistrationToken(normalized.email),
        message: 'Basic info validated',
        registrationExpiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      });
    }
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const { token, stored: storedToken } = issueBearerToken();
    const normalizedState = stateTrim || null;
    const normalizedZip = normalized.zip || null;
    const writeDraft=async(client,keys)=>{
    const {rows:insertRows}=await client.query(
      `INSERT INTO pending_registrations (
         token, email, password_hash, first_name, last_name, phone, zip_code,
         address_line1, city, state, country,
         age_confirmed, role, referral_ref, default_mode, signup_intent, signup_return_to, referral_link_code,
         email_blind_index, phone_blind_index
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
       ON CONFLICT (email) DO UPDATE SET
         token = $1, password_hash = $3, first_name = $4, last_name = $5, phone = $6, zip_code = $7,
         address_line1 = $8, city = $9, state = $10, country = $11,
         age_confirmed = $12, role = $13, referral_ref = $14, default_mode = $15,
         email_blind_index = $19, phone_blind_index = $20,
         signup_intent = $16, signup_return_to = $17, referral_link_code = $18, updated_at = NOW(),
         expires_at = NOW() + interval '30 minutes', otp_code = NULL, otp_expires_at = NULL,
         terms_accepted_at = NULL, terms_version = NULL, terms_acceptance_ip = NULL, terms_acceptance_ua = NULL,
         otp_delivery_claim = NULL, otp_delivery_claimed_at = NULL
       RETURNING id, expires_at${keys ? ", token, address_line1, zip_code" : ""}`,
      [
        storedToken, normalized.email, passwordHash, normalized.firstName, normalized.lastName, formattedPhone, normalizedZip,
        normalized.addressLine1, normalized.city, normalizedState, normalized.country,
        normalized.ageConfirmed, dbRole, normalized.ref, storedMode,
        intentFields ? intentFields.intent : null, intentFields ? intentFields.returnTo : null, referralLinkCode,
        blindIndex('contact-email', 'email', normalized.email),
        blindIndex('contact-phone', 'phone', formattedPhone),
      ],
    );
    if(keys){
      if(insertRows.length!==1||insertRows[0].token!==storedToken||insertRows[0].address_line1!==normalized.addressLine1||insertRows[0].zip_code!==normalizedZip)throw Error('Pending registration encryption unavailable');
      await pendingAddress.persistStage(client,insertRows[0],keys);
    }
    return insertRows;
    };
    const insertRows=pendingAddressActivation.dualWrite
      ? await withTransaction(pool,client=>writeDraft(client,pendingAddress.prepareKeys()),'pending_registration_address_write')
      : await writeDraft(pool,null);
    if (insertRows.length === 0) {
      return res.status(500).json({ error: 'Failed to save registration', code: 'registration_failed' });
    }
    res.json({ token, message: 'Basic info validated', registrationExpiresAt: insertRows[0].expires_at || null });
  } catch (err) {
    if (err?.code === '22001') {
      return res.status(400).json({ error: 'One or more registration fields are too long', code: 'validation_failed' });
    }
    logger.error('Start registration error', { err });
    res.status(500).json({ error: 'Registration failed', code: 'registration_failed' });
  }
}

// Reserve issuance separately from the currently delivered challenge. A provider
// failure never replaces the last usable code, and stale sends cannot publish
// over a fresh draft or a replacement reservation.
async function deliverRegistrationOtp(req, token, pending, otp, otpHash, otpExpires, claim) {
  const candidates = bearerTokenCandidates(token);
  try {
    const delivery = await sendOTPEmail(pending.email, otp, resolveRequestLanguage(req));
    if (!delivery || delivery.success === false) return false;
    const result = await pool.query(
      `UPDATE pending_registrations SET otp_code=$2, otp_expires_at=$3, otp_last_sent_at=NOW(),
         otp_delivery_claim=NULL, otp_delivery_claimed_at=NULL
       WHERE token=ANY($1::text[]) AND otp_delivery_claim=$4 AND expires_at>NOW() RETURNING id`,
      [candidates, otpHash, otpExpires, claim]
    );
    return result.rows.length > 0;
  } finally {
    await pool.query(
      'UPDATE pending_registrations SET otp_delivery_claim=NULL, otp_delivery_claimed_at=NULL WHERE token=ANY($1::text[]) AND otp_delivery_claim=$2',
      [candidates, claim]
    );
  }
}
async function acceptTerms(req, res) {
  try {
    const { token, email } = req.body;
    if (!token) return res.status(400).json({ error: 'Token required', code: 'registration_token_required' });
    // A signed decoy token means this email already has an account: answer
    // with the sign-in guidance instead of the false expired-registration
    // 404. No pending row exists for a decoy, so this runs before the lookup.
    if (isDecoyRegistrationToken(token, email)) return decoyRegistrationResponse(res);
    const { rows } = await pool.query(
      `SELECT ${pendingAddress.metadataProjection()} FROM pending_registrations WHERE token = ANY($1::text[]) AND expires_at > NOW()`, [bearerTokenCandidates(token)]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Invalid or expired registration', code: 'registration_expired' });
    const pending = rows[0];
    if (pending.otp_locked_until && new Date(pending.otp_locked_until).getTime() > Date.now()) {
      return registrationLockResponse(res, pending.otp_locked_until);
    }
    const remainingCooldown = pending.otp_last_sent_at
      ? new Date(pending.otp_last_sent_at).getTime() + OTP_RESEND_COOLDOWN_MS - Date.now() : 0;
    if (remainingCooldown > 0) {
      return res.status(429).json({ error: 'Please wait before requesting another code.', code: 'resend_cooldown',
        retryAfterMs: remainingCooldown, ...registrationMetadata(pending) });
    }
    const termsVersion = TERMS_CONFIG?.terms_of_service?.version || '2026-03-20';
    const rawIp = req.ip || req.headers['x-forwarded-for'] || 'unknown';
    // Legacy schemas still define terms_acceptance_ip as VARCHAR(45).
    const ip = hashIP(rawIp)?.slice(0, TERMS_IP_HASH_MAX_LEN) || null;
    const userAgent = req.headers['user-agent'] || '';
    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = hashOtp(otp);
    const claim = crypto.randomUUID();
    const otpExpires = new Date(Date.now() + 15 * 60 * 1000);
    const { rows: claimedTerms } = await pool.query(
      `UPDATE pending_registrations
          SET terms_accepted_at = NOW(), terms_version = $2, terms_acceptance_ip = $3,
              terms_acceptance_ua = $4, otp_delivery_claim = $5, otp_delivery_claimed_at = NOW(),
              signup_device_fingerprint = $6,
              otp_attempts = COALESCE(otp_attempts, 0)
        WHERE token = ANY($1::text[])
          AND expires_at > NOW()
          AND (otp_delivery_claim IS NULL OR otp_delivery_claimed_at < NOW() - interval '5 minutes')
          AND (otp_locked_until IS NULL OR otp_locked_until <= NOW())
          AND (otp_last_sent_at IS NULL
               OR otp_last_sent_at <= NOW() - ($7::int * interval '1 millisecond'))
        RETURNING otp_locked_until`,
      [bearerTokenCandidates(token), termsVersion, ip, userAgent, claim, readDeviceFingerprint(req), OTP_RESEND_COOLDOWN_MS]
    );
    if (!claimedTerms.length) {
      return res.status(429).json({ error: 'Please wait before requesting another code.', code: 'resend_cooldown',
        retryAfterMs: OTP_RESEND_COOLDOWN_MS, ...registrationMetadata(pending) });
    }
    if (!(await deliverRegistrationOtp(req, token, pending, otp, otpHash, otpExpires, claim))) {
      return res.status(503).json({ error: 'Unable to send OTP. Please try again.', code: 'otp_send_failed' });
    }
    const sentAt = new Date();
    res.json({ message: 'Terms accepted, OTP sent', ...registrationMetadata(pending, sentAt, otpExpires) });
  } catch (err) {
    logger.error('Accept terms error', { err });
    res.status(500).json({ error: 'Failed to accept terms', code: 'otp_send_failed' });
  }
}

async function verifyRegistrationOTP(req, res) {
  try {
    const { token, otp, email } = req.body;
    if (!token || !otp) return res.status(400).json({ error: 'Token and OTP required', code: 'otp_required' });
    if (isDecoyRegistrationToken(token, email)) return decoyRegistrationResponse(res);
    const { rows } = await pool.query(
      `SELECT ${pendingAddress.generalProjection()} FROM pending_registrations WHERE token = ANY($1::text[]) AND expires_at > NOW()`, [bearerTokenCandidates(token)]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Invalid or expired registration', code: 'registration_expired' });
    const pending = rows[0];
    // Helper-flow rows (role 'helper' with no default_mode) belong to the
    // helper registration flow, which enforces its own consent gate before
    // account creation. They must not verify through the general endpoint:
    // general-flow helper-mode rows always carry a default_mode, so this
    // rejects only helper-flow rows and leaves legitimate general signups
    // (including helper-mode ones) untouched. 404 matches the not-found
    // response so the filter reveals nothing about the row, and it runs
    // before any OTP comparison or attempt counting.
    if (pending.role === 'helper' && pending.default_mode == null) {
      return res.status(404).json({ error: 'Invalid or expired registration', code: 'registration_expired' });
    }
    if (pending.otp_locked_until && new Date(pending.otp_locked_until) > new Date()) {
      return registrationLockResponse(res, pending.otp_locked_until, 'Too many attempts. Try again later.');
    }
    if (!pending.terms_accepted_at || pending.terms_version !== (TERMS_CONFIG?.terms_of_service?.version || '2026-03-20')) {
      return res.status(409).json({ error: 'Current terms acceptance required', code: 'terms_required' });
    }
    const hashedOTP = hashOtp(otp);
    if (pending.otp_code !== hashedOTP || !pending.otp_expires_at || new Date(pending.otp_expires_at) <= new Date()) {
      const expired = !pending.otp_expires_at || new Date(pending.otp_expires_at).getTime() < Date.now();
      const bumped = await bumpPendingOtpFailure(token);
      if (!bumped) {
        return registrationLockResponse(res, pending.otp_locked_until || new Date(Date.now() + 3600000).toISOString(), 'Too many attempts. Try again later.');
      }
      const newAttempts = bumped.otp_attempts;
      if (newAttempts >= 3) {
        return registrationLockResponse(res, bumped.otp_locked_until || new Date(Date.now() + 3600000).toISOString(), 'Too many failed attempts. Locked for 1 hour.');
      }
      return res.status(400).json({ error: 'Invalid or expired OTP', code: expired ? 'otp_expired' : 'otp_invalid',
        attemptsRemaining: 3 - newAttempts, ...registrationMetadata(pending) });
    }
    const referralCode = crypto.randomBytes(6).toString('hex');
    const { trial_started_at, trial_ends_at } = await trialDefaults();

    // Resolve referrer from pending.referral_ref
    let referrerId = null;
    if (pending.referral_ref) {
      const { rows: refRows } = await pool.query(
        `SELECT id FROM users WHERE referral_code = $1`, [pending.referral_ref]
      );
      if (refRows.length) referrerId = refRows[0].id;
    }

    const cityU = (pending.city || '').trim() || null;
    const countryU = countriesUtil.normalizeCountry(pending.country, 'US');
    // Re-apply the same casing rule used at signup, to be consistent across
    // legacy rows that may have been written before migration 117 ran.
    const rawState = (pending.state || '').trim();
    const stateU = rawState ? normalizedRegistrationRegion(countryU, rawState) : null;
    const preferredCurrency = countriesUtil.getDefaultCurrency(countryU);

    // Carry the user's chosen mode through; derive role from it via the
    // single source of truth in modeRole.js. Falls back to 'customer'/legacy
    // role for pending rows that pre-date migration 270.
    // Progressive access (WP-003): customer-first signup always creates a
    // customer; the intent becomes a resumable application after commit.
    const customerFirstFinalize = accessFlags.customerFirstSignup();
    const pendingDefaultMode = customerFirstFinalize ? 'customer' : normalizeDefaultMode(pending.default_mode);
    const derivedRole = customerFirstFinalize ? 'customer' : pendingDefaultMode
      ? modeRoleUtil.roleForMode(pendingDefaultMode)
      : (pending.role && ['customer', 'helper'].includes(pending.role) ? pending.role : 'customer');
    const pendingRole = derivedRole;

    // D-3100: plaintext, ciphertext and blind indexes from one helper.
    const contact = userContactColumns(generateUserId(), {
      email: pending.email, phone: pending.phone,
    });
    const userResult = await withTransaction(pool, async (client) => {
      const address=pendingAddressActivation.strictRead?await pendingAddress.readVerifiedLocked(client,pending):pending;
      if(!address)throw Error('Pending registration changed');
      const addr1=(address.address_line1||'').trim()||null;
      const result = await client.query(
        `INSERT INTO users (
           email, password_hash, first_name, last_name, phone, zip_code, city, state, address_line1,
           country, preferred_currency,
           role, age_confirmed, email_verified,
           terms_accepted_at, terms_version, terms_acceptance_ip, terms_acceptance_ua, referral_code,
           trial_started_at, trial_ends_at, referred_by,
           onboarding_status, onboarding_completed, profile_completed, tier_selected, terms_accepted,
           contact_completed, membership_tier, default_mode, signup_device_fingerprint,
           email_blind_index, phone_blind_index,
           id, email_encrypted, phone_encrypted
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,
           $10,$11,
           $21,$12,true,
           $13,$14,$15,$16,$17,
           $18,$19,$20,
           'onboarding_complete', TRUE, TRUE, TRUE, TRUE,
           TRUE, 'tier1', $22, $23, $24, $25, $26, $27, $28
         ) RETURNING ${authUserProjection()}`,
        [
          contact.email, pending.password_hash, pending.first_name, pending.last_name, contact.phone, address.zip_code,
          cityU, stateU, addr1,
          countryU, preferredCurrency,
          pending.age_confirmed,
          pending.terms_accepted_at, pending.terms_version, pending.terms_acceptance_ip, pending.terms_acceptance_ua, referralCode,
          trial_started_at, trial_ends_at, referrerId,
          pendingRole, pendingDefaultMode, pending.signup_device_fingerprint || null,
          contact.email_blind_index,
          contact.phone_blind_index,
          contact.id,
          contact.email_encrypted,
          contact.phone_encrypted,
        ]
      );
      await finishUserContactSuccessorWrite(client, contact, result.rows[0]?.id);
      await afterStreetWrite(client,{id:result.rows[0]?.id,expected:{address_line1:addr1,address_line2:null}});
      const growthRole = ['customer', 'helper'].includes(pendingRole) ? pendingRole : 'customer';
      await require('../growth/emit').emitDomainEvent(client, 'account.verified', {
        role: growthRole,
        ...(typeof countryU === 'string' && /^[A-Z]{2}$/.test(countryU) ? { country: countryU } : {}),
      }, { userId: result.rows[0]?.id, req });
      // Slice 1 (D-1233): the signup verification itself unlocks any
      // invite addressed to this email, in the same transaction that
      // creates the verified account. An account that never verifies
      // gets nothing: this code only runs on a correct OTP.
      const minted = await require('../services/access/inviteAutoGrant').mintVerifiedInviteGrants(client, { userId: result.rows[0]?.id, email: pending.email });
      return { rows: result.rows.map(row => contactRead.hydrate(row, ['email', 'phone'])), minted };
    }, 'customer_registration_verified_growth');
    const user = userResult.rows[0];
    const minted = userResult.minted || { feature: [], investor: [] };
    if (minted.feature?.length || minted.investor?.length) {
      try { require('../services/access/featureRegistry').invalidateUser(user.id); } catch { /* cache only; grants are already committed */ }
    }
    // Mint the universal entity ID (migration 670). This path is not wrapped
    // in an explicit transaction, so mint best-effort: a failure must never
    // break signup. The ID self-heals on first GET /api/entities/me.
    try {
      const { getOrMintEntityId } = require('../lib/entityIds');
      await getOrMintEntityId(pool, 'person', user.id);
    } catch (entityErr) {
      logger.warn('Entity ID mint failed after verified registration', { userId: user.id, error: entityErr.message });
    }
    invalidateGuestHistoryAccessCodesForEmail(user.email).catch((claimErr) =>
      logger.warn('Failed to invalidate guest chat access codes after verified registration', { userId: user.id, error: claimErr.message })
    );
    // Review P1-4-F01: attach the customer's prior guest quote requests so
    // they can manage them (my requests, accept/schedule/change). The helper
    // never throws, so signup cannot break here.
    claimGuestQuoteRequestsForUser(user.id, user.email);
    // Dec 1 audit batch (A5): attach prior guest career applications the
    // same way, once the email is verified on the account.
    claimGuestApplications(pool, user);
    const { rows: delRows } = await pool.query('DELETE FROM pending_registrations WHERE token = ANY($1::text[]) RETURNING id', [bearerTokenCandidates(token)]);
    if (delRows.length === 0) {
      // Pentest fix: the pending-registration token is bearer-equivalent;
      // it must not be written to logs.
      logger.warn('Pending registration cleanup failed', { userId: user.id });
    }

    // If the chosen mode is a helper-class mode (helper / business_owner /
    // consultant / tool_owner), seed the helper_profiles row so the user can
    // immediately start using helper features. is_listed=FALSE keeps them
    // out of the public directory until they explicitly go online.
    if (pendingRole === 'helper') {
      const { rows: hpRows } = await pool.query(
        `INSERT INTO helper_profiles (user_id, is_listed)
         VALUES ($1, FALSE)
         ON CONFLICT (user_id) DO NOTHING
         RETURNING id`,
        [user.id],
      );
      // Mint the helper-profile entity ID + acts_as link (best-effort, see above).
      try {
        const { getOrMintEntityId, grantLink } = require('../lib/entityIds');
        const personId = await getOrMintEntityId(pool, 'person', user.id);
        let profileId = hpRows[0]?.id;
        if (!profileId) {
          const { rows: existing } = await pool.query(
            'SELECT id FROM helper_profiles WHERE user_id = $1', [user.id]
          );
          profileId = existing[0]?.id;
        }
        if (profileId) {
          const profilePublicId = await getOrMintEntityId(pool, 'helper_profile', profileId);
          await grantLink(pool, { subjectId: personId, objectId: profilePublicId, relation: 'acts_as' });
        }
      } catch (entityErr) {
        logger.warn('Entity ID mint failed for seeded helper profile', { userId: user.id, error: entityErr.message });
      }
    }

    // Increment referrer signup count (non-fatal). P2-6-F12: the reward
    // itself is NOT granted here. The program promises the reward for a
    // friend who "signs up and completes their first job", and granting at
    // registration let one actor farm $5 per throwaway email with no value
    // event. The grant now happens only on the first-completed-job value
    // event in jobController.afterJobCompleted, which is idempotent per
    // referred user.
    if (referrerId) {
      await pool.query(
        `UPDATE users SET referrals_count = referrals_count + 1 WHERE id = $1`, [referrerId]
      ).catch(err => logger.error('Failed to increment referrals_count', { err }));
    }

    // Slice 6b (D-822): record the referral-link signup attribution.
    // Best effort and never fatal to signup: the link is re-resolved
    // (still active, still the referrer's program) and a missing or
    // archived link simply records nothing. No money moves here.
    if (referrerId && pending.referral_link_code) {
      await recordReferralAttribution(pool, {
        linkCode: pending.referral_link_code,
        referrerId,
        referredUserId: user.id,
      });
    }

    // Grant 1-year free trial on all paid templates (fire-and-forget)
    grantFreeTrialToUser(user.id).catch(err =>
      logger.error('Template free trial grant failed on registration', { userId: user.id, err: err.message })
    );

    // Seed user_consents so TermsGate doesn't fire immediately after signup.
    // We already recorded terms acceptance in pending_registrations; mirror it
    // here so the version-comparison logic in TermsGate is satisfied.
    try {
      const regIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim()
        || req.socket?.remoteAddress || req.ip || null;
      const regUa = req.headers['user-agent'] || null;
      const regIpHash = hashIP(regIp);
      for (const type of ['terms_of_service', 'privacy_policy']) {
        const version = TERMS_CONFIG[type]?.version;
        if (!version) continue;
        await pool.query(
          `INSERT INTO user_consents (user_id, consent_type, version, ip_hash, user_agent)
           VALUES ($1, $2, $3, $4, $5)`,
          [user.id, type, version, regIpHash, regUa]
        );
      }
    } catch (consentErr) {
      logger.warn('Failed to seed registration consent', { userId: user.id, error: consentErr.message });
    }

    const tokens = generateTokens(user);
    const issued = await insertSession(pool, { user, tokens });
    setIssuedSessionCookies(res, tokens, issued);
    await issueSessionCsrf(res, user.id, tokens.sid);
    const accessContinuation = customerFirstFinalize ? await signupIntent.finalize(user.id, pending) : undefined;
    res.status(201).json({
      user: formatAuthUser(user), ...bodyTokens(req, tokens),
      ...(accessContinuation ? { access: accessContinuation } : {}),
    });
  } catch (err) {
    // A concurrent finalize already created this account (unique email).
    if (err && err.code === '23505' && /email/.test(String(err.constraint || err.detail || ''))) {
      return res.status(409).json({ error: 'This account was already created. Please sign in.', code: 'account_already_created' });
    }
    logger.error('Verify registration OTP error', { err });
    res.status(500).json({ error: 'Verification failed', code: 'verification_failed' });
  }
}

async function resendRegistrationOTP(req, res) {
  try {
    const { token, email } = req.body;
    if (isDecoyRegistrationToken(token, email)) return decoyRegistrationResponse(res);
    const { rows } = await pool.query(
      `SELECT ${pendingAddress.metadataProjection()} FROM pending_registrations WHERE token = ANY($1::text[]) AND expires_at > NOW()`, [bearerTokenCandidates(token)]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Invalid or expired registration', code: 'registration_expired' });
    const pending = rows[0];
    if (!pending.terms_accepted_at || pending.terms_version !== TERMS_CONFIG.terms_of_service.version) {
      return res.status(409).json({ error: 'Current terms acceptance required', code: 'terms_required' });
    }
    // H10: an active OTP lockout survives re-requests; requesting a new code
    // must not clear it (previously otp_attempts was reset to 0 here).
    if (pending.otp_locked_until && new Date(pending.otp_locked_until) > new Date()) {
      return registrationLockResponse(res, pending.otp_locked_until);
    }
    // H10: per-registration send cooldown.
    if (pending.otp_last_sent_at
        && Date.now() - new Date(pending.otp_last_sent_at).getTime() < OTP_RESEND_COOLDOWN_MS) {
      return res.status(429).json({ error: 'Please wait before requesting another code.', code: 'resend_cooldown',
        retryAfterMs: OTP_RESEND_COOLDOWN_MS - (Date.now() - new Date(pending.otp_last_sent_at).getTime()),
        ...registrationMetadata(pending) });
    }
    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = hashOtp(otp);
    const claim = crypto.randomUUID();
    const otpExpires = new Date(Date.now() + 15 * 60 * 1000);
    const { rows: claimedResend } = await pool.query(
      `UPDATE pending_registrations
          SET otp_delivery_claim = $2, otp_delivery_claimed_at = NOW()
        WHERE token = ANY($1::text[])
          AND expires_at > NOW() AND terms_accepted_at IS NOT NULL AND terms_version = $3
          AND (otp_delivery_claim IS NULL OR otp_delivery_claimed_at < NOW() - interval '5 minutes')
          AND (otp_locked_until IS NULL OR otp_locked_until <= NOW())
          AND (otp_last_sent_at IS NULL
               OR otp_last_sent_at <= NOW() - ($4::int * interval '1 millisecond'))
        RETURNING id`,
      [bearerTokenCandidates(token), claim, TERMS_CONFIG?.terms_of_service?.version || '2026-03-20', OTP_RESEND_COOLDOWN_MS]
    );
    if (!claimedResend.length) {
      return res.status(429).json({ error: 'Please wait before requesting another code.', code: 'resend_cooldown',
        retryAfterMs: OTP_RESEND_COOLDOWN_MS, ...registrationMetadata(pending) });
    }
    // P3-3-F16: the resend cooldown must only start after the new code was
    // actually delivered. Writing otp_last_sent_at before the send meant a
    // provider outage still blocked the retry for 60s.
    if (!(await deliverRegistrationOtp(req, token, pending, otp, otpHash, otpExpires, claim))) {
      return res.status(503).json({ error: 'Unable to send OTP. Please try again.', code: 'otp_send_failed' });
    }
    const sentAt = new Date();
    res.json({ message: 'OTP resent', ...registrationMetadata(pending, sentAt, otpExpires) });
  } catch (err) {
    logger.error('Resend OTP error', { err });
    res.status(500).json({ error: 'Failed to resend OTP', code: 'otp_send_failed' });
  }
}

// G-31: resume a signup on a second device. The pre-OTP draft is already
// persisted server-side by register/start (pending_registrations holds every
// typed field; only the token lived in sessionStorage on device 1). The
// emailed OTP is the proof of ownership for the resume: the caller presents
// the email + the code from their inbox, and gets back the token plus the
// draft fields. The password is never returned (the hash stays server-side;
// verification needs no password) and the OTP is not consumed here, so the
// caller still completes verify-otp with the same code. Failed resumes
// share verify-otp's attempt counter and lockout, and an unknown email
// answers with the same generic code as a wrong code, so the endpoint does
// not become an email-existence oracle.
async function resumeRegistration(req, res) {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
    const invalid = () => res.status(400).json({ error: 'Invalid or expired code', code: 'otp_invalid' });
    if (!email || !otp) return invalid();
    const { rows } = await pool.query(
      `SELECT ${pendingAddress.resumeProjection()} FROM pending_registrations
        WHERE (email_blind_index = $2 OR email = $1) AND expires_at > NOW()
        ORDER BY updated_at DESC LIMIT 1`,
      [email, blindIndex('contact-email', 'email', email)],
    );
    if (rows.length === 0) return invalid();
    const pending = rows[0];
    // Helper-flow rows never verify through the general endpoint.
    if (pending.role === 'helper' && pending.default_mode == null) return invalid();
    if (pending.otp_locked_until && new Date(pending.otp_locked_until) > new Date()) {
      return registrationLockResponse(res, pending.otp_locked_until, 'Too many attempts. Try again later.');
    }
    const hashedOTP = hashOtp(otp);
    if (pending.otp_code !== hashedOTP || !pending.otp_expires_at || new Date(pending.otp_expires_at) <= new Date()) {
      const expired = !pending.otp_expires_at || new Date(pending.otp_expires_at).getTime() < Date.now();
      const bumped = await bumpPendingOtpFailure(pending.token);
      if (!bumped) {
        return registrationLockResponse(res, pending.otp_locked_until || new Date(Date.now() + 3600000).toISOString(), 'Too many attempts. Try again later.');
      }
      const newAttempts = bumped.otp_attempts;
      if (newAttempts >= 3) {
        return registrationLockResponse(res, bumped.otp_locked_until || new Date(Date.now() + 3600000).toISOString(), 'Too many failed attempts. Locked for 1 hour.');
      }
      return res.status(400).json({ error: 'Invalid or expired OTP', code: expired ? 'otp_expired' : 'otp_invalid',
        attemptsRemaining: 3 - newAttempts, ...registrationMetadata(pending) });
    }
    // The stored token is a hash (D-2640) and cannot be handed back, so
    // resume rotates it: the OTP proof mints a fresh token, guarded on
    // the exact stored form so a racing resume cannot both win.
    const rotated = issueBearerToken();
    const rotate=async client=>{
      const address=pendingAddressActivation.strictRead?await pendingAddress.readVerifiedLocked(client,pending,{resume:true}):pending;
      if(!address)return {rotatedCount:0,address:null};
      const {rowCount:rotatedCount}=await client.query(
        'UPDATE pending_registrations SET token = $1 WHERE id = $2 AND token = $3',
        [rotated.stored,pending.id,pending.token]);
      return {rotatedCount,address};
    };
    const {rotatedCount,address}=pendingAddressActivation.strictRead
      ? await withTransaction(pool,rotate,'pending_registration_address_resume')
      : await rotate(pool);
    if (!rotatedCount) return invalid();
    // Deliberately no password and no OTP in the response.
    return res.json({
      token: rotated.token,
      otpSent: true,
      draft: {
        firstName: pending.first_name || '',
        lastName: pending.last_name || '',
        phone: pending.phone || '',
        country: pending.country || '',
        addressLine1: address.address_line1 || '',
        city: pending.city || '',
        state: pending.state || '',
        zipCode: address.zip_code || '',
        signupIntent: pending.signup_intent || 'find_help',
        ageConfirmed: pending.age_confirmed === true,
      },
      ...registrationMetadata(pending),
    });
  } catch (err) {
    logger.error('Resume registration error', { err });
    res.status(500).json({ error: 'Failed to resume signup', code: 'resume_failed' });
  }
}

// Password reset flow
async function forgotPassword(req, res) {
  try {
    const { email } = recoveryContactRead.encrypted ? (req.body || {}) : req.body;
    if (recoveryContactRead.encrypted && typeof email !== 'string') return res.status(400).json({
      error: 'validation_failed', fields: { email: 'Must be a valid email address' },
    });
    const errs = validate(req.body, { email: [rules.required, rules.email] });
    if (errs) return res.status(400).json({ error: 'validation_failed', fields: errs });

    const normalizedEmail = email.toLowerCase().trim();
    const lookup = recoveryContactRead.emailLookup(normalizedEmail);
    const { rows: rawRows } = await pool.query(
      `SELECT id, ${recoveryContactRead.project(['email'])}, preferred_language, contact_credential_generation FROM users WHERE ${lookup.where} AND is_active IS TRUE AND deleted_at IS NULL`,
      lookup.params
    );
    const rows = recoveryContactRead.encrypted && rawRows.length !== 1 ? [] : rawRows.map(row => recoveryContactRead.hydrate(row, ['email'], { matchedEmail: normalizedEmail }));

    // Respond with the same message regardless of account existence.
    const genericResponse = {
      message: 'If that email exists, a reset link has been sent.'
    };

    if (!rows[0]) {
      return res.json(genericResponse);
    }

    const { token: resetToken, stored: resetTokenHash } = issueBearerToken();
    const resetExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
    // D-2640: store only the v1 bearer hash; plaintext travels in the link.
    const { rows: claimed } = await pool.query(
      `UPDATE users
       SET reset_token = $1, reset_token_expires = $2, updated_at = NOW()
       WHERE id = $3 AND contact_credential_generation = $4 AND is_active IS TRUE AND deleted_at IS NULL${recoveryContactRead.encrypted ? ' AND email_blind_index = $5 AND email_encrypted = $6' : ''}
       RETURNING id`,
      [resetTokenHash, resetExpires, rows[0].id, rows[0].contact_credential_generation, ...(recoveryContactRead.encrypted ? [lookup.params[0], rawRows[0].email_encrypted] : [])]
    );

    // The row update serializes with contact changes and deactivation/deletion. A lost claim
    // must not send an unusable link or reveal account existence.
    if (!claimed.length || (recoveryContactRead.encrypted && (claimed.length !== 1 || claimed[0].id !== rows[0].id))) return res.json(genericResponse);

    const appUrl = process.env.APP_URL || process.env.CLIENT_URL || '';
    const resetUrl = `${appUrl.replace(/\/$/, '')}/reset-password/${resetToken}`;
    if (recoveryContactRead.encrypted && !(await recheckRecoveryDelivery(pool, {
      kind: 'reset', userId: rows[0].id, generation: rows[0].contact_credential_generation,
      stored: resetTokenHash, expiresAt: resetExpires, emailIndex: lookup.params[0], emailCipher: rawRows[0].email_encrypted,
    }))) return res.json(genericResponse);
    await sendPasswordResetEmail(rows[0].email, resetUrl, rows[0].preferred_language);

    return res.json(genericResponse);
  } catch (err) {
    if (recoveryContactRead.encrypted) {
      logger.warn('Password reset issuance unavailable');
      return res.json({ message: 'If that email exists, a reset link has been sent.' });
    }
    logger.error('Forgot password error', { err });
    return res.status(500).json({ error: 'Failed to process password reset request' });
  }
}

async function resetPassword(req, res) {
  try {
    const { token, password } = req.body;
    if (!token || !password) {
      return res.status(400).json({ error: 'Token and password are required' });
    }
    if (!isSignupPasswordValid(password)) {
      return res.status(400).json({
        error: 'validation_failed',
        fields: { password: 'Use 8–128 characters and at least two of uppercase letters, numbers, and symbols' },
      });
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    // D-2640 dual-read: v1 hash or legacy bare SHA-256; reset tokens
    // were never plaintext, so plaintext stays out of the query.
    const presentedTokenCandidates = bearerTokenCandidates(token, { legacyPlaintext: false });
    // Lock and re-check eligibility before any token revocation. A concurrent
    // deactivation, deletion, or token replacement that wins the row lock
    // must not revoke credentials or mutate the account.
    const { rows } = await withTransaction(pool, async (client) => {
      const { rows: resetUsers } = await client.query(
        `SELECT id FROM users
         WHERE reset_token = ANY($1::text[])
           AND reset_token_expires > NOW()
           AND is_active IS TRUE AND deleted_at IS NULL
         FOR UPDATE`,
        [presentedTokenCandidates],
      );
      if (resetUsers.length !== 1) return { rows: [] };

      // Fail closed if distributed revocation is unavailable, rolling back
      // the transaction before any password/session/passkey state changes.
      await tokenRevocationService.revokeAllUserTokens(resetUsers[0].id);

      const result = await client.query(
        `UPDATE users
         SET password_hash = $1,
             reset_token = NULL,
             reset_token_expires = NULL,
             updated_at = NOW()
         WHERE id = $3
           AND reset_token = ANY($2::text[])
           AND reset_token_expires > NOW()
           AND is_active IS TRUE AND deleted_at IS NULL
         RETURNING id`,
        [passwordHash, presentedTokenCandidates, resetUsers[0].id]
      );
      if (!result.rows.length) return result;

      // Password, refresh sessions, passkeys, and planted TOTP state must
      // commit together or roll back together.
      await client.query('UPDATE sessions SET is_valid = false, is_revoked = true WHERE user_id = $1', [result.rows[0].id]);
      await client.query(
        'UPDATE user_passkeys SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL',
        [result.rows[0].id]
      );
      await client.query(
        'UPDATE admin_passkeys SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL',
        [result.rows[0].id]
      );
      // M-1 / D-2418: email reset revokes planted passkeys but keeps the
      // account holder's TOTP and backup codes. Login still requires 2FA;
      // lost-authenticator recovery uses backup codes or support-assisted
      // disable via the existing admin path.
      return result;
    }, 'password_reset');

    if (rows.length === 0) {
      return res.status(400).json({ error: 'Reset link is invalid or expired.' });
    }

    // FIX #10 & #11: Audit log password reset
    const { ipAddress, userAgent } = extractRequestDetails(req);
    logSecurityEvent('password_reset', {
      userId: rows[0].id,
      resourceType: 'user_account',
      resourceId: rows[0].id,
      details: { method: 'token' },
      ipAddress,
      userAgent,
      status: 'success'
    }).catch(() => {});

    return res.json({ message: 'Password reset successful.' });
  } catch (err) {
    if (err?.code === 'token_revocation_unavailable') {
      return res.status(503).json({
        error: 'Password reset is temporarily unavailable. Please retry.',
        code: 'token_revocation_unavailable',
        retryable: true,
      });
    }
    logger.error('Reset password error', { err });
    return res.status(500).json({ error: 'Failed to reset password' });
  }
}

// ===== SETTINGS PAGE ENDPOINTS =====
async function getMe(req, res) {
  try {
    return res.json({
      success: true,
      // Audit fix (finding 35): let the client know this session is
      // impersonated so admin UIs can show the banner / block sensitive
      // actions (req.impersonatedBy is stamped by the auth middleware).
      isImpersonated: Boolean(req.impersonatedBy),
      user: formatAuthUser(req.user)
    });
  } catch (err) {
    logger.error('Get me error', { err });
    res.status(500).json({ error: 'Failed to fetch profile' });
  }
}

// Independent source-OFF profile-write cohort. Existing required auth
// remains the authority; the locked row must still be its exact owner.
function selfProfileGeneration(value) {
  if (typeof value !== 'string' || !/^\d{1,19}$/.test(value) || BigInt(value) > 9223372036854775807n)
    throw new AppError('Profile state changed', 409, 'profile_state_conflict');
  return BigInt(value);
}

async function updateProfile(req, res) {
  const client = await pool.connect();
  const strictProfile = selfProfileContactRead.encrypted;
  try {
    if (strictProfile && (!req.user || typeof req.user.id !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(req.user.id) ||
        req.isImpersonated || req.impersonatedBy != null || req.impersonationJti != null ||
        req.user.internal_access_id != null || req.user.internal_access_route != null ||
        req.user.practice_world_id != null || req.user.practice_persona != null || isPracticeMode())) {
      return res.status(403).json({error:'profile_access_denied'});
    }
    const { phone, zip_code, zipcode, display_name_preference, default_mode, preferred_language, bio, profile_photo_url,
      address_line1, address_line2, city, state, country } = req.body;
    // Address: each field is optional. Omitted (undefined/null) leaves it untouched;
    // provided (even '') sets it, with '' clearing to NULL. Country, when
    // provided, must be a supported code and is rejected when empty/invalid;
    // omitted keeps the stored country. State and postal code validate against
    // the effective country (provided or stored), mirroring registration rules.
    let countryCode;
    if (country !== undefined && country !== null) {
      const upper = String(country).trim().toUpperCase();
      if (!countriesUtil.isValidCountry(upper)) {
        return res.status(400).json({ error: 'invalid_country' });
      }
      countryCode = upper;
    }
    const effectiveCountry = countryCode || req.user.country || 'US';

    function addressText(raw, max, errorCode) {
      if (raw === undefined || raw === null) return undefined;
      const v = String(raw).trim();
      if (v.length > max) return { error: errorCode };
      return { value: v === '' ? null : v };
    }

    const line1 = addressText(address_line1, 255, 'address_line1_too_long');
    const line2 = addressText(address_line2, 255, 'address_line2_too_long');
    const cityVal = addressText(city, 100, 'city_too_long');
    for (const parsed of [line1, line2, cityVal]) {
      if (parsed && parsed.error) return res.status(400).json({ error: parsed.error });
    }

    let stateValue;
    if (state !== undefined && state !== null) {
      const rawState = String(state).trim();
      if (rawState.length > 100) {
        return res.status(400).json({ error: 'state_too_long' });
      }
      if (rawState === '') {
        stateValue = null;
      } else {
        const regionList = countriesUtil.getRegions(effectiveCountry);
        const usesRegionCodes = Array.isArray(regionList)
          && regionList.every((r) => /^[A-Z]{2,3}$/.test(String(r)));
        const normalizedState = usesRegionCodes ? rawState.toUpperCase() : rawState;
        if (countriesUtil.hasRegions(effectiveCountry)
          && !countriesUtil.isValidRegion(effectiveCountry, normalizedState)) {
          return res.status(400).json({ error: 'invalid_state' });
        }
        stateValue = normalizedState;
      }
    }

    let zipValue;
    const rawZip = zip_code !== undefined ? zip_code : zipcode;
    if (rawZip !== undefined && rawZip !== null) {
      const v = String(rawZip).trim();
      if (v.length > 20) {
        return res.status(400).json({ error: 'postal_code_too_long' });
      }
      if (v !== '' && !countriesUtil.isValidPostal(effectiveCountry, v)) {
        return res.status(400).json({ error: 'invalid_postal_code' });
      }
      zipValue = v === '' ? null : v;
    }
    const requestedMode = default_mode === undefined || default_mode === null
      ? null
      : String(default_mode);
    const currentRole = req.user.role;
    const currentMode = req.user.default_mode || (
      ['admin', 'super_admin'].includes(currentRole)
        ? 'admin'
        : ['helper', 'helper_pro', 'broker'].includes(currentRole)
          ? 'helper'
          : 'customer'
    );

    if (requestedMode && !modeRoleUtil.isValidMode(requestedMode)) {
      return res.status(400).json({ error: 'invalid_mode' });
    }

    const VALID_PREFS = ['full_name', 'first_name', 'business_name'];
    const pref = VALID_PREFS.includes(display_name_preference) ? display_name_preference : undefined;
    const preferredLang = normalizeSupportedLanguage(preferred_language);

    // Bio: optional, trimmed, max 500 chars. Provided (even empty) means set it.
    let bioValue;
    if (bio !== undefined && bio !== null) {
      bioValue = String(bio).trim();
      if (bioValue.length > 500) {
        return res.status(400).json({ error: 'bio_too_long' });
      }
    }
    // Photo URL: undefined/null = leave unchanged; '' = clear; otherwise must be http(s) and <= 500 chars.
    let photoValue;
    if (profile_photo_url !== undefined && profile_photo_url !== null) {
      const trimmed = String(profile_photo_url).trim();
      if (trimmed === '') {
        photoValue = null;
      } else {
        if (trimmed.length > 500 || !/^https?:\/\//i.test(trimmed)) {
          return res.status(400).json({ error: 'invalid_profile_photo_url' });
        }
        photoValue = trimmed;
      }
    }

    // default_mode through updateProfile is a convenience for clients that
    // want to do everything in one PATCH. The actual switch goes through
    // applyModeSwitch so role + default_mode + helper_profiles row +
    // calling-session-only invalidation all happen atomically — same code
    // path as /switch-role.
    let updatedUser = null;
    let didModeSwitch = false;
    let modeChangeIgnored = null;
    let modeTokens = null;
    let modeIssued = null;
    await client.query('BEGIN');
    let lockedProfile;
    let oldGeneration;
    let strictPhone = phone;
    if (strictProfile) {
      // Own this row before any role/mode or phone decision. Existing
      // auth/support exemptions do not authorize a restricted profile write.
      const {rows: locked} = await client.query(
        `SELECT id, role, default_mode, country, ${selfProfileContactRead.project(['email','phone'])},
                phone_verified, phone_verified_at, contact_credential_generation::text AS profile_generation
           FROM users WHERE id=$1 AND deleted_at IS NULL AND is_active IS TRUE
             AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL
             AND is_restricted IS NOT TRUE
             AND (is_suspended IS NOT TRUE OR (suspended_until IS NOT NULL AND suspended_until<=NOW()))
           FOR UPDATE`, [req.user.id]);
      if (locked.length !== 1 || locked[0].id !== req.user.id || locked[0].role !== currentRole ||
          (locked[0].default_mode || (['admin','super_admin'].includes(locked[0].role) ? 'admin' :
            ['helper','helper_pro','broker'].includes(locked[0].role) ? 'helper' : 'customer')) !== currentMode ||
          (locked[0].country || 'US') !== (req.user.country || 'US')) {
        throw new AppError('Profile state changed', 409, 'profile_state_conflict');
      }
      lockedProfile = selfProfileContactRead.hydrate(locked[0], ['email','phone'], {rowId:req.user.id});
      oldGeneration = selfProfileGeneration(lockedProfile.profile_generation);
      if (strictPhone !== undefined && strictPhone !== null && typeof strictPhone !== 'string')
        throw new AppError('Invalid phone', 400, 'invalid_phone');
      strictPhone = typeof strictPhone === 'string' ? strictPhone.trim() : null;
      if (!strictPhone || strictPhone === lockedProfile.phone) strictPhone = null;
      else {
        const digits = strictPhone.replace(/\D/g,'');
        if (!/^\+?[0-9(). -]+$/.test(strictPhone) || digits.length<7 || digits.length>15)
          throw new AppError('Invalid phone', 400, 'invalid_phone');
      }
    }
    if (requestedMode && requestedMode !== currentMode) {
      if (requestedMode === 'admin' && !['admin', 'super_admin'].includes(currentRole)) {
        await client.query('ROLLBACK');
        return res.status(403).json({
          error: 'mode_not_granted',
          message: 'Admin mode is only available to administrators.',
        });
      }

      if (modeRoleUtil.isGrantedMode(requestedMode) && !['admin', 'super_admin'].includes(currentRole)) {
        const memberRole = ({
          business_manager: 'manager',
          business_representative: 'representative',
          business_employee: 'employee',
          business_support_agent: 'support_agent',
        })[requestedMode];
        const { rows: memberships } = await client.query(
          `SELECT id FROM business_members
             WHERE user_id = $1 AND role = $2 AND status = 'active'
             LIMIT 1`,
          [req.user.id, memberRole],
        );
        if (memberships.length === 0) {
          await client.query('ROLLBACK');
          return res.status(403).json({
            error: 'mode_not_granted',
            message: `You don't have an active "${memberRole}" membership on any workspace.`,
          });
        }
      }

      // WP-005: under progressive access a profile write never raises
      // authority. A mode that would need an unheld capability is ignored
      // (the rest of the profile still saves) and reported back.
      const gate = await accessModeGate.checkModeChange(
        { userId: req.user.id, currentRole, targetMode: requestedMode }, client,
      );
      if (!gate.allowed) {
        modeChangeIgnored = { code: gate.code, capability: gate.capability };
      } else {
        if (strictProfile && !sessionContactRead.encrypted)
          throw new AppError('Profile state changed', 409, 'profile_state_conflict');
        updatedUser = strictProfile
          ? await modeRoleUtil.applyModeSwitchForLogin(client, req.user.id, requestedMode)
          : await modeRoleUtil.applyModeSwitch(client, req.user.id, requestedMode);
        if (!updatedUser || (strictProfile && updatedUser.id !== req.user.id)) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'state_conflict' });
        }
        didModeSwitch = true;
      }
    }

    // P2-8-F11: changing the phone number must reset phone_verified. A
    // verification tied to the old number must not carry over to a new,
    // unverified number. Digit-normalized comparison so a formatting-only
    // edit does not force re-verification.
    let phoneChanged = false;
    if (strictProfile) {
      phoneChanged = Boolean(strictPhone && (!lockedProfile.phone ||
        contactNormalizers.phone(strictPhone) !== contactNormalizers.phone(lockedProfile.phone)));
    } else if (phone) {
      const { rows: phoneRows } = await client.query(
        `SELECT ${contactRead.encrypted ? 'id, ' : ''}${contactRead.project(['phone'])} FROM users WHERE id = $1`,
        [req.user.id]
      );
      const digits = (v) => String(v || '').replace(/[^0-9]/g, '');
      phoneChanged = digits(phone) !== digits(contactRead.hydrate(phoneRows[0], ['phone'])?.phone);
    }

    // D-3100: a supplied phone dual-writes ciphertext + blind index;
    // an omitted phone (NULL) keeps the existing representations.
    const nextPhone = strictProfile ? strictPhone : phone;
    const contact = nextPhone
      ? userContactColumns(req.user.id, { phone: nextPhone })
      : null;
    const setFragments = [
      'phone = COALESCE($1, phone)',
      'phone_encrypted = CASE WHEN $1::text IS NULL THEN phone_encrypted ELSE $4 END',
      'phone_blind_index = CASE WHEN $1::text IS NULL THEN phone_blind_index ELSE $5 END',
      'display_name_preference = COALESCE($2, display_name_preference)',
      'preferred_language = COALESCE($3, preferred_language)',
    ];
    if (phoneChanged) {
      setFragments.push('phone_verified = FALSE', 'phone_verified_at = NULL');
    }
    const updateParams = [
      contact ? contact.phone : null, pref || null, preferredLang || null,
      contact ? contact.phone_encrypted : null,
      contact ? contact.phone_blind_index : null,
    ];
    if (bioValue !== undefined) {
      setFragments.push(`bio = $${updateParams.length + 1}`);
      updateParams.push(bioValue || null);
    }
    if (photoValue !== undefined) {
      if (photoValue === null) {
        setFragments.push('profile_photo_url = NULL');
      } else {
        setFragments.push(`profile_photo_url = $${updateParams.length + 1}`);
        updateParams.push(photoValue);
      }
    }
    const addressSets = [
      ['address_line1', line1 && line1.value],
      ['address_line2', line2 && line2.value],
      ['city', cityVal && cityVal.value],
      ['state', stateValue],
      ['zip_code', zipValue],
      ['country', countryCode],
    ];
    for (const [column, value] of addressSets) {
      if (value === undefined) continue;
      if (value === null) {
        setFragments.push(`${column} = NULL`);
      } else {
        setFragments.push(`${column} = $${updateParams.length + 1}`);
        updateParams.push(value);
      }
    }
    updateParams.push(req.user.id);
    const profileOwnerParam = updateParams.length;
    if (strictProfile) updateParams.push(oldGeneration.toString());
    const { rows } = await client.query(
      `UPDATE users
       SET ${setFragments.join(',\n           ')},
           updated_at = NOW()
       WHERE id = $${profileOwnerParam}${strictProfile ? ` AND contact_credential_generation = $${updateParams.length}::bigint AND deleted_at IS NULL AND is_active IS TRUE
         AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL AND is_restricted IS NOT TRUE
         AND (is_suspended IS NOT TRUE OR (suspended_until IS NOT NULL AND suspended_until<=NOW()))` : ''}
       RETURNING ${strictProfile ? selfProfileUserProjection()+', phone_verified, phone_verified_at, contact_credential_generation::text AS profile_generation' : authUserProjection()}`,
      updateParams
    );
    let strictFinal;
    if (strictProfile) {
      if (rows.length !== 1 || rows[0].id !== req.user.id ||
          rows[0].role !== (didModeSwitch ? updatedUser.role : lockedProfile.role))
        throw new AppError('Profile state changed',409,'profile_state_conflict');
      strictFinal = selfProfileContactRead.hydrate(rows[0], ['email','phone'], {rowId:req.user.id});
      if (selfProfileGeneration(strictFinal.profile_generation) !== oldGeneration+(contact?.phone?1n:0n) ||
          strictFinal.email!==lockedProfile.email || strictFinal.phone!==(contact?.phone || lockedProfile.phone) ||
          (phoneChanged ? strictFinal.phone_verified!==false || strictFinal.phone_verified_at!==null :
            strictFinal.phone_verified!==lockedProfile.phone_verified ||
            (strictFinal.phone_verified_at==null?null:new Date(strictFinal.phone_verified_at).getTime())!==
            (lockedProfile.phone_verified_at==null?null:new Date(lockedProfile.phone_verified_at).getTime())))
        throw new AppError('Profile state changed',409,'profile_state_conflict');
      delete strictFinal.profile_generation;
      delete strictFinal.phone_verified;
      delete strictFinal.phone_verified_at;
    }
    if (contact?.phone && rows[0]) await finishUserContactSuccessorWrite(client, contact, rows[0].id);
    const streetTouched=Object.fromEntries(addressSets.filter(([field,value])=>['address_line1','address_line2'].includes(field)&&value!==undefined));
    if (Object.keys(streetTouched).length&&rows[0]) await afterStreetWrite(client,{id:rows[0].id,expected:streetTouched});
    const finalProfile = strictProfile ? strictFinal : contactRead.hydrate(rows[0], ['email', 'phone']);
    const finalRow = didModeSwitch && updatedUser ? { ...updatedUser, ...finalProfile } : finalProfile;

    if (didModeSwitch) {
      const tokens = generateTokens(finalRow);
      // G-28: only the calling session is revoked; other devices keep theirs.
      // D-2760: the re-mint continues the family (remember-me + absolute).
      const callingSession = await currentSessionForModeSwitch(req);
      await modeRoleUtil.invalidateCurrentSession(client, req.user.id, callingSession?.id || null);
      modeIssued = await insertSession(client, {
        user: finalRow, tokens, ...familyContinuity(callingSession),
      });
      modeTokens = tokens;
    }
    await client.query('COMMIT');

    if (modeTokens) {
      setIssuedSessionCookies(res, modeTokens, modeIssued);
      await issueSessionCsrf(res, finalRow.id, modeTokens.sid);
    }

    res.json({
      success: true,
      user: formatAuthUser(finalRow),
      mode_switched: didModeSwitch,
      ...(modeChangeIgnored ? { mode_change_ignored: modeChangeIgnored } : {}),
      ...(modeTokens ? bodyTokens(req, modeTokens) : {}),
    });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    logger.error('Update profile error', strictProfile ? {code:'profile_write_unavailable'} : { err: err.message });
    if (strictProfile && ['profile_state_conflict','invalid_phone'].includes(err.code)) {
      return res.status(err.statusCode).json({error:err.code});
    }
    if (err.code === '23514' && /OxSteed Credit/.test(err.message || '')) {
      return res.status(409).json({
        error: 'credit_customer_mode_locked',
        message: 'This account has OxSteed Credit activity and must keep a Credit wallet role.',
      });
    }
    res.status(500).json({ error: 'Failed to update profile' });
  } finally {
    client.release();
  }
}

async function changePassword(req, res) {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Both passwords required' });
    if (!isSignupPasswordValid(newPassword)) {
      return res.status(400).json({
        error: 'validation_failed',
        fields: { newPassword: 'Use 8–128 characters and at least two of uppercase letters, numbers, and symbols' },
      });
    }
    const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!rows[0]) return res.status(404).json({ error: 'User not found' });
    const valid = await bcrypt.compare(currentPassword, rows[0].password_hash);
    if (!valid) return res.status(401).json({ error: 'Current password is incorrect' });
    const newHash = await bcrypt.hash(newPassword, SALT_ROUNDS);

    // Rotate credentials only after the revocation store confirms it can
    // invalidate existing tokens. Otherwise a successful password change can
    // leave an old bearer token active until its normal expiry.
    try {
      await tokenRevocationService.revokeAllUserTokens(req.user.id);
    } catch (err) {
      if (err?.code === 'token_revocation_unavailable') {
        return res.status(503).json({
          error: 'Password change is temporarily unavailable. Please retry.',
          code: 'token_revocation_unavailable',
          retryable: true,
        });
      }
      throw err;
    }
    // Pentest fix (live-proven feedback lie): these mutations used to run
    // as separate auto-commit statements, so a failure in any step AFTER
    // the password UPDATE left the password changed while the catch below
    // reported "Failed to change password" — the UI contradicted the real
    // account state. Run them in one transaction so a failure rolls the
    // password change back and the 500 below is truthful. The revocation
    // marker above still runs first (fail-closed 503 before any change);
    // if the transaction then fails, the user is logged out everywhere
    // but keeps the old password and can retry, which is safe.
    // Audit fix: also invalidate all sessions (except the current one, which
    // stays valid so the user isn't logged out of the session they just used).
    // Review P1-115: identify the current session from its refresh token
    // (nothing sets req.sessionId) so the user is not logged out here.
    const currentSessionId = await currentSessionIdFromRequest(req);
    await withTransaction(pool, async (client) => {
      await client.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [newHash, req.user.id]);
      await client.query(
        'UPDATE sessions SET is_valid = false, is_revoked = true WHERE user_id = $1 AND id != $2',
        [req.user.id, currentSessionId || req.sessionId || '00000000-0000-0000-0000-000000000000']
      );

      // Security: password change revokes passkeys too. A planted passkey
      // (via stolen session) must not survive a password change.
      await client.query(
        'UPDATE user_passkeys SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL',
        [req.user.id]
      );

      // Audit fix (finding 5): admin passkeys are a standalone admin login
      // credential (passkeyController). A planted admin passkey must not
      // survive a password change either.
      await client.query(
        'UPDATE admin_passkeys SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL',
        [req.user.id]
      );

      // Audit fix (finding 7): a planted TOTP (enrolled via stolen session)
      // must not survive a password change. Clear the secret, the enabled
      // flag and the backup codes so the account holder re-enrolls 2FA.
      await client.query(
        `UPDATE users
          SET totp_secret = NULL,
              totp_enabled = false,
              totp_verified_at = NULL,
              backup_codes = NULL,
              updated_at = NOW()
        WHERE id = $1`,
        [req.user.id]
      );
    });

    // FIX #10 & #11: Audit log password change
    const { ipAddress, userAgent } = extractRequestDetails(req);
    logSecurityEvent('password_changed', {
      userId: req.user.id,
      resourceType: 'user_account',
      resourceId: req.user.id,
      details: { method: 'authenticated_change' },
      ipAddress,
      userAgent,
      status: 'success'
    }).catch(() => {});

    res.json({ message: 'Password changed successfully' });
  } catch (err) {
    logger.error('Change password error', { err });
    res.status(500).json({ error: 'Failed to change password' });
  }
}

// SECURITY: Change email with dual verification (old + new email confirm required)
async function changeEmail(req, res, next) {
  try {
    const { newEmail, password } = req.body;

    // Validate input
    const errs = validate({ newEmail, password }, {
      newEmail: [rules.required, rules.email, rules.maxLen(254)],
      password: [rules.required],
    });
    if (errs) {
      return next(new AppError('Validation failed', 400, 'validation_failed', errs));
    }

    const newEmailLower = newEmail.toLowerCase();

    // Verify password
    const { rows: userRows } = await pool.query(
      `SELECT id, ${contactRead.project(['email'])}, password_hash, preferred_language FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`,
      [req.user.id]
    );
    if (!userRows[0]) {
      return next(new AppError('User not found', 404, 'user_not_found'));
    }

    const passwordValid = await bcrypt.compare(password, userRows[0].password_hash);
    if (!passwordValid) {
      return next(new AppError('Incorrect password', 401, 'invalid_password'));
    }

    const oldEmail = contactRead.hydrate(userRows[0], ['email']).email;

    // Check email not already in use
    const lookup = contactRead.emailLookup(newEmailLower);
    const { rows: existingEmail } = await pool.query(
      `SELECT id FROM users WHERE ${lookup.where} AND id != $2`,
      [...lookup.params, req.user.id]
    );
    if (existingEmail.length > 0) {
      return next(new AppError('Email already in use', 409, 'email_taken', {
        newEmail: 'This email is already registered'
      }));
    }

    // Generate verification tokens for both old and new email
    const { token: oldEmailToken, stored: oldTokenHash } = issueBearerToken();
    const { token: newEmailToken, stored: newTokenHash } = issueBearerToken();

    // Each issuance creates BOTH fresh tokens and a new 24-hour ceremony.
    // Never carry a previous side's confirmation across issuance, even for
    // the same pending address: that would extend prior authority.
    const { rows: pendingRows } = await pool.query(
      `UPDATE users
       SET pending_email = $1,
           email_change_old_token = $2,
           email_change_new_token = $3,
           email_change_requested_at = NOW(),
           email_change_old_confirmed_at = NULL,
           email_change_new_confirmed_at = NULL
       WHERE id = $4 RETURNING id`,
      [newEmailLower, oldTokenHash, newTokenHash, req.user.id]
    );
    if (pendingRows.length !== 1 || pendingRows[0].id !== req.user.id) return next(new AppError('Email change unavailable', 409, 'email_change_state_conflict'));

    // Send both new links. The provider result is explicit acceptance, not
    // evidence that a user has confirmed or that an inbox received mail.
    const preferredLanguage = userRows[0].preferred_language || 'en';
    let oldDelivered = false;
    let newDelivered = false;
    try {
      const delivery = await sendPasswordResetEmail(oldEmail, {
        type: 'email_change_confirmation',
        token: oldEmailToken,
        newEmail: newEmailLower,
        actionUrl: absoluteUrl(`/confirm-email-change?token=${oldEmailToken}&type=old`)
      }, preferredLanguage);
      oldDelivered = delivery?.success === true;
    } catch (_) {
      logger.warn('Failed to send email change confirmation to old email', { userId: req.user.id, code: 'email_change_delivery_failed' });
    }

    try {
      const delivery = await sendPasswordResetEmail(newEmailLower, {
        type: 'email_change_confirmation',
        token: newEmailToken,
        oldEmail: oldEmail,
        actionUrl: absoluteUrl(`/confirm-email-change?token=${newEmailToken}&type=new`)
      }, preferredLanguage);
      newDelivered = delivery?.success === true;
    } catch (_) {
      logger.warn('Failed to send email change confirmation to new email', { userId: req.user.id, code: 'email_change_delivery_failed' });
    }

    if (!oldDelivered || !newDelivered) return res.status(503).json({ error: 'Unable to send both verification emails. Submit the same address to issue two new links; both must be confirmed again.', code: 'email_change_delivery_failed', oldDelivered, newDelivered });
    res.json({
      message: 'Verification emails sent to both addresses. Confirm email change in both to proceed.',
      pendingEmail: newEmailLower,
    });
  } catch (err) {
    next(err);
  }
}

// Confirm email change, one token at a time (Dec 2 audit batch, A4/D-1100).
// Each emailed link confirms one side (old or new address); the change
// applies once both sides are confirmed, tracked by per-side flags so a
// single link can never complete the change alone. The legacy
// { oldToken, newToken } body still works and confirms both sides at once.
async function confirmEmailChange(req, res, next) {
  try {
    const { oldToken, newToken, token, type } = req.body;

    let sides;
    if (token && type) {
      if (type !== 'old' && type !== 'new') {
        return next(new AppError('Invalid confirmation type', 400, 'validation_failed', {
          type: 'Must be old or new',
        }));
      }
      sides = [type];
    } else if (oldToken && newToken) {
      sides = ['old', 'new'];
    } else {
      return next(new AppError('Confirmation token required', 400, 'validation_failed', {
        tokens: 'Confirm from one address at a time, or pass both tokens together',
      }));
    }

    const presented = {};
    if (sides.includes('old')) presented.old = oldToken || token;
    if (sides.includes('new')) presented.new = newToken || token;

    const result = await withTransaction(pool, async (client) => {
      // Verify the presented token(s) match and are not expired (24h).
      const conditions = [];
      const params = [req.user.id];
      for (const side of sides) {
        params.push(bearerTokenCandidates(presented[side], { legacyPlaintext: false }));
        conditions.push(`email_change_${side}_token = ANY($${params.length}::text[])`);
      }
      const { rows } = await client.query(
        `SELECT id, ${contactRead.project(['email'])}, pending_email, email_change_requested_at,
                email_change_old_confirmed_at, email_change_new_confirmed_at
         FROM users
         WHERE id = $1 AND ${conditions.join(' AND ')}${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}
           AND email_change_requested_at > NOW() - interval '24 hours'
         FOR UPDATE`,
        params,
      );
      if (!rows[0] || !rows[0].pending_email) {
        return { error: 'invalid_tokens' };
      }
      const user = contactRead.hydrate(rows[0], ['email']);

      const confirmed = {
        old: Boolean(user.email_change_old_confirmed_at) || sides.includes('old'),
        new: Boolean(user.email_change_new_confirmed_at) || sides.includes('new'),
      };

      if (confirmed.old && confirmed.new) {
        // Both sides confirmed: apply the change atomically and clear the
        // pending state so neither link can be replayed.
        const contact = userContactColumns(req.user.id, { email: user.pending_email });
        await client.query(
          `UPDATE users
           SET email = $1,
               email_encrypted = $4,
               email_blind_index = $3,
               email_verified = TRUE,
               pending_email = NULL,
               email_change_old_token = NULL,
               email_change_new_token = NULL,
               email_change_requested_at = NULL,
               email_change_old_confirmed_at = NULL,
               email_change_new_confirmed_at = NULL,
               updated_at = NOW()
           WHERE id = $2`,
          [contact.email, req.user.id, contact.email_blind_index, contact.email_encrypted],
        );
        await finishUserContactSuccessorWrite(client, contact, user.id);
        return { applied: true, oldEmail: user.email, newEmail: user.pending_email };
      }

      // Only one side so far: record this side and wait for the other.
      const side = sides[0];
      await client.query(
        `UPDATE users SET email_change_${side}_confirmed_at = NOW() WHERE id = $1`,
        [req.user.id],
      );
      return { applied: false, confirmed: side, awaiting: side === 'old' ? 'new' : 'old' };
    }, 'confirm_email_change');

    if (result.error === 'invalid_tokens') {
      return next(new AppError('Invalid or expired confirmation tokens', 401, 'invalid_tokens'));
    }

    if (result.applied) {
      // Log security event (mask the addresses: the log must not carry PII
      // in full — Dec 2 audit batch, B6).
      logger.info('Email changed', {
        userId: req.user.id,
        oldEmail: maskEmail(result.oldEmail),
        newEmail: maskEmail(result.newEmail),
        ipAddress: req.ip,
      });
      return res.json({ message: 'Email changed successfully', email: result.newEmail, emailChanged: true });
    }

    return res.json({
      message: `Confirmed from the ${result.confirmed === 'old' ? 'current' : 'new'} address. Confirm from the ${result.awaiting === 'old' ? 'current' : 'new'} address to finish.`,
      emailChanged: false,
      confirmed: result.confirmed,
      awaiting: result.awaiting,
    });
  } catch (err) {
    next(err);
  }
}

// GET public profile for any user
async function getPublicProfile(req, res) {
  try {
    const { id } = req.params;
    const { rows } = await pool.query(
      `SELECT users.id, users.first_name, users.last_name, users.role, users.zip_code,
  hp.profile_headline, hp.bio_long, hp.hourly_rate_min,
  hp.service_radius_miles, hp.rate_preference, hp.tier AS helper_tier,
  users.created_at
  FROM users LEFT JOIN helper_profiles hp ON hp.user_id = users.id WHERE users.id = $1 AND users.deleted_at IS NULL`,
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'User not found' });
    // Audit fix: unlisted profiles are not publicly visible.
    const { rows: [listed] } = await pool.query(
      `SELECT is_listed FROM helper_profiles WHERE user_id = $1`,
      [id]
    );
    if (listed && listed.is_listed === false) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json(rows[0]);
  } catch (err) {
    logger.error('Public profile error', { err });
    res.status(500).json({ error: 'Failed to fetch profile' });
  }
}


// Resend email verification for logged-in users
async function resendVerification(req, res) {
  try {
    const purposeMode=usersOtpPurpose.enabled();
    if(purposeMode&&(!recoveryContactRead.encrypted||!verificationResendContactRead.encrypted||!usersOtpPurpose.ordinaryActor(req)))return res.status(403).json({error:'Permission denied'});
    if (verificationResendContactRead.encrypted && req.isImpersonated) return res.status(403).json({ error: 'Permission denied' });
    const { rows } = await pool.query(
      `SELECT id, ${verificationResendContactRead.project(['email'])}, preferred_language, email_verified, otp_locked_until, contact_credential_generation FROM users WHERE id = $1${verificationResendContactRead.encrypted ? ' AND is_active IS TRUE AND deleted_at IS NULL' : ''}${purposeMode?usersOtpPurpose.statePredicate(usersOtpPurpose.EMAIL):''}`,
      [req.user.id]
    );
    if (!rows[0] || (verificationResendContactRead.encrypted && (rows.length !== 1 || rows[0].id !== req.user.id))) return res.status(404).json({ error: 'User not found' });
    const recipient = verificationResendContactRead.hydrate(rows[0], ['email'], { rowId: req.user.id });
    if(purposeMode&&!usersOtpPurpose.stateMatches(usersOtpPurpose.EMAIL,recipient))return res.status(404).json({error:'User not found'});
    if (rows[0].email_verified) return res.status(400).json({ error: 'Email already verified' });
    if (rows[0].otp_locked_until && new Date(rows[0].otp_locked_until) > new Date()) {
      return res.status(429).json({ error: 'Account locked due to too many failed attempts. Try again in 1 hour.', code: 'otp_locked', lockUntil: rows[0].otp_locked_until });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const hashedOtp = purposeMode?usersOtpPurpose.encode({purpose:usersOtpPurpose.EMAIL,channel:'email',userId:req.user.id,generation:rows[0].contact_credential_generation,otp},OTP_HMAC_SECRET):hashOtp(otp);
    const { rows: claimedVerify } = await pool.query(
      `UPDATE users SET otp_code = $1, otp_expires_at = $2, otp_last_sent_at = NOW()
        WHERE id = $3 AND contact_credential_generation = $5
          AND is_active IS TRUE AND deleted_at IS NULL
          AND email_verified IS NOT TRUE${purposeMode?usersOtpPurpose.eligible:''}${verificationResendContactRead.encrypted ? ' AND email_blind_index = $6 AND email_encrypted = $7' : ''}
          AND (otp_locked_until IS NULL OR otp_locked_until <= NOW())
          AND (otp_last_sent_at IS NULL
               OR otp_last_sent_at <= NOW() - ($4::int * interval '1 millisecond'))
        RETURNING id`,
      [hashedOtp, expiresAt, req.user.id, OTP_RESEND_COOLDOWN_MS, rows[0].contact_credential_generation, ...(verificationResendContactRead.encrypted ? [rows[0].email_blind_index, rows[0].email_encrypted] : [])]
    );
    if (!claimedVerify.length || (verificationResendContactRead.encrypted && (claimedVerify.length !== 1 || claimedVerify[0].id !== req.user.id))) {
      return res.status(429).json({ error: 'Please wait before requesting another code.', code: 'resend_cooldown', retryAfterMs: OTP_RESEND_COOLDOWN_MS });
    }
    if (verificationResendContactRead.encrypted && !(await recheckVerificationResend(pool, {
      userId: req.user.id, generation: rows[0].contact_credential_generation, stored: hashedOtp,
      ... (purposeMode?{purpose:usersOtpPurpose.EMAIL}:{}), expiresAt, emailIndex: rows[0].email_blind_index, emailCipher: rows[0].email_encrypted,
    }))) return res.status(409).json({ error: 'Verification request changed. Please try again later.' });
    const delivery = await sendOTPEmail(recipient.email, otp, recipient.preferred_language);
    if (verificationResendContactRead.encrypted && delivery?.success !== true) {
      return res.status(503).json({ error: 'Failed to send verification email' });
    }
    res.json({ message: 'Verification email sent' });
  } catch (err) {
    if (verificationResendContactRead.encrypted) logger.warn('Verification resend unavailable');
    else logger.error('Resend verification error', { err });
    res.status(500).json({ error: 'Failed to send verification email' });
  }
}
// Customer 360 playbooks (upgrade 9): issue a fresh email-verification code
// for an unverified account on staff request. Same HMAC hashing, 15-minute
// expiry and H10 60-second cooldown as the customer resend, claimed
// atomically so concurrent requests cannot double-send.
async function issueEmailVerificationCode(userId, adminId) {
  const purposeMode=usersOtpPurpose.enabled();
  if(purposeMode&&(!recoveryContactRead.encrypted||!verificationResendContactRead.encrypted||isPracticeMode()))return {sent:false,reason:'not_eligible_or_cooldown'};
  // In strict mode, authenticate the exact recipient before consuming the
  // verification budget. Claim only the observed contact generation/pair;
  // a concurrent contact change invalidates credentials in the DB trigger.
  if (verificationResendContactRead.encrypted) {
    const hasGlobalGrant = require('../middleware/adminAuth').hasGlobalGrant;
    if (!(await verificationStaffAuthorized(pool, adminId, userId, hasGlobalGrant))) return { sent: false, reason: 'not_eligible_or_cooldown' };
    const { rows } = await pool.query(
      `SELECT id, ${verificationResendContactRead.project(['email'])}, preferred_language, contact_credential_generation
       FROM users WHERE id = $1 AND is_active IS TRUE AND deleted_at IS NULL AND email_verified IS NOT TRUE${purposeMode?usersOtpPurpose.eligible:''}`,
      [userId]
    );
    if (rows.length !== 1 || rows[0].id !== userId) return { sent: false, reason: 'not_eligible_or_cooldown' };
    let recipient;
    try {
      recipient = verificationResendContactRead.hydrate(rows[0], ['email'], { rowId: userId });
      if (recipient.email.toLowerCase().endsWith('@oxsteed.internal')) return { sent: false, reason: 'not_eligible_or_cooldown' };
    } catch (err) {
      if (err.code !== 'user_contact_read_unavailable') throw err;
      return { sent: false, reason: 'not_eligible_or_cooldown' };
    }
    const otp = crypto.randomInt(100000, 1000000).toString();
    const stored = purposeMode?usersOtpPurpose.encode({purpose:usersOtpPurpose.EMAIL,channel:'email',userId,generation:rows[0].contact_credential_generation,otp},OTP_HMAC_SECRET):hashOtp(otp);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const { rows: claimed } = await pool.query(
      `UPDATE users SET otp_code = $2, otp_expires_at = $7, otp_last_sent_at = NOW()
       WHERE id = $1 AND email_verified IS NOT TRUE AND is_active IS TRUE AND deleted_at IS NULL${purposeMode?usersOtpPurpose.eligible:''}
         AND is_internal_contact_domain IS FALSE
         AND contact_credential_generation = $4 AND email_blind_index = $5 AND email_encrypted = $6
         AND (otp_locked_until IS NULL OR otp_locked_until <= NOW())
         AND (otp_last_sent_at IS NULL OR otp_last_sent_at <= NOW() - ($3::int * interval '1 millisecond'))
       RETURNING id`,
      [userId, stored, OTP_RESEND_COOLDOWN_MS, rows[0].contact_credential_generation, rows[0].email_blind_index, rows[0].email_encrypted, expiresAt]
    );
    if (claimed.length !== 1 || claimed[0].id !== userId) return { sent: false, reason: 'not_eligible_or_cooldown' };
    if (!(await verificationStaffAuthorized(pool, adminId, userId, hasGlobalGrant)) ||
        !(await recheckVerificationResend(pool, { userId, generation: rows[0].contact_credential_generation,
          stored, expiresAt, ...(purposeMode?{purpose:usersOtpPurpose.EMAIL}:{}), emailIndex: rows[0].email_blind_index, emailCipher: rows[0].email_encrypted }))) {
      return { sent: false, reason: 'not_eligible_or_cooldown' };
    }
    const delivery = await sendOTPEmail(recipient.email, otp, recipient.preferred_language);
    if (delivery?.success !== true) return { sent: false, reason: 'delivery_failed' };
    return { sent: true };
  }
  const otp = crypto.randomInt(100000, 1000000).toString();
  const { rows: [u] } = await pool.query(
    `UPDATE users
        SET otp_code = $2, otp_expires_at = NOW() + interval '15 minutes',
            otp_last_sent_at = NOW()
      WHERE id = $1 AND email_verified IS NOT TRUE AND deleted_at IS NULL AND ${contactRead.emailPresent()}
        AND (otp_locked_until IS NULL OR otp_locked_until <= NOW())
        AND (otp_last_sent_at IS NULL OR otp_last_sent_at <= NOW() - ($3::int * interval '1 millisecond'))
      RETURNING ${contactRead.encrypted ? 'id, ' : ''}${contactRead.project(['email'])}, preferred_language`,
    [userId, hashOtp(otp), OTP_RESEND_COOLDOWN_MS]
  );
  if (!u) return { sent: false, reason: 'not_eligible_or_cooldown' };
  const recipient = contactRead.hydrate(u, ['email']);
  const delivery = await sendOTPEmail(recipient.email, otp, recipient.preferred_language);
  if (delivery && delivery.success === false) return { sent: false, reason: 'delivery_failed' };
  return { sent: true };
}
// Switch a user's account-type / mode. This endpoint replaces what was
// previously a customer↔helper toggle. The wire format accepts either:
//
//   { mode: 'business_owner' }        ← new unified shape
//   { target_role: 'helper' }         ← legacy shape, preserved so older
//                                       clients keep working
//
// Internally a single concept (default_mode) drives a derived users.role.
// The role mapping is owned by server/utils/modeRole.js — this controller
// just orchestrates the transaction + token rotation.
//
// Granted modes (business_manager / representative / employee / support_agent)
// are NOT auto-switched into when a membership is granted; they're only
// reachable here if the caller explicitly asks for one AND we've verified
// they hold the underlying membership.
async function switchRole(req, res) {
  const client = await pool.connect();
  try {
    const { mode: requestedMode, target_role: legacyTargetRole } = req.body;
    const userId = req.user.id;
    const currentRole = req.user.role;
    const currentMode = req.user.default_mode || (
      ['admin', 'super_admin'].includes(currentRole)
        ? 'admin'
        : ['helper', 'helper_pro', 'broker'].includes(currentRole)
          ? 'helper'
          : 'customer'
    );

    // Resolve the requested mode. Legacy callers send target_role — map it.
    let newMode = requestedMode;
    if (!newMode && legacyTargetRole) {
      if (legacyTargetRole === 'helper') newMode = 'helper';
      else if (legacyTargetRole === 'customer') newMode = 'customer';
      // unknown legacy values fall through to validation
    }
    if (!modeRoleUtil.isValidMode(newMode)) {
      return res.status(400).json({
        error: 'invalid_mode',
        message: `Mode must be one of: ${Object.keys(modeRoleUtil.MODE_ROLE_MAP).join(', ')}`,
      });
    }

    // Self-selectable modes are available to every authenticated user. Granted
    // workspace modes require proof of the underlying membership, while admin
    // mode is reserved for users who already have an administrative role.
    if (newMode === 'admin' && currentRole !== 'admin' && currentRole !== 'super_admin') {
      return res.status(403).json({
        error: 'mode_not_granted',
        message: 'Admin mode is only available to administrators.',
      });
    }

    // Granted modes require proof of the underlying membership. Anyone with
    // an active business_members row of the right role qualifies. Admins
    // bypass.
    if (modeRoleUtil.isGrantedMode(newMode) && currentRole !== 'admin' && currentRole !== 'super_admin') {
      const memberRole = ({
        business_manager: 'manager',
        business_representative: 'representative',
        business_employee: 'employee',
        business_support_agent: 'support_agent',
      })[newMode];
      const { rows: memb } = await client.query(
        `SELECT id FROM business_members
          WHERE user_id = $1 AND role = $2 AND status = 'active'
          LIMIT 1`,
        [userId, memberRole],
      );
      if (memb.length === 0) {
        return res.status(403).json({
          error: 'mode_not_granted',
          message: `You don't have an active "${memberRole}" membership on any workspace.`,
        });
      }
    }

    {
      // WP-013 / WP-005: switching may change the view but never raises
      // authority while progressive access is on.
      const gate = await accessModeGate.checkModeChange({ userId, currentRole, targetMode: newMode }, client);
      if (!gate.allowed) {
        return res.status(403).json({
          error: 'access_required',
          code: 'access_required',
          capability: gate.capability,
          message: 'Apply for this access from Settings → Applications.',
        });
      }
    }

    if (newMode === currentMode) {
      // No-op — return the current user shape so clients can rely on the
      // response regardless of whether the switch was needed.
      return res.json({
        success: true,
        user: formatAuthUser(req.user),
      });
    }

    // G-28: only the calling session is revoked on a mode switch. Other
    // devices keep their sessions and pick up the new role/mode at refresh.
    const callingSession = await currentSessionForModeSwitch(req);
    const modeSwitchSessionId = callingSession?.id || null;
    await client.query('BEGIN');
    const updatedUser = await modeRoleUtil.applyModeSwitch(client, userId, newMode);
    if (!updatedUser) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'state_conflict', message: 'Mode changed during switch. Please try again.' });
    }
    const tokens = generateTokens(updatedUser);
    // Create the replacement session before commit. This keeps the user mode
    // update and its fresh refresh token atomic instead of returning a 500
    // after the role has already changed. D-2760: family continuity applies.
    await modeRoleUtil.invalidateCurrentSession(client, userId, modeSwitchSessionId);
    const issued = await insertSession(client, {
      user: updatedUser, tokens, ...familyContinuity(callingSession),
    });
    {
      const { emitDomainEvent, accountRoleForMode } = require('../growth/emit');
      const growthRole = accountRoleForMode(newMode);
      if (growthRole && growthRole !== accountRoleForMode(currentMode)) {
        await emitDomainEvent(client, 'account.role_added', {
          role: growthRole,
          ...(typeof updatedUser.country === 'string' && /^[A-Z]{2}$/.test(updatedUser.country) ? { country: updatedUser.country } : {}),
        }, { userId, req });
      }
    }
    await client.query('COMMIT');

    logger.info('Mode switch', { userId, fromMode: currentMode, toMode: newMode, fromRole: currentRole, toRole: updatedUser.role });
    setIssuedSessionCookies(res, tokens, issued);
    await issueSessionCsrf(res, updatedUser.id, tokens.sid);
    return res.json({
      success: true,
      user: formatAuthUser(updatedUser),
      ...bodyTokens(req, tokens),
    });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    logger.error('Switch mode error', { err: err.message, code: err.code });
    if (err.code === 'invalid_mode') return res.status(400).json({ error: 'invalid_mode' });
    if (err.code === 'user_not_found') return res.status(404).json({ error: 'user_not_found' });
    if (err.code === '23514' && /OxSteed Credit/.test(err.message || '')) {
      return res.status(409).json({
        error: 'credit_customer_mode_locked',
        message: 'This account has OxSteed Credit activity and must keep a Credit wallet role.',
      });
    }
    res.status(500).json({ error: 'Failed to switch mode' });
  } finally {
    client.release();
  }
}

module.exports = {
  login, loginWith2FA, requestOTP, verifyOTP, refreshToken, logout,
  checkEmail, checkZip, addToWaitlist,
  startRegistration, acceptTerms, verifyRegistrationOTP, resendRegistrationOTP, resumeRegistration,
  forgotPassword, resetPassword,
  getMe, updateProfile, changePassword, changeEmail, confirmEmailChange, getPublicProfile, resendVerification, issueEmailVerificationCode,
  switchRole,
  formatAuthUser
};

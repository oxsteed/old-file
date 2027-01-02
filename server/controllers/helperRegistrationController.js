// server/controllers/helperRegistrationController.js
const { userContactRead: contactRead } = require('../security/userContactRead');
const crypto = require('crypto');
const { bodyTokens } = require('../utils/authCookies');
const { insertSession, setIssuedSessionCookies } = require('../utils/sessionIssuance');
const pool = require('../db');
const bcrypt = require('bcrypt');
const { generateTokens } = require('../middleware/auth');
const { issueSessionCsrf } = require('../middleware/csrf');
const { formatAuthUser } = require('./authController');
const { sendOTPEmail } = require('../utils/email');
const { encrypt, hashTIN, maskTIN, hashIP } = require('../utils/encryption');
const { encryptSignature } = require('../security/phase2IdentityFields');
const w9PrivateFields = require('../security/w9PrivateFields');
const w9TinIntegrity = require('../security/w9TinIntegrity');
const { issueBearerToken, bearerTokenCandidates } = require('../security/bearerTokens');
const { blindIndex } = require('../utils/blindIndex');
const { generateUserId, userContactColumns } = require('../security/contactFields');
const { finishUserContactSuccessorWrite, runUserContactSourceWrite } = require('../security/userContactSuccessor');
const { afterStreetWrite } = require('../security/userProfileStreetEncryption');
const { trialDefaults, hasProAccess } = require('../utils/trial');
const { validate, rules } = require('../utils/validate');
const { assertRegistrationsOpen } = require('../middleware/maintenanceGate'); // Review P3-7-F07
const { hasCapability } = require('../middleware/requireAccess');
const countriesUtil = require('../utils/countries');
const logger = require('../utils/logger');
const { ONBOARDING_COLUMNS, deriveHelperOnboarding, CURRENT_HELPER_TERMS_VERSION } = require('../services/helperOnboarding');
const { readDeviceFingerprint } = require('../utils/deviceFingerprint'); // Review P2-6-F12
const pendingAddressActivation=require('../security/pendingRegistrationAddressActivation');
const pendingAddress=require('../security/pendingRegistrationAddressEncryption');
const { withTransaction } = require('../utils/transaction');
const TERMS_IP_HASH_MAX_LEN = 45;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // matches authController (D-2427)
const SUPPORTED_LANGUAGE_CODES = new Set(['en', 'es', 'fr', 'ht', 'ar']);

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

async function pendingRegistrationsHasRoleColumn() {
  const { rows } = await pool.query(
    `SELECT 1
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'pending_registrations'
       AND column_name = 'role'`
  );
  return rows.length > 0;
}

// ── helpers ────────────────────────────────────────────
function generateOTP() {
  return crypto.randomInt(100000, 1000000).toString();
}

function otpExpiry() {
  return new Date(Date.now() + 10 * 60 * 1000); // 10 min
}

// Pentest fix (matches authController.hashOtp): helper OTP codes were
// stored as unsalted SHA-256 of a 6-digit code, trivially brute-forceable
// offline after any database read. Hash them with HMAC under a server
// secret instead, so a leaked hash alone reveals nothing.
// OTP_HMAC_SECRET allows key separation; it falls back to JWT_SECRET so no
// new deployment variable is required. NOTE: codes issued before this
// change (unsalted hashes, 10-minute expiry) stop verifying after deploy;
// affected users simply request a fresh code.
const OTP_HMAC_SECRET = process.env.OTP_HMAC_SECRET || process.env.JWT_SECRET;
function hashOtp(otp) {
  return crypto.createHmac('sha256', OTP_HMAC_SECRET).update(String(otp)).digest('hex');
}

// GET /api/helper-registration/categories
async function getCategories(req, res) {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, slug, icon
       FROM categories
       WHERE is_active = TRUE
       ORDER BY sort_order ASC, id ASC`
    );
    return res.json({ categories: rows });
  } catch (err) {
    logger.error('getCategories error', { err });
    return res.status(500).json({ error: 'Failed to load categories' });
  }
}

// ── 1. Start Registration ────────────────────────────────────
// POST /api/helper-registration/start
async function startRegistration(req, res) {
  try {
    const {
      email,
      password,
      firstName,
      lastName,
      phone,
      zip,
      addressLine1,
      address_line1,
      city,
      state,
      country,
      ageConfirmed,
    } = req.body;

    const line1 = String(addressLine1 ?? address_line1 ?? '').trim();
    const cityTrim = String(city || '').trim();
    const countryCode = countriesUtil.normalizeCountry(country, 'US');
    const stateTrim = countriesUtil.hasRegions(countryCode)
      ? String(state || '').trim().toUpperCase()
      : String(state || '').trim();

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
    };

    const errs = validate(normalized, {
      email:     [rules.required, rules.email, rules.maxLen(254)],
      password:  [rules.required, rules.minLen(8), rules.maxLen(128)],
      firstName: [rules.required, rules.minLen(1), rules.maxLen(50), rules.noScript],
      lastName:  [rules.required, rules.minLen(1), rules.maxLen(50), rules.noScript],
      phone:     [rules.required, rules.phone, rules.maxLen(20)],
      addressLine1: [rules.required, rules.minLen(1), rules.maxLen(255), rules.noScript],
      city:      [rules.required, rules.minLen(1), rules.maxLen(100), rules.noScript],
      country:   [rules.required, rules.country],
      state:     [rules.required, rules.maxLen(100), rules.regionFor(countryCode), rules.noScript],
      zip:       countriesUtil.hasPostalCode(countryCode)
        ? [rules.required, rules.maxLen(20), rules.postalFor(countryCode)]
        : [rules.maxLen(20)],
    });
    if (errs) {
      // Log which fields failed so WARN 400s in production are self-diagnosing
      logger.warn('startRegistration validation_failed', {
        fields: Object.keys(errs),
        ip: req.ip,
      });
      return res.status(400).json({ error: 'validation_failed', fields: errs });
    }

    // Review P3-7-F07: 'new_user_registrations' kill-switch. Checked after
    // input validation (so invalid input still 400s without a settings
    // lookup) but before any account state is created.
    await assertRegistrationsOpen();

    // Check for existing user
    const lookup = contactRead.emailLookup(normalized.email);
    const dup = await pool.query(`SELECT id FROM users WHERE ${lookup.where}`, lookup.params);
    if (dup.rows.length)
      return res.status(409).json({ error: 'Email already registered' });

    const password_hash = await bcrypt.hash(password, 12);
    const otp = generateOTP();
    const otpHash = hashOtp(otp);
    const otp_expires = otpExpiry();

    // Generate a unique token for this registration
    const { token, stored: storedToken } = issueBearerToken();

    const hasRole = await pendingRegistrationsHasRoleColumn();

    // Restarting registration must not erase an OTP lockout (D-2427):
    // carry attempts/lock/cooldown from the replaced row into the fresh
    // one, and refuse to issue a new code while the lock is active.
    const { rows: priorRows } = await pool.query(
      hasRole
        ? `SELECT otp_attempts, otp_locked_until, otp_last_sent_at
             FROM pending_registrations
            WHERE email = $1 AND (role = $2 OR role IS NULL)
            ORDER BY updated_at DESC NULLS LAST LIMIT 1`
        : `SELECT otp_attempts, otp_locked_until, otp_last_sent_at
             FROM pending_registrations WHERE email = $1
            ORDER BY updated_at DESC NULLS LAST LIMIT 1`,
      hasRole ? [normalized.email, 'helper'] : [normalized.email]
    );
    const prior = priorRows[0] || {};
    if (prior.otp_locked_until && new Date(prior.otp_locked_until) > new Date()) {
      return res.status(429).json({
        error: 'Account locked due to too many failed attempts. Try again in 1 hour.',
        code: 'otp_locked', lockUntil: prior.otp_locked_until,
      });
    }
    const writeDraft=async(client,keys)=>{
    let draftPrior=prior;
    if(keys){
      // Re-read the exact replaceable helper draft under lock, so the
      // staged transactional replacement cannot discard a newer OTP lock.
      const values=hasRole?[normalized.email,'helper']:[normalized.email];
      const where=hasRole?"email=$1 AND (role=$2 OR role IS NULL)":"email=$1";
      const {rows:[locked]}=await client.query(
        `SELECT id,otp_attempts,otp_locked_until,otp_last_sent_at FROM pending_registrations
         WHERE ${where} ORDER BY updated_at DESC NULLS LAST LIMIT 1 FOR UPDATE`,values);
      draftPrior=locked||{};
      if(draftPrior.otp_locked_until&&new Date(draftPrior.otp_locked_until)>new Date())
        return {lockUntil:draftPrior.otp_locked_until};
      // No matching row means no DELETE. A concurrent new row is handled
      // by the existing unique email constraint, not silently overwritten.
      if(locked){
        const {rowCount}=await client.query(`DELETE FROM pending_registrations WHERE ${where} AND id=$${values.length+1}`,[...values,locked.id]);
        if(rowCount!==1)throw Error('Pending registration changed');
      }
    }else await client.query(
      hasRole
        ? 'DELETE FROM pending_registrations WHERE email = $1 AND (role = $2 OR role IS NULL)'
        : 'DELETE FROM pending_registrations WHERE email = $1',
      hasRole ? [normalized.email, 'helper'] : [normalized.email]
    );

    const result = hasRole
      ? await client.query(`
          INSERT INTO pending_registrations
            (token, email, password_hash, first_name, last_name, phone, zip_code,
             address_line1, city, state, country,
             role, otp_code, otp_expires_at, otp_attempts, otp_locked_until, otp_last_sent_at,
             email_blind_index, phone_blind_index)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'helper',$12,$13,$14,$15,$16,$17,$18)
          RETURNING id${keys ? ", token, address_line1, zip_code" : ""}
        `, [
          storedToken,
          normalized.email,
          password_hash,
          normalized.firstName,
          normalized.lastName,
          normalized.phone,
          normalized.zip,
          normalized.addressLine1,
          normalized.city,
          normalized.state,
          normalized.country,
          otpHash,
          otp_expires,
          draftPrior.otp_attempts || 0,
          draftPrior.otp_locked_until || null,
          draftPrior.otp_last_sent_at || null,
          blindIndex('contact-email', 'email', normalized.email),
          blindIndex('contact-phone', 'phone', normalized.phone),
        ])
      : await client.query(`
          INSERT INTO pending_registrations
            (token, email, password_hash, first_name, last_name, phone, zip_code,
             address_line1, city, state, country,
             otp_code, otp_expires_at, otp_attempts, otp_locked_until, otp_last_sent_at,
             email_blind_index, phone_blind_index)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
          RETURNING id${keys ? ", token, address_line1, zip_code" : ""}
        `, [
          storedToken,
          normalized.email,
          password_hash,
          normalized.firstName,
          normalized.lastName,
          normalized.phone,
          normalized.zip,
          normalized.addressLine1,
          normalized.city,
          normalized.state,
          normalized.country,
          otpHash,
          otp_expires,
          draftPrior.otp_attempts || 0,
          draftPrior.otp_locked_until || null,
          draftPrior.otp_last_sent_at || null,
          blindIndex('contact-email', 'email', normalized.email),
          blindIndex('contact-phone', 'phone', normalized.phone),
        ]);

    if(keys){
      if(result.rows.length!==1||result.rows[0].token!==storedToken||result.rows[0].address_line1!==normalized.addressLine1||result.rows[0].zip_code!==normalized.zip)throw Error('Pending registration encryption unavailable');
      await pendingAddress.persistStage(client,result.rows[0],keys);
    }
    };
    const stagedResult=pendingAddressActivation.dualWrite
      ? await withTransaction(pool,client=>writeDraft(client,pendingAddress.prepareKeys()),'helper_pending_registration_address_write')
      : await writeDraft(pool,null);
    if(stagedResult?.lockUntil)return res.status(429).json({
      error:'Account locked due to too many failed attempts. Try again in 1 hour.',code:'otp_locked',lockUntil:stagedResult.lockUntil,
    });

    await sendOTPEmail(normalized.email, otp, resolveRequestLanguage(req));
    await pool.query('UPDATE pending_registrations SET otp_last_sent_at = NOW() WHERE token = ANY($1::text[])', [bearerTokenCandidates(token)]);

    res.status(201).json({
      message: 'OTP sent to email',
      token,
    });
  } catch (err) {
    if (err?.code === '22001') {
      return res.status(400).json({ error: 'One or more registration fields are too long' });
    }
    logger.error('startRegistration error:', { err });
    res.status(500).json({ error: 'Registration failed' });
  }
}

// ── 2. Verify OTP - creates the helper user and returns auth tokens ──
// POST /api/helper-registration/verify-otp
async function verifyOTP(req, res) {
  const { token, otp } = req.body;
  if (!token || !otp)
    return res.status(400).json({ error: 'Token and OTP required' });

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const { rows } = await client.query(
      `SELECT ${pendingAddress.helperProjection() || `id, email, password_hash, first_name, last_name, phone, zip_code,
              address_line1, city, state,
              otp_code, otp_expires_at, otp_attempts, otp_locked_until, user_id, account_created,
              terms_accepted_at, terms_version, terms_acceptance_ip, terms_acceptance_ua,
              signup_device_fingerprint`}
       FROM pending_registrations
       WHERE token = ANY($1::text[]) AND role = 'helper'
       FOR UPDATE`,
      [bearerTokenCandidates(token)]
    );

    if (!rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'No pending registration found' });
    }

    const reg = rows[0];

    if (reg.otp_locked_until && new Date(reg.otp_locked_until) > new Date()) {
      await client.query('ROLLBACK');
      return res.status(429).json({ error: 'Account locked due to too many failed attempts. Try again in 1 hour.', lockUntil: reg.otp_locked_until });
    }

    const otpHash = hashOtp(otp);
    const expired  = reg.otp_expires_at && new Date(reg.otp_expires_at) < new Date();
    // Use timing-safe comparison to prevent timing attacks on the OTP hash (I-09)
    const storedBuf   = Buffer.from(reg.otp_code || '', 'hex');
    const computedBuf = Buffer.from(otpHash, 'hex');
    const hashMatch   = storedBuf.length === computedBuf.length &&
                        crypto.timingSafeEqual(storedBuf, computedBuf);

    if (!hashMatch || expired) {
      // Atomic bump under the row lock (D-2427); an active lock was
      // already refused above and is never extended here.
      const { rows: bumped } = await client.query(
        `UPDATE pending_registrations SET
            otp_attempts = COALESCE(otp_attempts, 0) + 1,
            otp_locked_until = CASE
              WHEN COALESCE(otp_attempts, 0) + 1 >= 3 THEN NOW() + interval '1 hour'
              ELSE otp_locked_until
            END
          WHERE token = ANY($1::text[])
            AND (otp_locked_until IS NULL OR otp_locked_until <= NOW())
          RETURNING otp_attempts, otp_locked_until`,
        [bearerTokenCandidates(token)],
      );
      await client.query('COMMIT');
      if (!bumped.length) {
        return res.status(429).json({ error: 'Account locked due to too many failed attempts. Try again in 1 hour.', code: 'otp_locked' });
      }
      const newAttempts = bumped[0].otp_attempts;
      if (newAttempts >= 3) {
        return res.status(429).json({ error: 'Too many failed attempts. Locked for 1 hour.', code: 'otp_locked', lockUntil: bumped[0].otp_locked_until });
      }
      return res.status(400).json({ error: 'Invalid or expired OTP', attemptsRemaining: 3 - newAttempts });
    }

    let userId;

    // Review P2-477: helpers must have recorded consent (via
    // /registration-terms) before an account is created.
    if (!(reg.user_id && reg.account_created) && !(reg.terms_accepted_at && reg.terms_version)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Terms must be accepted before verifying', code: 'terms_required' });
    }

    if (reg.user_id && reg.account_created) {
      // Account was already created on a previous OTP verify (idempotent re-verify)
      userId = reg.user_id;
    } else {
      // Create the helper user row
      const { trial_started_at, trial_ends_at } = await trialDefaults();
      const address=pendingAddressActivation.strictRead?await pendingAddress.readVerifiedLocked(client,reg,{helper:true}):reg;
      if(!address)throw Error('Pending registration changed');
      const addr1=(address.address_line1||'').trim()||null;
      const cityU = (reg.city || '').trim() || null;
      const countryU = countriesUtil.normalizeCountry(reg.country, 'US');
      const rawState = (reg.state || '').trim();
      const stateU = rawState
        ? (countriesUtil.hasRegions(countryU) ? rawState.toUpperCase() : rawState)
        : null;
      const preferredCurrency = countriesUtil.getDefaultCurrency(countryU);
      // D-3100: plaintext, ciphertext and blind indexes from one helper.
      const contact = userContactColumns(generateUserId(), {
        email: reg.email, phone: reg.phone || null,
      });

      const userResult = await client.query(`
        INSERT INTO users (email, password_hash, first_name, last_name, phone, zip_code,
                           city, state, address_line1, country, preferred_currency,
                           role, email_verified, onboarding_status, onboarding_completed,
                           membership_tier, profile_completed, tier_selected, terms_accepted, contact_completed,
                           terms_accepted_at, terms_version, terms_acceptance_ip, terms_acceptance_ua,
                           trial_started_at, trial_ends_at, signup_device_fingerprint,
                           email_blind_index, phone_blind_index,
                           id, email_encrypted, phone_encrypted)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'helper', true, 'verified_pending_onboarding', FALSE,
                'tier1', FALSE, TRUE, TRUE, $12,
                $13, $14, $15, $16,
                $17, $18, $19, $20, $21, $22, $23, $24)
        RETURNING id
      `, [contact.email, reg.password_hash, reg.first_name, reg.last_name,
          contact.phone, address.zip_code || null,
          cityU, stateU, addr1, countryU, preferredCurrency,
          Boolean(reg.phone && address.zip_code),
          reg.terms_accepted_at, reg.terms_version, reg.terms_acceptance_ip || null, reg.terms_acceptance_ua || null,
          trial_started_at, trial_ends_at, reg.signup_device_fingerprint || null,
          contact.email_blind_index,
          contact.phone_blind_index,
          contact.id,
          contact.email_encrypted,
          contact.phone_encrypted]);

      userId = userResult.rows[0].id;
      await finishUserContactSuccessorWrite(client, contact, userId);
      await afterStreetWrite(client,{id:userId,expected:{address_line1:addr1,address_line2:null}});

      const { rows: hpUpsertRows } = await client.query(
        `INSERT INTO helper_profiles (user_id, tier, is_listed, service_city, service_state, service_zip, created_at, updated_at)
         VALUES ($1, 'tier1', false, $2, $3, $4, NOW(), NOW())
         ON CONFLICT (user_id) DO UPDATE SET
           service_city = COALESCE(EXCLUDED.service_city, helper_profiles.service_city),
           service_state = COALESCE(EXCLUDED.service_state, helper_profiles.service_state),
           service_zip = COALESCE(EXCLUDED.service_zip, helper_profiles.service_zip),
           updated_at = NOW()
         RETURNING id`,
        [userId, cityU, stateU, address.zip_code || null],
      );
      // Mint universal entity IDs (migration 670) inside the same transaction.
      {
        const { getOrMintEntityId, grantLink } = require('../lib/entityIds');
        const personPublicId = await getOrMintEntityId(client, 'person', userId);
        let helperProfileId = hpUpsertRows[0]?.id;
        if (!helperProfileId) {
          const { rows: hpIdRows } = await client.query(
            'SELECT id FROM helper_profiles WHERE user_id = $1', [userId]
          );
          helperProfileId = hpIdRows[0]?.id;
        }
        if (helperProfileId) {
          const profilePublicId = await getOrMintEntityId(client, 'helper_profile', helperProfileId);
          await grantLink(client, { subjectId: personPublicId, objectId: profilePublicId, relation: 'acts_as' });
        }
      }

      // Mark the pending row so we don't re-create on retry
      await client.query(
        `UPDATE pending_registrations
         SET user_id = $1, account_created = true, otp_code = NULL, otp_attempts = -1
         WHERE id = $2`,
        [userId, reg.id]
      );

      // Growth: role only. membership_tier 'tier1' has no coded mapping to
      // the schema's tier enum, and reg.country is not selected by this
      // flow's pending_registrations read, so neither is emitted.
      await require('../growth/emit').emitDomainEvent(client, 'account.signed_up', { role: 'helper' }, { userId, req });
      await require('../growth/emit').emitDomainEvent(client, 'account.verified', { role: 'helper' }, { userId, req });
    }

    // Slice 1 (D-1233): helper signup verification unlocks any invite
    // addressed to this email, in the same transaction that verifies the
    // account. Idempotent on re-verify: redeemed invites mint nothing.
    const minted = await require('../services/access/inviteAutoGrant').mintVerifiedInviteGrants(client, { userId, email: reg.email });

    await client.query('COMMIT');

    if (minted.feature?.length || minted.investor?.length) {
      try { require('../services/access/featureRegistry').invalidateUser(userId); } catch { /* cache only; grants are already committed */ }
    }

    // Fetch the full user row (outside txn - data is committed)
    const { rows: fullRows } = await pool.query(
      `SELECT id, first_name, last_name, ${contactRead.project(['email', 'phone'])}, role, email_verified, is_verified,
              onboarding_status, onboarding_completed, contact_completed, profile_completed,
              tier_selected, w9_completed, terms_accepted, membership_tier, id_verified,
              background_check_passed, city, state, zip_code,
              trial_started_at, trial_ends_at, didit_status, didit_verified_at,
              COALESCE(didit_enforcement_required, FALSE) AS didit_enforcement_required
       FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`,
      [userId]
    );
    const user = contactRead.hydrate(fullRows[0], ['email', 'phone']);

    const tokens = generateTokens(user);
    const issued = await insertSession(pool, { user, tokens });
    setIssuedSessionCookies(res, tokens, issued);

    await issueSessionCsrf(res, userId, tokens.sid);
    res.json({
      message: 'Email verified',
      user: formatAuthUser(user),
      ...bodyTokens(req, tokens),
    });
  } catch (err) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    }
    logger.error('verifyOTP error:', { err });
    res.status(500).json({ error: 'OTP verification failed' });
  } finally {
    if (client) client.release();
  }
}

// ── 3. Resend OTP ──────────────────────────────────────────
// POST /api/helper-registration/resend-otp
async function resendOTP(req, res) {
  try {
    const { email, token } = req.body;
    if (!email && !token) {
      return res.status(400).json({ error: 'Email or token required' });
    }

    const otp = generateOTP();
    const otpHash = hashOtp(otp);
    const otp_expires = otpExpiry();

    const lookup = token
      ? { where: 'token = ANY($3::text[])', value: bearerTokenCandidates(token) }
      : { where: 'email = $3', value: String(email).trim().toLowerCase() };

    const { rows } = await pool.query(
      `UPDATE pending_registrations
       SET otp_code = $1, otp_expires_at = $2, otp_last_sent_at = NOW()
       WHERE ${lookup.where} AND role = 'helper'
         AND (otp_locked_until IS NULL OR otp_locked_until <= NOW())
         AND (otp_last_sent_at IS NULL
              OR otp_last_sent_at <= NOW() - ($4::int * interval '1 millisecond'))
       RETURNING email`,
      [otpHash, otp_expires, lookup.value, OTP_RESEND_COOLDOWN_MS]
    );

    if (!rows.length) {
      // Distinguish lock/cooldown from a missing registration without
      // issuing a code either way (D-2427).
      const { rows: existing } = await pool.query(
        `SELECT otp_locked_until FROM pending_registrations
          WHERE ${token ? 'token = ANY($1::text[])' : 'email = $1'} AND role = 'helper' LIMIT 1`,
        [lookup.value],
      );
      if (!existing.length) {
        return res.status(404).json({ error: 'No pending registration found' });
      }
      if (existing[0].otp_locked_until && new Date(existing[0].otp_locked_until) > new Date()) {
        return res.status(429).json({
          error: 'Account locked due to too many failed attempts. Try again in 1 hour.',
          code: 'otp_locked', lockUntil: existing[0].otp_locked_until,
        });
      }
      return res.status(429).json({
        error: 'Please wait before requesting another code.',
        code: 'resend_cooldown', retryAfterMs: OTP_RESEND_COOLDOWN_MS,
      });
    }

    await sendOTPEmail(rows[0].email, otp, resolveRequestLanguage(req));
    res.json({ message: 'New OTP sent' });
  } catch (err) {
    logger.error('resendOTP error:', { err });
    res.status(500).json({ error: 'Resend OTP failed' });
  }
}

// ── 5. Submit Onboarding Profile ─────────────────────────
// PUT /api/helper-registration/onboarding/profile
async function submitOnboardingProfile(req, res) {
  try {
    const userId = req.user.id;
    const approved = hasCapability(req, 'helper.offer_services');
    const { phone, city, state, zip_code, bio, skills } = req.body;

    if (!phone || !city || !state || !zip_code)
      return res.status(400).json({ error: 'Required profile fields missing' });

    // Update contact fields on users table (no bio/skills - those live in helper_profiles)
    const contact = userContactColumns(userId, { phone });
    const { rowCount } = await runUserContactSourceWrite(pool, async client => {
      const result = await client.query(`
      UPDATE users SET
        phone             = $1,
        phone_encrypted   = $7,
        phone_blind_index = $8,
        city              = $2,
        state             = $3,
        zip_code          = $4,
        profile_completed = true,
        contact_completed = true,
        onboarding_status = CASE WHEN onboarding_status = 'verified_pending_onboarding'
                                 THEN 'onboarding_in_progress' ELSE onboarding_status END
      WHERE id = $5 AND (role = 'helper' OR $6::boolean)
    `, [contact.phone, city, state, zip_code, userId, approved,
        contact.phone_encrypted, contact.phone_blind_index]);
      if (result.rowCount === 1) await finishUserContactSuccessorWrite(client, contact, userId);
      return result;
    }, 'helper_onboarding_contact');
    if (!rowCount) return res.status(404).json({ error: 'Helper not found' });

    // Upsert bio and location into helper_profiles
    await pool.query(`
      INSERT INTO helper_profiles (user_id, bio_long, service_city, service_state, service_zip)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (user_id) DO UPDATE SET
        bio_long      = EXCLUDED.bio_long,
        service_city  = EXCLUDED.service_city,
        service_state = EXCLUDED.service_state,
        service_zip   = EXCLUDED.service_zip,
        updated_at    = NOW()
    `, [userId, bio || null, city, state, zip_code]);

    res.json({ message: 'Profile saved', onboarding_step: 'profile_complete' });
  } catch (err) {
    logger.error('submitOnboardingProfile error:', { err });
    res.status(500).json({ error: 'Profile save failed' });
  }
}


// ── 7. Submit Background Check ───────────────────────
async function submitBackgroundCheck(req, res) {
  try {
    const userId = req.user.id;
    const approved = hasCapability(req, 'helper.offer_services');
    const { background_check_consent } = req.body;

    if (!background_check_consent)
      return res.status(400).json({ error: 'Background check consent required' });

    // Review P2-595: never overwrite an existing result; record consent only.
    const { rows } = await pool.query(`
      UPDATE users SET
        background_check_status = COALESCE(background_check_status, 'consented'),
        onboarding_status       = CASE WHEN onboarding_status = 'verified_pending_onboarding'
                                       THEN 'onboarding_in_progress' ELSE onboarding_status END
      WHERE id = $1 AND (role = 'helper' OR $2::boolean)
      RETURNING background_check_status, background_check_passed
    `, [userId, approved]);
    if (!rows.length) return res.status(404).json({ error: 'Helper not found' });

    res.json({ message: 'Background check consent recorded', onboarding_step: 'background_submitted',
      background_check_status: rows[0].background_check_status });
  } catch (err) {
    logger.error('submitBackgroundCheck error:', { err });
    res.status(500).json({ error: 'Background check submission failed' });
  }
}

// ── 8. Get Onboarding Status ─────────────────────────
async function getOnboardingStatus(req, res) {
  try {
    const userId = req.user.id;
    const approved = hasCapability(req, 'helper.offer_services');
    const { rows } = await pool.query(
      `SELECT ${ONBOARDING_COLUMNS}, membership_tier, trial_ends_at, tier_selected, w9_completed
       FROM users WHERE id = $1 AND (role = 'helper' OR $2::boolean)`,
      [userId, approved]
    );
    if (!rows.length)
      return res.status(404).json({ error: 'Helper not found' });

    const u = rows[0];
    const onboarding = deriveHelperOnboarding(u);
    let onboarding_step = 'email_verified';
    if (onboarding.complete && u.onboarding_completed) onboarding_step = 'active';
    else if (onboarding.complete) onboarding_step = 'ready_to_finalize';
    else if (onboarding.steps.profile) onboarding_step = 'profile_complete';

    res.json({
      onboarding_step,
      steps:                   onboarding.steps,
      missing:                 onboarding.missing,
      membership_tier:         u.membership_tier,
      id_verified:             onboarding.steps.identityVerified,
      background_check_passed: onboarding.steps.background === 'passed',
      profile_complete:        onboarding.steps.profile,
      terms_accepted:          onboarding.steps.terms,
      terms_reacknowledgment_required: onboarding.termsReacknowledgmentRequired,
      current_terms_version:   onboarding.currentTermsVersion,
      accepted_terms_version:  onboarding.acceptedTermsVersion,
      onboarding_completed:    Boolean(u.onboarding_completed),
      w9_completed:            Boolean(u.w9_completed), // Review P2-2-F08: W9Form filed-state
      canBrowseJobs:           true,
      canApplyToJobs:          Boolean(u.onboarding_completed && onboarding.complete),
      canAppearInSearch:       Boolean(u.onboarding_completed && onboarding.canAppearInSearch),
    });
  } catch (err) {
    logger.error('getOnboardingStatus error:', { err });
    res.status(500).json({ error: 'Failed to get onboarding status' });
  }
}



// ── 11. Save W9 information ────────────────────────────
// POST /api/helper-registration/w9
async function saveW9(req, res) {
  try {
    const userId = req.user.id;
    const { legalName, businessName, taxClassification, tin, address, signatureData, certify } = req.body;

    if (!legalName || !taxClassification || !tin || !address || !signatureData || !certify) {
      return res.status(400).json({ error: 'Missing required W9 fields' });
    }

    const sanitizedTIN = String(tin).replace(/\D/g, '');
    if (sanitizedTIN.length < 9) {
      return res.status(400).json({ error: 'TIN must be at least 9 digits' });
    }

    // Note: tin_verified column does not exist in this DB - omitted from INSERT
    await withTransaction(pool, async (client) => {
      // The tax record and the user's completion flags are one compliance
      // transition. Never expose an onboarding state that has no matching W-9.
      const privateFields = w9PrivateFields.prepare();
      const tinCipher=encrypt(sanitizedTIN, { purpose: 'tax', table: 'w9_records', column: 'tin_encrypted', rowId: userId });
      const tinIntegrity=await w9TinIntegrity.beginIfStaged(client,{userId,tin:sanitizedTIN,cipher:tinCipher});
      const insertW9 = `INSERT INTO w9_records
         (user_id, legal_name, business_name, tax_classification, ssn_last4, tin_encrypted,
          address, signature_data, signature_data_encrypted, signed_at, ip_address, user_agent, year_applicable)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, NOW(), $9, $10, $11)`;
      const inserted = await client.query(
        w9PrivateFields.insertSql(insertW9, {...privateFields,tinIntegrity}),
        [
          userId, legalName, businessName || null, taxClassification,
          maskTIN(sanitizedTIN).slice(-4), tinCipher,
          address, encryptSignature('w9', userId, signatureData),
          hashIP(req.ip || 'unknown'), req.headers['user-agent'] || '',
          new Date().getUTCFullYear()
        ]
      );
      await w9PrivateFields.finish(client, inserted, userId, privateFields);
      if(tinIntegrity)await tinIntegrity.verify(inserted);

      const completion=await client.query(
        `UPDATE users
         SET w9_completed    = TRUE,
             w9_on_file      = TRUE,
             tax_id_last4    = $1,
             w9_submitted_at = NOW(),
             updated_at      = NOW()
         WHERE id = $2`,
        [maskTIN(sanitizedTIN).slice(-4), userId]
      );
      if(tinIntegrity)await tinIntegrity.verifyCompletion(inserted,completion);
    }, 'save_helper_w9');

    return res.json({ message: 'W9 saved successfully' });
  } catch (err) {
    logger.error('saveW9 error:', { err });
    return res.status(500).json({ error: 'Failed to save W9 information' });
  }
}

// ── 12. Accept terms ──────────────────────────────────
// POST /api/helper-registration/accept-terms
async function acceptTerms(req, res) {
  try {
    const userId = req.user.id;
    const approved = hasCapability(req, 'helper.offer_services');
    const termsVersion = CURRENT_HELPER_TERMS_VERSION;
    const { rows } = await pool.query(
      `UPDATE users
       SET terms_accepted      = TRUE,
           terms_accepted_at   = NOW(),
           terms_version       = $1,
           terms_acceptance_ip = $2,
           terms_acceptance_ua = $3,
           updated_at          = NOW()
       WHERE id = $4 AND (role = 'helper' OR $5::boolean)
       RETURNING id`,
      [
        termsVersion,
        hashIP(req.ip || 'unknown')?.slice(0, TERMS_IP_HASH_MAX_LEN) || null,
        req.headers['user-agent'] || '',
        userId,
        approved
      ]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Helper account not found' });
    }
    return res.json({ message: 'Terms accepted' });
  } catch (err) {
    logger.error('acceptTerms helper error:', { err });
    return res.status(500).json({ error: 'Failed to accept terms' });
  }
}

// Review P2-477: record terms consent on the pending registration (by its
// opaque token) before OTP verification, without re-sending the OTP.
async function acceptPendingTerms(req, res) {
  const { token, accepted } = req.body || {};
  if (!token || typeof token !== 'string') return res.status(400).json({ error: 'Token required' });
  if (accepted !== true) return res.status(400).json({ error: 'Terms must be accepted', code: 'terms_required' });
  try {
    const termsVersion = CURRENT_HELPER_TERMS_VERSION;
    const { rows } = await pool.query(
      `UPDATE pending_registrations
       SET terms_accepted_at   = NOW(),
           terms_version       = $2,
           terms_acceptance_ip = $3,
           terms_acceptance_ua = $4,
           signup_device_fingerprint = $5
       WHERE token = ANY($1::text[]) AND role = 'helper' AND COALESCE(account_created, false) = false
       RETURNING id`,
      [bearerTokenCandidates(token), termsVersion,
        hashIP(req.ip || 'unknown')?.slice(0, TERMS_IP_HASH_MAX_LEN) || null,
        String(req.headers['user-agent'] || '').slice(0, 500),
        readDeviceFingerprint(req)] // Review P2-6-F12
    );
    if (!rows.length) return res.status(404).json({ error: 'No pending registration found' });
    return res.json({ message: 'Terms accepted', terms_version: termsVersion });
  } catch (err) {
    logger.error('acceptPendingTerms error:', { err });
    return res.status(500).json({ error: 'Failed to accept terms' });
  }
}

// ── 13. Finalize helper onboarding ──────────────────────
// POST /api/helper-registration/finalize
async function finalizeRegistration(req, res) {
  try {
    const userId = req.user.id;
    const approved = hasCapability(req, 'helper.offer_services');
    const { rows } = await pool.query(
      `UPDATE users
       SET onboarding_completed = TRUE,
           onboarding_status    = 'onboarding_complete',
           updated_at           = NOW()
       WHERE id = $1 AND (role = 'helper' OR $2::boolean)
         AND email_verified AND profile_completed AND contact_completed
         AND terms_accepted AND terms_accepted_at IS NOT NULL AND terms_version = $3
         AND didit_status = 'verified'
       RETURNING id`,
      [userId, approved, CURRENT_HELPER_TERMS_VERSION]
    );
    if (!rows.length) {
      // Review P2-593: prerequisites are re-checked in the UPDATE itself.
      return res.status(409).json({ error: 'Onboarding prerequisites not met', code: 'onboarding_step_missing' });
    }
    return res.json({ message: 'Helper registration finalized' });
  } catch (err) {
    logger.error('finalizeRegistration error:', { err });
    return res.status(500).json({ error: 'Failed to finalize registration' });
  }
}


module.exports = {
  startRegistration,
  verifyOTP,
  resendOTP,
  getCategories,
  submitOnboardingProfile,
  submitBackgroundCheck,
  getOnboardingStatus,
  saveW9,
  acceptTerms,
  acceptPendingTerms,
  finalizeRegistration,
};

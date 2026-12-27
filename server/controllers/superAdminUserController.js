'use strict';

/**
 * Super-Admin User Management Controller
 *
 * Implements full user-account create/edit endpoints used by the super-admin
 * (and regional admins, scoped to their region). Every change is recorded
 * to `admin_user_action_log` (per-field) plus the legacy `admin_audit_log`
 * (free-form) so existing dashboards keep working.
 *
 * Endpoints:
 *   POST  /admin/super/users/create-full
 *   PUT   /admin/super/users/:userId/edit-full
 *   GET   /admin/super/users/in-region
 */

const { userContactRead: contactRead } = require('../security/userContactRead');
const { contactWrite } = require('../security/userContactWriteMode');
const { likeContains } = require('../utils/likeEscape');
const REGIONAL_CONTACT = [{alias:'u',prefix:'user',fields:{email:'email'},deleted:'null'}];
const bcrypt = require('bcrypt');
const crypto = require('crypto');

const db     = require('../db');
const logger = require('../utils/logger');
const countriesUtil = require('../utils/countries');
const {
  logAdminAction,
  logUserAction,
  markUserActionsNotified,
} = require('../services/auditService');
const { sendNotification } = require('../services/notificationService');
const { withTransaction }  = require('../utils/transaction');
const { userIdEq } = require('../utils/schemaProbe');
const tokenRevocationService = require('../services/tokenRevocationService');
const adminAccountRequestService = require('../services/adminAccountRequestService');
const { latestFreshAuthEvent, FRESH_AUTH_TTL_MINUTES } = require('../middleware/requireFreshAuth');
const { userMatchesAnyRegion } = require('../middleware/regionAuth');
const modeRoleUtil = require('../utils/modeRole');
const { generateUserId, userContactColumns } = require('../security/contactFields');
const LOGISTICS_ROLE_VALUES = Object.freeze([
  'individual_buyer',
  'business_buyer',
  'organizer',
  'reseller',
  'franchise_buyer',
  'sourcing_operator',
  'logistics_coordinator',
  'warehouse_operator',
  'compliance_reviewer',
  'admin',
  'super_admin',
]);

// Roles assignable through the edit-full endpoint. `admin` is appended at the
// validation site; `super_admin` can additionally only be granted by a
// super_admin (regional admins are blocked - fail closed).
const ALLOWED_ROLES = Object.freeze(['customer', 'helper', 'helper_pro', 'broker', 'employee']);

// ── Constants ───────────────────────────────────────────────────────────────

const ACCOUNT_TYPE_CONFIG = Object.freeze({
  customer:                { role: 'customer',    default_mode: 'customer',                helperTier: null },
  helper:                  { role: 'helper',      default_mode: 'helper',                  helperTier: 'tier1' },
  helper_pro:              { role: 'helper_pro',  default_mode: 'helper',                  helperTier: 'tier2' },
  broker:                  { role: 'broker',      default_mode: 'helper',                  helperTier: 'tier3' },
  logistics:               { role: 'customer',    default_mode: 'logistics',               helperTier: null },
  business_owner:          { role: 'helper',      default_mode: 'business_owner',          helperTier: 'tier1' },
  restaurant_customer:     { role: 'customer',    default_mode: 'restaurant_customer',     helperTier: null },
  restaurant_owner:        { role: 'helper',      default_mode: 'restaurant_owner',        helperTier: 'tier1' },
  restaurant_manager:      { role: 'helper',      default_mode: 'restaurant_manager',      helperTier: 'tier1' },
  restaurant_staff:        { role: 'helper',      default_mode: 'restaurant_staff',        helperTier: 'tier1' },
  restaurant_runner:       { role: 'helper',      default_mode: 'restaurant_runner',       helperTier: 'tier1' },
  consultant:              { role: 'helper',      default_mode: 'consultant',              helperTier: 'tier1' },
  tool_owner:              { role: 'helper',      default_mode: 'tool_owner',              helperTier: 'tier1' },
  franchise_applicant:     { role: 'customer',    default_mode: 'franchise_applicant',     helperTier: null },
  life_only:               { role: 'customer',    default_mode: 'life_only',               helperTier: null },
  business_manager:        { role: 'helper',      default_mode: 'business_manager',        helperTier: 'tier1' },
  business_representative: { role: 'helper',      default_mode: 'business_representative', helperTier: 'tier1' },
  business_employee:       { role: 'helper',      default_mode: 'business_employee',       helperTier: 'tier1' },
  business_support_agent:  { role: 'helper',      default_mode: 'business_support_agent',  helperTier: 'tier1' },
  employee:                { role: 'employee',    default_mode: 'life_only',               helperTier: null, logisticsRole: null },
  operations_employee:     { role: 'employee',    default_mode: 'life_only',               helperTier: null, logisticsRole: 'logistics_coordinator' },
  compliance_employee:     { role: 'employee',    default_mode: 'life_only',               helperTier: null, logisticsRole: 'compliance_reviewer' },
  admin:                   { role: 'admin',       default_mode: 'admin',                   helperTier: null },
  super_admin:             { role: 'super_admin', default_mode: 'admin',                   helperTier: null },
});
const ALLOWED_ACCOUNT_TYPES = Object.freeze(Object.keys(ACCOUNT_TYPE_CONFIG));
const SENSITIVE_FIELDS = new Set(['password', 'password_hash']);

// Editable fields with simple metadata. Boolean fields are coerced; password
// is handled separately. `column` is the actual DB column name.
const EDITABLE_FIELDS = [
  { key: 'email',                   column: 'email',                   type: 'email' },
  { key: 'first_name',              column: 'first_name',              type: 'string' },
  { key: 'last_name',               column: 'last_name',               type: 'string' },
  { key: 'phone',                   column: 'phone',                   type: 'string' },
  { key: 'city',                    column: 'city',                    type: 'string' },
  { key: 'state',                   column: 'state',                   type: 'string' },
  { key: 'zip_code',                column: 'zip_code',                type: 'string' },
  { key: 'country',                 column: 'country',                 type: 'country' },
  { key: 'membership_tier',         column: 'membership_tier',         type: 'string' },
  { key: 'subscription_status',     column: 'subscription_status',     type: 'string' },
  { key: 'role',                    column: 'role',                    type: 'enum', enumValues: ['customer', 'helper', 'helper_pro', 'broker', 'employee', 'admin', 'super_admin'] },
  { key: 'email_verified',          column: 'email_verified',          type: 'boolean' },
  { key: 'background_check_passed', column: 'background_check_passed', type: 'boolean' },
  { key: 'is_active',               column: 'is_active',               type: 'boolean' },
];

// ── Helpers ─────────────────────────────────────────────────────────────────

function isValidEmail(s) {
  return typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
}

function coerceBoolean(v) {
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === 1 || v === '1') return true;
  if (v === 'false' || v === 0 || v === '0') return false;
  return Boolean(v);
}

function normalizeValue(field, raw) {
  if (raw === null || raw === undefined) return null;
  switch (field.type) {
    case 'email':   return String(raw).trim().toLowerCase();
    case 'string':  return String(raw).trim() === '' ? null : String(raw).trim();
    case 'boolean': return coerceBoolean(raw);
    case 'enum':    return String(raw).trim();
    case 'country': return countriesUtil.normalizeCountry(raw);
    default:        return raw;
  }
}

function safeDisplay(field, value) {
  if (SENSITIVE_FIELDS.has(field) || (contactRead.encrypted && ['email', 'phone'].includes(field))) return '[REDACTED]';
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
}

function resolveAccountTypeConfig(rawAccountType) {
  const key = String(rawAccountType || '').trim().toLowerCase();
  return ACCOUNT_TYPE_CONFIG[key] || null;
}

async function getUserSnapshot(client, userId) {
  const { rows } = await client.query(
    `SELECT id, ${contactRead.project(['email'])}, first_name, last_name, ${contactRead.project(['phone'])}, role,
            city, state, zip_code, country, latitude, longitude,
            logistics_role,
            membership_tier, subscription_status,
            email_verified, is_verified, background_check_passed,
            is_active
       FROM users
      WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL' : ''}`,
    [userId]
  );
  return contactRead.hydrate(rows[0], ['email', 'phone']) || null;
}

function normalizeLogisticsRole(raw, fallback = null) {
  if (raw === undefined) return fallback;
  if (raw === null) return null;
  const value = String(raw).trim().toLowerCase();
  if (!value) return null;
  return LOGISTICS_ROLE_VALUES.includes(value) ? value : '__invalid__';
}

// ── In-person verification at creation ────────────────────────────────────
// ADM-176: the three verification flags may be set at creation only by an
// attested in-person check from the creating admin. Each attested type gets
// a row in user_verification_records in the same transaction as the user
// insert, and only then is the matching flag set true. The top-level
// email_verified / is_verified / background_check_passed fields in the
// request body are still ignored: ticking them does nothing.
// Dec 2 audit batch (D-1101): the `identity` attestation is retired.
// Identity comes only from a fresh Didit record now; a single admin
// attesting identity in person no longer sets users.is_verified (the flag
// itself is retired as a gate). The two-admin in-person attestation the
// audit mentions does not exist yet and is future work, not this batch.
const IN_PERSON_VERIFICATION_TYPES = Object.freeze({
  email: 'email_verified',
  background_check: 'background_check_passed',
});
const ID_DOCUMENT_TYPES = Object.freeze(['passport', 'drivers_license', 'national_id', 'other']);

function parseInPersonVerification(raw) {
  if (raw === undefined || raw === null) return { attestations: [], errors: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { attestations: [], errors: { in_person_verification: 'In-person verification must be an object.' } };
  }
  const errors = {};
  // Dec 2 audit batch (D-1101): an identity attestation is a 400, not a
  // silently dropped flag — identity is verified by Didit only.
  if (raw.identity !== undefined && raw.identity !== null) {
    errors['in_person_verification.identity'] = 'Identity is verified by Didit only; in-person identity attestation is retired.';
  }
  const attestations = [];
  for (const [type, column] of Object.entries(IN_PERSON_VERIFICATION_TYPES)) {
    const entry = raw[type];
    if (entry === undefined || entry === null) continue;
    if (typeof entry !== 'object' || Array.isArray(entry) || entry.verified !== true) continue;
    const idDocumentType = typeof entry.id_document_type === 'string' ? entry.id_document_type.trim() : '';
    if (!ID_DOCUMENT_TYPES.includes(idDocumentType)) {
      errors[`in_person_verification.${type}`] = 'Select the ID shown for this in-person check.';
      continue;
    }
    const note = typeof entry.note === 'string' ? entry.note.trim() : '';
    if (note.length > 500) {
      errors[`in_person_verification.${type}`] = 'Note must be 500 characters or fewer.';
      continue;
    }
    attestations.push({ type, column, idDocumentType, note: note === '' ? null : note });
  }
  return { attestations, errors: Object.keys(errors).length ? errors : null };
}

// ── C1 fix: privilege gates for edit-full ────────────────────────────────────
// A regular or regional admin must never be able to touch an admin account,
// nor change any user's password or role. Super-admins always pass. Other
// admins may change passwords/roles only with the `manage_admin_accounts`
// grant, and may never edit admin/super_admin targets at all.
const ADMIN_ROLES = new Set(['admin', 'super_admin']);

function isSuperCaller(req) {
  return req.isSuper === true || req.user?.role === 'super_admin';
}

// ADM-171: use the canonical hasGlobalGrant from adminAuth (honors
// delegation_grants) instead of a local copy that only queried
// admin_permission_grants and rejected delegated grant holders.
const { hasGlobalGrant } = require('../middleware/adminAuth');

async function regionAccessOrFail(req, targetUser) {
  if (req.isSuper) return null;
  if (req.region_scope_unavailable) {
    return {
      status: 503,
      error: 'Region authorization is temporarily unavailable. Please retry.',
      code: 'region_authorization_unavailable',
    };
  }
  const regions = req.assigned_regions;
  if (regions === null || regions === undefined) return null;
  if (!Array.isArray(regions) || regions.length === 0) return null;
  if (!userMatchesAnyRegion(targetUser, regions)) {
    return { status: 403, error: 'Access denied: user is outside your assigned region.' };
  }
  // Tag the matched region (first match) for audit logging
  const matched = regions.find(r => userMatchesAnyRegion(targetUser, [r]));
  return { matchedRegionId: matched?.id || null };
}

// ── POST /admin/super/users/create-full ─────────────────────────────────────

exports.createUserFull = async (req, res) => {
  try {
    const adminId = req.user.id;
    const body    = req.body || {};

    const {
      email, password,
      first_name, last_name,
      phone, city, state, zip_code,
      country: rawCountry = 'US',
      role = 'customer',
      account_type,
      membership_tier = null,
      subscription_status = 'none',
      // ADM-176: top-level verification flags are ignored at creation. A
      // new account is born unverified; the verification workflows set
      // these flags. The only exception is in_person_verification below.
      in_person_verification: rawInPersonVerification = undefined,
      logistics_role: rawLogisticsRole = undefined,
      business_name = null,
      notes = null,
    } = body;

    const country = countriesUtil.normalizeCountry(rawCountry);

    // ── Validation ────────────────────────────────────────────────────────
    const errors = {};
    if (!isValidEmail(email))                errors.email     = 'Valid email is required.';
    if (!password || password.length < 8)    errors.password  = 'Password must be at least 8 characters.';
    if (!first_name?.toString().trim())      errors.first_name = 'first_name is required.';
    if (!last_name?.toString().trim())       errors.last_name  = 'last_name is required.';
    const selectedAccountType = account_type ?? role;
    const accountTypeConfig = resolveAccountTypeConfig(selectedAccountType);
    if (!accountTypeConfig) {
      errors.role = `account type must be one of: ${ALLOWED_ACCOUNT_TYPES.join(', ')}.`;
    }
    if (!countriesUtil.isValidCountry(country)) errors.country  = 'Invalid country code.';
    if (state && !countriesUtil.isValidRegion(country, state)) {
      errors.state = `Invalid state/region for ${country}.`;
    }
    if (zip_code && !countriesUtil.isValidPostal(country, zip_code)) {
      errors.zip_code = `Invalid postal code for ${country}.`;
    }
    if (Object.keys(errors).length) {
      return res.status(400).json({ error: 'Validation failed', fields: errors });
    }

    // In-person attestations are validated like any other field: a checked
    // type without the ID shown is a 400, not a silently dropped flag.
    const { attestations, errors: attestationErrors } = parseInPersonVerification(rawInPersonVerification);
    if (attestationErrors) {
      return res.status(400).json({ error: 'Validation failed', fields: attestationErrors });
    }
    const verifiedColumns = new Set(attestations.map((a) => a.column));

    const normalizedEmail = email.trim().toLowerCase();
    const effectiveAccountType = account_type ?? role;
    const resolvedAccountType = resolveAccountTypeConfig(effectiveAccountType);
    const resolvedRole = resolvedAccountType.role;
    const resolvedDefaultMode = resolvedAccountType.default_mode;
    const resolvedLogisticsRole = normalizeLogisticsRole(
      rawLogisticsRole,
      resolvedAccountType.logisticsRole ?? null,
    );
    if (resolvedLogisticsRole === '__invalid__') {
      return res.status(400).json({
        error: 'Validation failed',
        fields: { logistics_role: `logistics_role must be one of: ${LOGISTICS_ROLE_VALUES.join(', ')}` },
      });
    }

    // Email uniqueness
    const emailLookup = contactRead.emailLookup(normalizedEmail, { legacyLower: true });
    const { rows: dup } = await db.query(
      `SELECT id FROM users WHERE ${emailLookup.where}`, emailLookup.params
    );
    if (dup.length) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    if (resolvedRole === 'super_admin' && req.user.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only super_admin can create another super_admin.' });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    // Dec 1 audit batch (D-1114): creating an admin or super-admin account
    // is a two-person action. File a create_admin_account request instead
    // of creating directly; the maker proves fresh step-up inline (this
    // route has no step-up middleware) and communicates the temporary
    // password out of band. In-person attestations do not apply to admin
    // accounts created through the request flow.
    if (resolvedRole === 'admin' || resolvedRole === 'super_admin') {
      const freshAuth = await latestFreshAuthEvent(adminId, 'admin_account_request');
      if (!freshAuth) {
        return res.status(401).json({
          error: `Fresh authentication required. Complete TOTP step-up within the last ${FRESH_AUTH_TTL_MINUTES} minutes.`,
          code: 'fresh_auth_required',
        });
      }
      try {
        const request = await adminAccountRequestService.createRequest({
          actionType: 'create_admin_account',
          payload: {
            email: normalizedEmail,
            first_name: first_name.trim(),
            last_name: last_name.trim(),
            role: resolvedRole,
            password_hash: passwordHash,
          },
          requestedBy: adminId,
          req,
        });
        return res.status(202).json({
          request,
          message: 'Admin account request filed. A second super-admin must approve it before the account is created.',
        });
      } catch (err) {
        if (err.code === 'admin_account_request_duplicate') {
          return res.status(409).json({ error: err.message, code: err.code });
        }
        throw err;
      }
    }

    const referralCode = crypto.randomBytes(6).toString('hex');
    const isHelper = ['helper', 'helper_pro', 'broker'].includes(resolvedRole) || modeRoleUtil.roleForMode(resolvedDefaultMode, { currentRole: resolvedRole }) === 'helper';
    const tier = membership_tier || resolvedAccountType.helperTier || null;

    const preferredCurrency = countriesUtil.getDefaultCurrency(country) || 'USD';

    // Normalize state casing for fixed-list countries (US, CA, AU, IN, GB, DE, FR).
    const normalizedState = state
      ? (countriesUtil.hasRegions(country) ? String(state).toUpperCase().trim() : String(state).trim())
      : null;

    const contact = userContactColumns(generateUserId(), {
      email: normalizedEmail, phone: phone || null,
    });
    const result = await withTransaction(db, async (client) => {
      const { rows } = await client.query(contactWrite.choose(`
        INSERT INTO users (
          first_name, last_name, email, password_hash,
          phone, city, state, zip_code, country, preferred_currency,
          default_mode, logistics_role,
          role, membership_tier, subscription_status,
          email_verified, is_verified, background_check_passed,
          is_active,
          onboarding_completed, onboarding_status,
          contact_completed, profile_completed, terms_accepted,
          created_at, updated_at,
          id, email_encrypted, email_blind_index,
          phone_encrypted, phone_blind_index
        ) VALUES (
          $1, $2, $3, $4,
          $5, $6, $7, $8, $9, $10,
          $11, $12,
          $13, $14, $15,
          $16, $17, $18,
          TRUE,
          -- ADM-062: the legal acceptance record must reflect reality. The
          -- user never accepted the Terms; the admin supplied profile data
          -- but onboarding is not complete until the user finishes it.
          FALSE, 'onboarding_in_progress',
          TRUE, TRUE, FALSE,
          NOW(), NOW(), $19, $20, $21, $22, $23
        )
        RETURNING id, first_name, last_name, ${contactRead.project(['email'])}, role,
                  default_mode, logistics_role, membership_tier, subscription_status, is_active,
                  country, preferred_currency,
                  created_at
      `, `
        INSERT INTO users (
          first_name, last_name, is_internal_contact_domain, password_hash,
          contact_phone_us_shape, city, state, zip_code, country, preferred_currency,
          default_mode, logistics_role,
          role, membership_tier, subscription_status,
          email_verified, is_verified, background_check_passed,
          is_active,
          onboarding_completed, onboarding_status,
          contact_completed, profile_completed, terms_accepted,
          created_at, updated_at,
          id, email_encrypted, email_blind_index,
          phone_encrypted, phone_blind_index
        ) VALUES (
          $1, $2, $3, $4,
          $5, $6, $7, $8, $9, $10,
          $11, $12,
          $13, $14, $15,
          $16, $17, $18,
          TRUE,
          -- ADM-062: the legal acceptance record must reflect reality. The
          -- user never accepted the Terms; the admin supplied profile data
          -- but onboarding is not complete until the user finishes it.
          FALSE, 'onboarding_in_progress',
          TRUE, TRUE, FALSE,
          NOW(), NOW(), $19, $20, $21, $22, $23
        )
        RETURNING id, first_name, last_name, ${contactRead.project(['email'])}, role,
                  default_mode, logistics_role, membership_tier, subscription_status, is_active,
                  country, preferred_currency,
                  created_at
      `), [
        first_name.trim(), last_name.trim(), contactWrite.value(contact, 'email'), passwordHash,
        contactWrite.value(contact, 'phone'), city || null, normalizedState, zip_code || null, country, preferredCurrency,
        resolvedDefaultMode, resolvedLogisticsRole, resolvedRole, tier, subscription_status,
        // ADM-176: born unverified unless an in-person attestation in this
        // request verified the type; verification workflows set these flags.
        // Dec 2 audit batch (D-1101): users.is_verified is retired as a
        // gate and no writer sets it anymore, so it is always born false;
        // identity comes only from a fresh Didit record.
        verifiedColumns.has('email_verified'),
        false,
        verifiedColumns.has('background_check_passed'),
        contact.id, contact.email_encrypted, contact.email_blind_index,
        contact.phone_encrypted, contact.phone_blind_index,
      ]);

      const newUser = contactRead.hydrate(rows[0], ['email'], { matchedEmail: normalizedEmail });

      // In-person attestations: one verification record per verified type,
      // in the same transaction as the user insert, so the flags and their
      // evidence commit or roll back together.
      for (const attestation of attestations) {
        await client.query(`
          INSERT INTO user_verification_records
            (user_id, verification_type, method, verified_by, verified_at, id_document_type, note)
          VALUES ($1, $2, 'in_person', $3, NOW(), $4, $5)
        `, [newUser.id, attestation.type, adminId, attestation.idDocumentType, attestation.note]);
      }

      // Helper-profiles row so downstream queries don't 404
      if (isHelper) {
        await client.query(`
          INSERT INTO helper_profiles (user_id, tier, is_listed, created_at, updated_at)
          VALUES ($1, $2, FALSE, NOW(), NOW())
          ON CONFLICT (user_id) DO NOTHING
        `, [newUser.id, tier || 'tier1']);
      }

      // Audit log (per-field log)
      await logUserAction({
        client,
        adminId,
        targetUserId: newUser.id,
        actionType:   'create_user',
        notes:        notes || `Admin-created ${effectiveAccountType} account for ${normalizedEmail}`,
        ipAddress:    req.ip || null,
        impersonatedBy: req.impersonatedBy || null,
      });

      return newUser;
    }, 'super_admin_create_user_full');

    // Legacy free-form audit log (non-blocking)
    logAdminAction({
      adminId,
      action: 'user_created_full',
      targetType: 'user',
      targetId: result.id,
      description: `Created ${effectiveAccountType} account for ${contactRead.encrypted ? result.id : normalizedEmail}`,
      after: { account_type: effectiveAccountType, role: resolvedRole, default_mode: resolvedDefaultMode, logistics_role: resolvedLogisticsRole, ...(contactRead.encrypted ? {} : { email: normalizedEmail }), membership_tier: tier },
      req,
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      message: 'User created successfully',
      user: result,
    });
  } catch (err) {
    logger.error('createUserFull error', { err: err.message });
    // Surface the underlying error detail so super-admins can debug
    // schema mismatches (e.g. invalid enum values) instead of seeing a
    // generic message. This route is requireSuperAdmin-gated so the
    // exposure is limited to trusted users.
    return res.status(500).json({
      error:  'Failed to create user.',
      detail: err.message,
    });
  }
};

// ── PUT /admin/super/users/:userId/edit-full ────────────────────────────────

exports.editUserFull = async (req, res) => {
  const { userId } = req.params;
  const adminId    = req.user.id;
  const body       = req.body || {};

  try {
    // Region scope check (uses pre-loaded assigned_regions)
    const current = await getUserSnapshot(db, userId);
    if (!current) return res.status(404).json({ error: 'User not found.' });

    const region = await regionAccessOrFail(req, current);
    if (region && region.error) {
      return res.status(region.status).json({ error: region.error });
    }
    const regionId = region?.matchedRegionId || null;

    const notify_user            = !!body.notify_user;
    const notification_message   = body.notification_message || null;
    const newPassword            = typeof body.password === 'string' && body.password.length > 0
      ? body.password
      : null;

    // ── C1: privilege gates ─────────────────────────────────────────────
    // Fail closed before any write: non-super callers cannot touch admin
    // accounts, and password/role changes additionally require the
    // `manage_admin_accounts` grant.
    const callerIsSuper = isSuperCaller(req);
    const wantsPasswordChange = newPassword !== null;
    const wantsRoleChange = Object.prototype.hasOwnProperty.call(body, 'role')
      && body.role !== undefined && body.role !== null
      && String(body.role) !== String(current.role);
    if (ADMIN_ROLES.has(current.role) && !callerIsSuper) {
      return res.status(403).json({ error: 'Only a super-admin can modify admin accounts.' });
    }
    if ((wantsPasswordChange || wantsRoleChange) && !callerIsSuper) {
      const granted = await hasGlobalGrant(adminId, 'manage_admin_accounts');
      if (!granted) {
        return res.status(403).json({
          error: 'Changing passwords or roles requires super-admin access or the manage_admin_accounts grant.',
          code: 'privilege_required',
        });
      }
    }
    // ADM-038: changing the email redirects the public password-reset flow,
    // so an email change is equivalent to a password change for takeover
    // purposes. Gate it exactly like password/role changes.
    const wantsEmailChange = Object.prototype.hasOwnProperty.call(body, 'email')
      && body.email !== undefined && body.email !== null
      && String(body.email).trim().toLowerCase() !== String(current.email || '').toLowerCase();
    if (wantsEmailChange && !callerIsSuper) {
      const granted = await hasGlobalGrant(adminId, 'manage_admin_accounts');
      if (!granted) {
        return res.status(403).json({
          error: 'Changing email addresses requires super-admin access or the manage_admin_accounts grant.',
          code: 'privilege_required',
        });
      }
    }
    // ADM-059: identity/background verification flags must go through the
    // real verification workflows (Didit webhook, phone verification,
    // background checks), not direct flips. Super-admins retain the
    // escape hatch. (Dec 1 audit batch, A2: the manual verifyUser action
    // is removed; the Didit webhook is the only writer of didit_status.)
    // Dec 2 audit batch (D-1101): is_verified is no longer editable at
    // all — the flag is retired as a gate and no writer sets it.
    const VERIFICATION_FLAGS = ['email_verified', 'background_check_passed'];
    const wantsVerificationFlagChange = VERIFICATION_FLAGS.some((k) =>
      Object.prototype.hasOwnProperty.call(body, k));
    if (wantsVerificationFlagChange && !callerIsSuper) {
      return res.status(403).json({
        error: 'Verification flags can only be changed by a super-admin or through the verification workflows.',
        code: 'privilege_required',
      });
    }

    // Dec 1 audit batch (D-1113/D-1115): a role change that creates or
    // moves admin standing goes through the two-person request queue.
    // The role change itself is filed as a request; other field changes
    // in the same edit still apply, and the role changes only when a
    // second super-admin approves the request.
    const targetRole = wantsRoleChange ? String(body.role) : null;
    let roleRequest = null;
    if (targetRole) {
      if (targetRole === 'admin' && !ADMIN_ROLES.has(current.role)) {
        roleRequest = { actionType: 'promote_to_admin', payload: { user_id: userId, role: 'admin' } };
      } else if (targetRole === 'super_admin' && current.role !== 'super_admin') {
        roleRequest = { actionType: 'promote_to_super_admin', payload: { user_id: userId, role: 'super_admin' } };
      } else if (current.role === 'super_admin' && targetRole !== 'super_admin') {
        roleRequest = { actionType: 'demote_super_admin', payload: { user_id: userId, role: targetRole } };
      }
    }
    if (roleRequest) {
      const freshAuth = await latestFreshAuthEvent(adminId, 'admin_account_request');
      if (!freshAuth) {
        return res.status(401).json({
          error: `Fresh authentication required. Complete TOTP step-up within the last ${FRESH_AUTH_TTL_MINUTES} minutes.`,
          code: 'fresh_auth_required',
        });
      }
    }

    // Dec 1 audit batch (D-1117): a password change through edit-full
    // requires fresh step-up (purpose super_admin_password_set, same as
    // POST /users/:userId/password) and revokes the victim's tokens
    // before the write, like the dedicated endpoint. A revocation-store
    // outage blocks the change rather than leaving the old session usable.
    if (wantsPasswordChange) {
      const freshAuth = await latestFreshAuthEvent(adminId, 'super_admin_password_set');
      if (!freshAuth) {
        return res.status(401).json({
          error: `Fresh authentication required. Complete TOTP step-up within the last ${FRESH_AUTH_TTL_MINUTES} minutes.`,
          code: 'fresh_auth_required',
        });
      }
      try {
        await tokenRevocationService.revokeAllUserTokens(String(userId));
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
    }

    // File the role request before the edit transaction, so a duplicate
    // request surfaces before any edit is applied. The request is
    // independent of the edit: if the edit then fails, the request stays
    // pending and the role still changes only on approval.
    let filedRequest = null;
    if (roleRequest) {
      try {
        filedRequest = await adminAccountRequestService.createRequest({
          actionType: roleRequest.actionType,
          payload: roleRequest.payload,
          requestedBy: adminId,
          req,
        });
      } catch (err) {
        if (err.code === 'admin_account_request_duplicate') {
          return res.status(409).json({ error: err.message, code: err.code });
        }
        throw err;
      }
    }

    const result = await withTransaction(db, async (client) => {
      const updates = [];
      const values  = [];
      const changes = [];
      let p = 1;

      // Re-fetch inside transaction for consistency
      const fresh = await getUserSnapshot(client, userId);
      if (!fresh) throw new Error('User disappeared mid-edit');

      // ── C1: re-verify the target-role guard inside the transaction ──────
      // (the target's role may have changed between the pre-check and here).
      if (ADMIN_ROLES.has(fresh.role) && !callerIsSuper) {
        throw Object.assign(
          new Error('Only a super-admin can modify admin accounts.'),
          { httpStatus: 403 }
        );
      }

      // ── Country / state / zip cross-validation ──────────────────────────
      // Country defaults to the user's current value when not in the body.
      const effectiveCountry = Object.prototype.hasOwnProperty.call(body, 'country')
        ? countriesUtil.normalizeCountry(body.country)
        : (fresh.country || 'US');
      if (Object.prototype.hasOwnProperty.call(body, 'country') &&
          !countriesUtil.isValidCountry(effectiveCountry)) {
        throw Object.assign(new Error('Invalid country code'), { httpStatus: 400 });
      }
      if (Object.prototype.hasOwnProperty.call(body, 'state') && body.state
          && !countriesUtil.isValidRegion(effectiveCountry, body.state)) {
        throw Object.assign(
          new Error(`Invalid state/region for ${effectiveCountry}`),
          { httpStatus: 400 }
        );
      }
      if (Object.prototype.hasOwnProperty.call(body, 'zip_code') && body.zip_code
          && !countriesUtil.isValidPostal(effectiveCountry, body.zip_code)) {
        throw Object.assign(
          new Error(`Invalid postal code for ${effectiveCountry}`),
          { httpStatus: 400 }
        );
      }

      // ── Standard editable fields ────────────────────────────────────────
      for (const f of EDITABLE_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(body, f.key)) continue;
        // Dec 1 audit batch (D-1115): the role change is pending approval
        // as a request; it is not applied by this edit.
        if (f.key === 'role' && filedRequest) continue;
        const newVal = normalizeValue(f, body[f.key]);
        const oldVal = fresh[f.column];

        // Email uniqueness check
        if (f.key === 'email' && newVal && newVal !== (oldVal || '').toLowerCase()) {
          const lookup = contactRead.emailLookup(newVal, { legacyLower: true });
          const { rows: dup } = await client.query(
            `SELECT id FROM users WHERE ${lookup.where} AND id <> $2`,
            [...lookup.params, userId]
          );
          if (dup.length) throw Object.assign(new Error('Email already in use'), { httpStatus: 409 });
          // ADM-038: a changed email is unverified until the owner re-verifies
          // it. Never carry the old address's verified flag forward.
          updates.push(`email_verified = $${p++}`);
          values.push(false);
          changes.push({
            field:     'email_verified',
            oldValue:  fresh.email_verified,
            newValue:  false,
            actionType: 'edit_email_verified',
          });
        }

        if (f.key === 'role' && newVal && !ALLOWED_ROLES.concat(['admin']).includes(newVal)) {
          throw Object.assign(new Error('Invalid role'), { httpStatus: 400 });
        }

        // Regional admins must never be able to grant super_admin (fail closed).
        if (f.key === 'role' && newVal === 'super_admin' && req.user.role !== 'super_admin') {
          throw Object.assign(new Error('Only a super_admin can grant the super_admin role'), { httpStatus: 403 });
        }

        // Re-uppercase state for fixed-list countries before storing.
        let writeVal = newVal;
        if (f.key === 'state' && newVal && countriesUtil.hasRegions(effectiveCountry)) {
          writeVal = String(newVal).toUpperCase();
        }

        // Compare with appropriate normalization
        const oldNorm = f.type === 'boolean' ? !!oldVal
                      : f.type === 'email'   ? (oldVal || '').toLowerCase()
                      :                        (oldVal == null ? null : String(oldVal));
        const newNorm = f.type === 'boolean' ? !!writeVal
                      : f.type === 'email'   ? (writeVal || '').toLowerCase()
                      :                        (writeVal == null ? null : String(writeVal));

        if (oldNorm === newNorm) continue;

        // D-3100: email/phone writes dual-write ciphertext + blind
        // index from the single helper, in the same statement.
        if (f.key === 'email' || f.key === 'phone') {
          const contact = userContactColumns(userId, { [f.key]: writeVal });
          updates.push(`${contactWrite.field(f.key)} = $${p++}`);
          values.push(contactWrite.encrypted ? contactWrite.value(contact,f.key) : writeVal);
          updates.push(`${f.key}_encrypted = $${p++}`);
          values.push(contact[`${f.key}_encrypted`]);
          updates.push(`${f.key}_blind_index = $${p++}`);
          values.push(contact[`${f.key}_blind_index`]);
        } else {
          updates.push(`${f.column} = $${p++}`);
          values.push(writeVal);
        }
        changes.push({
          field:     f.key,
          oldValue:  oldVal,
          newValue:  writeVal,
          actionType: `edit_${f.key}`,
        });

        // Auto-update preferred_currency when country changes (only if the
        // admin didn't explicitly set it in the same request).
        if (f.key === 'country' && writeVal
            && !Object.prototype.hasOwnProperty.call(body, 'preferred_currency')) {
          const newCcy = countriesUtil.getDefaultCurrency(writeVal) || 'USD';
          updates.push(`preferred_currency = $${p++}`);
          values.push(newCcy);
        }
      }

      // ── Password (always treated specially) ─────────────────────────────
      if (newPassword) {
        if (newPassword.length < 8) {
          throw Object.assign(new Error('Password must be at least 8 characters'), { httpStatus: 400 });
        }
        const hash = await bcrypt.hash(newPassword, 12);
        updates.push(`password_hash = $${p++}`);
        values.push(hash);
        changes.push({
          field: 'password',
          oldValue: '[REDACTED]',
          newValue: '[HASHED]',
          actionType: 'edit_password',
        });
      }

      if (updates.length === 0) {
        return { changesCount: 0, notificationSent: false };
      }

      // ── Apply update ────────────────────────────────────────────────────
      updates.push(`updated_at = NOW()`);
      values.push(userId);
      await client.query(
        `UPDATE users SET ${updates.join(', ')} WHERE id = $${p}`,
        values
      );

      // Dec 1 audit batch (D-1117): a password change invalidates the
      // victim's sessions and revokes passkeys in the same transaction as
      // the hash write, matching POST /users/:userId/password. Tokens were
      // revoked before the transaction (fail-closed on outage).
      if (newPassword) {
        await client.query(
          `UPDATE sessions SET is_valid = false, is_revoked = true WHERE ${userIdEq('user_id')}`,
          [String(userId)]
        );
        await client.query(
          `UPDATE user_passkeys SET revoked_at = NOW() WHERE ${userIdEq('user_id')} AND revoked_at IS NULL`,
          [String(userId)]
        );
        await client.query(
          `UPDATE admin_passkeys SET revoked_at = NOW() WHERE ${userIdEq('user_id')} AND revoked_at IS NULL`,
          [String(userId)]
        );
      }

      // Growth: an admin role grant/change is an account.role_added for the
      // target user (helper_pro maps to helper; staff roles have no schema
      // value and are skipped). No req: the actor is the admin, not the
      // subject.
      const roleChange = changes.find((c) => c.field === 'role');
      const growthRole = roleChange
        ? { customer: 'customer', helper: 'helper', helper_pro: 'helper', broker: 'broker' }[roleChange.newValue]
        : null;
      if (growthRole) {
        await require('../growth/emit').emitDomainEvent(client, 'account.role_added', { role: growthRole }, { userId });
      }

      // Dec 1 audit batch (D-1115/D-1116): a demotion of an admin to a
      // non-admin role runs the same grant-revocation logic updateUserRole
      // performs, so the grants cannot resurrect on re-promotion.
      // (Super-admin demotions never reach here: the role is filed as a
      // request above and skipped in the field loop.)
      if (roleChange && ADMIN_ROLES.has(fresh.role) && !ADMIN_ROLES.has(roleChange.newValue)) {
        const { revokeGrantsOnDemotion } = require('../services/adminAccountLifecycle');
        const { revokedDirectGrants, revokedDelegations } = await revokeGrantsOnDemotion(client, userId, adminId);
        if (revokedDirectGrants > 0 || revokedDelegations > 0) {
          await logAdminAction({
            client,
            adminId,
            action: 'admin_grants_revoked_on_role_demotion',
            targetType: 'user',
            targetId: userId,
            description: `Role demoted from ${fresh.role} to ${roleChange.newValue}: revoked ${revokedDirectGrants} direct grant(s) and ${revokedDelegations} delegation(s) so they cannot resurrect on re-promotion.`,
            before: { role: fresh.role },
            after: { role: roleChange.newValue, revokedDirectGrants, revokedDelegations },
            req,
          });
        }
      }

      // ── Per-field audit rows ────────────────────────────────────────────
      for (const c of changes) {
        await logUserAction({
          client,
          adminId,
          targetUserId: userId,
          actionType:   c.actionType,
          fieldName:    c.field,
          oldValue:     safeDisplay(c.field, c.oldValue),
          newValue:     safeDisplay(c.field, c.newValue),
          ipAddress:    req.ip || null,
          impersonatedBy: req.impersonatedBy || null,
          regionId,
        });
      }

      // ── Notification (optional) ─────────────────────────────────────────
      let notificationSent = false;
      if (notify_user && changes.length > 0) {
        const adminName = `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || 'Administrator';
        const summary   = changes
          .map(c => `${c.field}: ${safeDisplay(c.field, c.oldValue)} → ${safeDisplay(c.field, c.newValue)}`)
          .join('; ');

        try {
          await sendNotification({
            userId,
            type:  'admin:account_change',
            title: 'Your Account Was Modified',
            body:  notification_message
              || `Your account was updated by ${adminName} (admin ID: ${adminId}). Changes: ${summary}`,
            data: {
              admin_id:   adminId,
              admin_name: adminName,
              changes:    changes.map(c => ({
                field: c.field,
                old:   safeDisplay(c.field, c.oldValue),
                new:   safeDisplay(c.field, c.newValue),
              })),
            },
            action_url: '/settings?tab=security',
          });
          notificationSent = true;
          // Best-effort: mark recent log rows as notified
          await markUserActionsNotified({
            client, adminId, targetUserId: userId, notificationId: 0, withinSeconds: 30,
          });
        } catch (e) {
          logger.warn('admin notification dispatch failed', { error: e.message });
        }
      }

      return { changesCount: changes.length, notificationSent, changes };
    }, 'super_admin_edit_user_full');

    // Legacy free-form log. Dec 1 audit batch (D-1117): never swallow the
    // failure silently — an edit must not land with no user_edited_full
    // row and no trace.
    logAdminAction({
      adminId,
      action: 'user_edited_full',
      targetType: 'user',
      targetId: userId,
      description: `Edited ${result.changesCount} field(s).`,
      after: { fields: (result.changes || []).map(c => c.field) },
      req,
    }).catch((err) => {
      logger.error('editUserFull legacy audit log failed', { err: err.message, userId });
    });

    if (filedRequest) {
      return res.status(202).json({
        success: true,
        message: 'Role change request filed. A second super-admin must approve it before the role changes.',
        request: filedRequest,
        changes_count: result.changesCount,
        notification_sent: result.notificationSent,
      });
    }

    return res.json({
      success: true,
      message: result.changesCount === 0 ? 'No changes detected' : 'User updated successfully',
      changes_count: result.changesCount,
      notification_sent: result.notificationSent,
    });
  } catch (err) {
    if (err.httpStatus) {
      return res.status(err.httpStatus).json({ error: err.message });
    }
    logger.error('editUserFull error', { err: err.message });
    return res.status(500).json({
      error: 'Failed to update user.',
    });
  }
};

// ── GET /admin/super/users/in-region ────────────────────────────────────────
//
// Returns users that fall inside any of the requesting admin's assigned
// regions. Super-admins receive all users (paginated). Regional admins with
// no region assignments receive an empty list.

exports.getUsersInRegion = async (req, res) => {
  try {
    const limitN  = Math.min(Math.max(1, parseInt(req.query.limit, 10)  || 50), 200);
    const offsetN = Math.min(1_000_000, Math.max(0, parseInt(req.query.offset, 10) || 0));
    const search  = (req.query.search || '').toString().trim().slice(0, 120);

    const conditions = [];
    const values = [];
    let p = 1;

    if (search) {
      if (contactRead.encrypted) {
        const nameParam = `$${p++}`; values.push(likeContains(search));
        const exact = contactRead.exactSearch(search, { alias:'u', param:p, fields:['email'] });
        conditions.push(`(${[`u.first_name ILIKE ${nameParam} ESCAPE '\\'`, `u.last_name ILIKE ${nameParam} ESCAPE '\\'`, `u.id::text ILIKE ${nameParam} ESCAPE '\\'`, ...exact.clauses].join(' OR ')})`);
        values.push(...exact.params); p += exact.params.length;
      } else {
        conditions.push(`(u.email ILIKE $${p} OR u.first_name ILIKE $${p} OR u.last_name ILIKE $${p})`);
        values.push(`%${search}%`); p++;
      }
    }

    // Super-admin: no region restriction
    if (req.isSuper) {
      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const { rows } = await db.query(
        `SELECT u.id, ${contactRead.encrypted ? contactRead.projectJoined(REGIONAL_CONTACT) : 'u.email'}, u.first_name, u.last_name, u.role,
                u.city, u.state, u.zip_code, u.country, u.is_active,
                u.created_at
           FROM users u
           ${whereSql}
           ORDER BY u.created_at DESC${contactRead.encrypted ? ', u.id ASC' : ''}
           LIMIT $${p} OFFSET $${p + 1}`,
        [...values, limitN, offsetN]
      );
      return res.json({ users: rows.map(row => contactRead.hydrateJoined(row, REGIONAL_CONTACT)), scoped: false });
    }

    // Regional admin: filter by assigned regions
    const regions = req.assigned_regions || [];
    if (!regions.length) {
      return res.json({ users: [], scoped: true, regions: [] });
    }

    // Build SQL fragments per region - keeps the query in one DB roundtrip.
    const orFragments = [];
    for (const r of regions) {
      const def = typeof r.boundary_definition === 'string'
        ? JSON.parse(r.boundary_definition)
        : r.boundary_definition;
      if (def.type === 'zip_range' && Array.isArray(def.ranges)) {
        for (const rng of def.ranges) {
          if (Number.isFinite(rng.start) && Number.isFinite(rng.end)) {
            orFragments.push(
              `(LEFT(u.zip_code, 5) ~ '^[0-9]+$' AND CAST(LEFT(u.zip_code, 5) AS INTEGER) BETWEEN $${p} AND $${p + 1})`
            );
            values.push(rng.start, rng.end);
            p += 2;
          }
        }
      } else if (def.type === 'city_state' && Array.isArray(def.entries)) {
        for (const e of def.entries) {
          orFragments.push(`(LOWER(u.city) = LOWER($${p}) AND UPPER(u.state) = UPPER($${p + 1}))`);
          values.push(e.city || '', e.state || '');
          p += 2;
        }
      } else if (def.type === 'country_region' && Array.isArray(def.entries)) {
        // Country + region (state/province) match. State casing is normalized
        // to uppercase here - matches the regionAuth fixed-list rule.
        for (const e of def.entries) {
          if (!e || !e.country || !e.region) continue;
          orFragments.push(
            `(UPPER(u.country) = UPPER($${p}) AND UPPER(u.state) = UPPER($${p + 1}))`
          );
          values.push(e.country, e.region);
          p += 2;
        }
      } else if (def.type === 'country_only' && Array.isArray(def.countries)) {
        for (const c of def.countries) {
          if (!c) continue;
          orFragments.push(`(UPPER(u.country) = UPPER($${p}))`);
          values.push(c);
          p += 1;
        }
      }
      // geo_radius is filtered in JS post-query (rare path; keeps SQL simple)
    }

    if (orFragments.length === 0 && regions.every(r => {
      const def = typeof r.boundary_definition === 'string' ? JSON.parse(r.boundary_definition) : r.boundary_definition;
      return def.type === 'geo_radius';
    })) {
      // Pure geo_radius - fetch a wider set then filter in JS
      const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const { rows } = await db.query(
        `SELECT u.id, ${contactRead.encrypted ? contactRead.projectJoined(REGIONAL_CONTACT) : 'u.email'}, u.first_name, u.last_name, u.role,
                u.city, u.state, u.zip_code, u.country, u.latitude, u.longitude,
                u.is_active, u.created_at
           FROM users u
           ${whereSql}
           ORDER BY u.created_at DESC${contactRead.encrypted ? ', u.id ASC' : ''}
           LIMIT 1000`,
        values
      );
      const filtered = rows.filter(u => userMatchesAnyRegion(u, regions));
      return res.json({
        users: filtered.slice(offsetN, offsetN + limitN).map(row => contactRead.hydrateJoined(row, REGIONAL_CONTACT)),
        scoped: true,
        regions: regions.map(r => ({ id: r.id, name: r.name })),
      });
    }

    if (orFragments.length) {
      conditions.push(`(${orFragments.join(' OR ')})`);
    }
    const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const { rows } = await db.query(
      `SELECT u.id, ${contactRead.encrypted ? contactRead.projectJoined(REGIONAL_CONTACT) : 'u.email'}, u.first_name, u.last_name, u.role,
              u.city, u.state, u.zip_code, u.country, u.is_active,
              u.created_at
         FROM users u
         ${whereSql}
         ORDER BY u.created_at DESC${contactRead.encrypted ? ', u.id ASC' : ''}
         LIMIT $${p} OFFSET $${p + 1}`,
      [...values, limitN, offsetN]
    );

    return res.json({
      users: rows.map(row => contactRead.hydrateJoined(row, REGIONAL_CONTACT)),
      scoped: true,
      regions: regions.map(r => ({ id: r.id, name: r.name })),
    });
  } catch (err) {
    logger.error('getUsersInRegion error', { err: err.message });
    return res.status(500).json({ error: 'Failed to list users in region.' });
  }
};

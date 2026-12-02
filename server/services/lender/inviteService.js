'use strict';

const bcrypt = require('bcrypt');
const crypto = require('crypto');
const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const { sendEmail, sendOTPEmail } = require('../../utils/email');
const AppError = require('../../utils/appError');
const { assertDistinctAdmins } = require('./dualApproval');
const { recordLenderAudit } = require('./audit');
const { isDiditIdentitySatisfied } = require('../../utils/diditGate');

const SECRET = process.env.OTP_HMAC_SECRET || process.env.JWT_SECRET || 'development-only-lender-invitation-secret';
const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const CODE_TTL_MS = 15 * 60 * 1000;
const PROOF_TTL_MS = 30 * 60 * 1000;
const GENERIC_FAILURE = 'The invitation could not be verified.';

function genericError(status = 400) {
  const err = new Error(GENERIC_FAILURE);
  err.statusCode = status;
  err.code = 'lender_invitation_invalid';
  return err;
}

function checkAttempts(row, field) {
  if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
    const err = genericError(429);
    err.code = 'lender_invitation_rate_limited';
    throw err;
  }
  if (Number(row[field] || 0) >= MAX_ATTEMPTS) {
    const err = genericError(429);
    err.code = 'lender_invitation_rate_limited';
    throw err;
  }
  return null;
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function hash(value, purpose) {
  return crypto.createHmac('sha256', SECRET).update(`${purpose}:${String(value)}`).digest('hex');
}

function code() { return crypto.randomInt(10000000, 100000000).toString(); }

function safeBaseUrl() {
  return String(process.env.PUBLIC_APP_URL || process.env.APP_URL || 'https://oxsteed.com').replace(/\/$/, '');
}

async function proposeInvitation({ email, createdBy, expiresAt }) {
  const normalized = normalizeEmail(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized)) {
    throw new AppError('A valid email address is required.', 400, 'validation_failed');
  }
  const inviteCode = code();
  const expiry = expiresAt ? new Date(expiresAt) : new Date(Date.now() + INVITE_TTL_MS);
  const { rows } = await pool.query(
    `INSERT INTO lender_invitations (
       email, invite_code_hash, expires_at, created_by, status
     ) VALUES ($1, $2, $3, $4, 'pending_send_approval')
     RETURNING id, email, expires_at, status, created_at`,
    [normalized, hash(inviteCode, 'lender-invite'), expiry, createdBy],
  );
  await recordLenderAudit(null, {
    eventType: 'lender_invite_proposed',
    entityType: 'lender_invitation',
    entityId: rows[0].id,
    actorUserId: createdBy,
    payload: { email: normalized, expiresAt: expiry.toISOString() },
  });
  return { invitation: rows[0], inviteCode };
}

async function approveInvitationSend({ invitationId, approverId }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM lender_invitations WHERE id = $1 FOR UPDATE`,
      [invitationId],
    );
    const row = rows[0];
    if (!row || row.status !== 'pending_send_approval' || row.revoked_at) {
      throw new AppError('Invitation is not awaiting send approval.', 409, 'lender_invite_not_approvable');
    }
    assertDistinctAdmins(row.created_by, approverId);
    const inviteCode = code();
    await client.query(
      `UPDATE lender_invitations
          SET status = 'approved_to_send',
              send_approved_by = $2,
              send_approved_at = NOW(),
              invite_code_hash = $3
        WHERE id = $1`,
      [invitationId, approverId, hash(inviteCode, 'lender-invite')],
    );
    await recordLenderAudit(client, {
      eventType: 'lender_invite_send_approved',
      entityType: 'lender_invitation',
      entityId: invitationId,
      actorUserId: approverId,
      payload: {},
    });
    return { invitationId, inviteCode, email: row.email, expiresAt: row.expires_at };
  }, 'lender_invite_send_approve');
}

async function deliverApprovedInvitation({ invitationId, inviteCode, email, expiresAt, actorId }) {
  const link = `${safeBaseUrl()}/lender/invite?id=${encodeURIComponent(invitationId)}`;
  const { renderLenderInviteEmail } = require('../../utils/lenderEmailTemplates');
  const { getInviteEmailCopy } = require('../../utils/lenderEmailI18n');
  const { rows: langRows } = await pool.query(
    `SELECT COALESCE(preferred_language, language, 'en') AS lang FROM users WHERE LOWER(email) = $1 LIMIT 1`,
    [normalizeEmail(email)],
  );
  const language = langRows[0]?.lang || 'en';
  const rendered = renderLenderInviteEmail({ inviteCode, inviteUrl: link, expiresAt, language });
  const inviteCopy = getInviteEmailCopy(language);
  const delivery = await sendEmail({
    to: email,
    subject: inviteCopy.title,
    text: rendered.text,
    html: rendered.html,
    idempotencyKey: `lender-invite:${invitationId}`,
  });
  if (!delivery || delivery.success === false) {
    throw new AppError('Unable to deliver invitation.', 503, 'lender_invite_delivery_failed');
  }
  await pool.query(
    `UPDATE lender_invitations SET status = 'sent', sent_at = NOW() WHERE id = $1 AND status = 'approved_to_send'`,
    [invitationId],
  );
  await recordLenderAudit(null, {
    eventType: 'lender_invite_sent',
    entityType: 'lender_invitation',
    entityId: invitationId,
    actorUserId: actorId,
    payload: { email },
  });
}

async function verifyInvitation({ id, email, inviteCode } = {}) {
  const normalized = normalizeEmail(email);
  if (!normalized || !inviteCode) throw genericError();
  return withTransaction(pool, async (client) => {
    const query = id
      ? ['SELECT * FROM lender_invitations WHERE id = $1 FOR UPDATE', [id]]
      : ['SELECT * FROM lender_invitations WHERE email = $1 AND status IN (\'sent\', \'approved_to_send\') AND revoked_at IS NULL AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE', [normalized]];
    const { rows } = await client.query(query[0], query[1]);
    const row = rows[0];
    if (!row || row.email !== normalized || row.revoked_at || row.status === 'consumed' || new Date(row.expires_at) <= new Date()) {
      if (row && row.email === normalized) {
        const attempts = Number(row.invite_attempts || 0) + 1;
        await client.query(
          `UPDATE lender_invitations SET invite_attempts = $2,
              locked_until = CASE WHEN $2 >= $3 THEN NOW() + interval '1 hour' ELSE locked_until END
            WHERE id = $1`,
          [row.id, attempts, MAX_ATTEMPTS],
        );
      }
      throw genericError();
    }
    checkAttempts(row, 'invite_attempts');
    const presented = hash(inviteCode, 'lender-invite');
    const ok = crypto.timingSafeEqual(Buffer.from(presented), Buffer.from(row.invite_code_hash));
    if (!ok) {
      const attempts = Number(row.invite_attempts || 0) + 1;
      await client.query(
        `UPDATE lender_invitations SET invite_attempts = $2,
            locked_until = CASE WHEN $2 >= $3 THEN NOW() + interval '1 hour' ELSE locked_until END
          WHERE id = $1`,
        [row.id, attempts, MAX_ATTEMPTS],
      );
      throw attempts >= MAX_ATTEMPTS ? Object.assign(genericError(429), { code: 'lender_invitation_rate_limited' }) : genericError();
    }
    const proof = crypto.randomBytes(32).toString('hex');
    const verificationCode = code();
    await client.query(
      `UPDATE lender_invitations SET proof_hash = $2, proof_expires_at = NOW() + interval '30 minutes',
          verification_code_hash = $3, verification_expires_at = NOW() + interval '15 minutes',
          verification_sent_at = NOW(), verification_attempts = 0, locked_until = NULL,
          status = CASE WHEN status = 'approved_to_send' THEN 'sent' ELSE status END
        WHERE id = $1`,
      [row.id, hash(proof, 'lender-proof'), hash(verificationCode, 'lender-verification')],
    );
    const delivery = await sendOTPEmail(normalized, verificationCode, 'en');
    if (!delivery || delivery.success === false) {
      throw Object.assign(new Error('Unable to send verification code.'), { statusCode: 503, code: 'verification_delivery_failed' });
    }
    return {
      invitationId: row.id,
      email: normalized,
      proof,
      verificationExpiresAt: new Date(Date.now() + CODE_TTL_MS).toISOString(),
    };
  }, 'verify_lender_invitation');
}

async function acceptInvitation({ email, proof, verificationCode, userId = null, account = {}, agreementVersion = 'lender-agreement-1' }) {
  const normalized = normalizeEmail(email);
  if (!normalized || !proof || !verificationCode) throw genericError();
  const { isSignupPasswordValid } = require('../../utils/signupValidation');
  const { trialDefaults } = require('../../utils/trial');
  const { TERMS_CONFIG } = require('../../constants/termsConfig');
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM lender_invitations WHERE email = $1 AND proof_hash = $2 FOR UPDATE`,
      [normalized, hash(proof, 'lender-proof')],
    );
    const row = rows[0];
    checkAttempts(row, 'verification_attempts');
    const valid = row && !row.revoked_at && row.status !== 'consumed' && new Date(row.expires_at) > new Date()
      && row.proof_expires_at && new Date(row.proof_expires_at) > new Date()
      && row.verification_expires_at && new Date(row.verification_expires_at) > new Date();
    if (!valid) throw genericError();
    const ok = crypto.timingSafeEqual(Buffer.from(hash(verificationCode, 'lender-verification')), Buffer.from(row.verification_code_hash));
    if (!ok) {
      const attempts = Number(row.verification_attempts || 0) + 1;
      await client.query(
        `UPDATE lender_invitations SET verification_attempts = $2,
            locked_until = CASE WHEN $2 >= $3 THEN NOW() + interval '1 hour' ELSE locked_until END
          WHERE id = $1`,
        [row.id, attempts, MAX_ATTEMPTS],
      );
      throw attempts >= MAX_ATTEMPTS ? Object.assign(genericError(429), { code: 'lender_invitation_rate_limited' }) : genericError();
    }
    let user = (await client.query('SELECT * FROM users WHERE email = $1 AND deleted_at IS NULL FOR UPDATE', [normalized])).rows[0];
    let created = false;
    if (user && userId && String(user.id) !== String(userId)) {
      const err = new Error('Sign in with the invited email to finish this invitation.');
      err.statusCode = 409;
      err.code = 'sign_in_required';
      throw err;
    }
    if (user && account.lenderAgreementAccepted !== true) {
      const err = new Error('Lender agreement confirmation is required.');
      err.statusCode = 400;
      err.code = 'validation_failed';
      throw err;
    }
    if (!user) {
      const password = String(account.password || '');
      if (!isSignupPasswordValid(password)) {
        const err = new Error('A valid password is required to create your customer account.');
        err.statusCode = 400;
        err.code = 'validation_failed';
        throw err;
      }
      if (account.ageConfirmed !== true || account.termsAccepted !== true || account.lenderAgreementAccepted !== true) {
        const err = new Error('Age, terms, and lender agreement confirmation are required.');
        err.statusCode = 400;
        err.code = 'validation_failed';
        throw err;
      }
      const { trial_started_at, trial_ends_at } = await trialDefaults();
      const passwordHash = await bcrypt.hash(password, 12);
      const firstName = String(account.firstName || '').trim();
      const lastName = String(account.lastName || '').trim();
      if (!firstName || !lastName) {
        const err = new Error('First and last name are required.');
        err.statusCode = 400;
        err.code = 'validation_failed';
        throw err;
      }
      const inserted = await client.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role, email_verified,
           age_confirmed, terms_accepted_at, terms_version, onboarding_status, onboarding_completed,
           profile_completed, tier_selected, terms_accepted, contact_completed, membership_tier,
           trial_started_at, trial_ends_at, default_mode, country, preferred_currency, didit_enforcement_required)
         VALUES ($1,$2,$3,$4,'customer',TRUE,TRUE,NOW(),$5,'onboarding_complete',TRUE,TRUE,TRUE,TRUE,TRUE,'tier1',$6,$7,'customer',$8,$9,TRUE)
         RETURNING *`,
        [normalized, passwordHash, firstName, lastName, TERMS_CONFIG?.terms_of_service?.version || '2026-03-20', trial_started_at, trial_ends_at, account.country || 'US', account.preferredCurrency || 'USD'],
      );
      user = inserted.rows[0];
      created = true;
    }
    if (!isDiditIdentitySatisfied(user)) {
      const err = new Error('Complete identity verification before accepting a Lender invitation.');
      err.statusCode = 403;
      err.code = 'lender_identity_required';
      throw err;
    }
    await client.query(
      `UPDATE lender_invitations SET status = 'consumed', consumed_at = NOW(), accepted_by_user_id = $2 WHERE id = $1`,
      [row.id, user.id],
    );
    const registry = require('../access/policyRegistry');
    const cap = registry.getCapability('lender.participate');
    await client.query(
      `INSERT INTO lender_profiles (user_id, status, agreement_version, agreement_signed_at, invitation_id)
       VALUES ($1, 'pending_activation', $2, NOW(), $3)
       ON CONFLICT (user_id) DO UPDATE SET agreement_version = EXCLUDED.agreement_version,
         agreement_signed_at = EXCLUDED.agreement_signed_at, updated_at = NOW()`,
      [user.id, agreementVersion, row.id],
    );
    await client.query(
      `INSERT INTO access_grants (user_id, capability, subject_type, subject_key, status, provenance, policy_version, granted_by)
       VALUES ($1, 'lender.participate', 'self', 'self', 'active', 'invite', $2, $3)
       ON CONFLICT (user_id, capability, subject_key) DO UPDATE SET status = 'active', provenance = 'invite',
         policy_version = EXCLUDED.policy_version, granted_by = EXCLUDED.granted_by, granted_at = NOW(),
         status_changed_at = NOW(), version = access_grants.version + 1, updated_at = NOW()`,
      [user.id, cap.version, row.send_approved_by || row.created_by],
    );
    return { userId: user.id, invitationId: row.id, created };
  }, 'accept_lender_invitation');
}

async function acceptInvitationCore({ email, proof, verificationCode, userId, agreementVersion }) {
  const normalized = normalizeEmail(email);
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM lender_invitations WHERE email = $1 AND proof_hash = $2 FOR UPDATE`,
      [normalized, hash(proof, 'lender-proof')],
    );
    const row = rows[0];
    if (!row || row.revoked_at || row.status !== 'sent' || new Date(row.expires_at) <= new Date()) {
      throw new AppError('The invitation could not be verified.', 400, 'lender_invitation_invalid');
    }
    const ok = crypto.timingSafeEqual(
      Buffer.from(hash(verificationCode, 'lender-verification')),
      Buffer.from(row.verification_code_hash || ''),
    );
    if (!ok) throw new AppError('The invitation could not be verified.', 400, 'lender_invitation_invalid');

    const { rows: userRows } = await client.query('SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL', [userId]);
    const user = userRows[0];
    if (!user || normalizeEmail(user.email) !== normalized) {
      throw new AppError('Sign in with the invited email to finish this invitation.', 409, 'sign_in_required');
    }
    if (!isDiditIdentitySatisfied(user)) {
      throw new AppError('Complete identity verification before accepting a Lender invitation.', 403, 'lender_identity_required');
    }

    await client.query(
      `UPDATE lender_invitations SET status = 'consumed', consumed_at = NOW(), accepted_by_user_id = $2 WHERE id = $1`,
      [row.id, userId],
    );
    await client.query(
      `INSERT INTO lender_profiles (user_id, status, agreement_version, agreement_signed_at, invitation_id)
       VALUES ($1, 'pending_activation', $2, NOW(), $3)
       ON CONFLICT (user_id) DO UPDATE SET
         agreement_version = EXCLUDED.agreement_version,
         agreement_signed_at = EXCLUDED.agreement_signed_at,
         invitation_id = COALESCE(lender_profiles.invitation_id, EXCLUDED.invitation_id),
         updated_at = NOW()`,
      [userId, agreementVersion, row.id],
    );
    const registry = require('../access/policyRegistry');
    const cap = registry.getCapability('lender.participate');
    await client.query(
      `INSERT INTO access_grants
         (user_id, capability, subject_type, subject_id, subject_key, status, provenance,
          policy_version, granted_by)
       VALUES ($1, 'lender.participate', 'self', NULL, 'self', 'active', 'invite',
               $2, $3)
       ON CONFLICT (user_id, capability, subject_key) DO UPDATE
         SET status = 'active', provenance = 'invite', policy_version = EXCLUDED.policy_version,
             granted_by = EXCLUDED.granted_by, granted_at = NOW(), status_changed_at = NOW(),
             version = access_grants.version + 1, updated_at = NOW()`,
      [userId, cap.version, row.send_approved_by || row.created_by],
    );
    return { userId, invitationId: row.id };
  }, 'lender_invite_accept');
}

async function linkBankAccount({ userId, label, lastFour }) {
  if (!lastFour || !/^\d{4}$/.test(String(lastFour))) {
    throw new AppError('Bank account last four digits are required.', 400, 'validation_failed');
  }
  const { rows } = await pool.query(
    `UPDATE lender_profiles
        SET bank_account_label = $2,
            bank_account_last_four = $3,
            bank_account_linked_at = NOW(),
            status = CASE WHEN agreement_signed_at IS NOT NULL THEN 'active' ELSE status END,
            updated_at = NOW()
      WHERE user_id = $1
      RETURNING *`,
    [userId, String(label || 'Bank account').slice(0, 200), String(lastFour)],
  );
  if (!rows[0]) throw new AppError('Lender profile not found.', 404, 'lender_profile_missing');
  return rows[0];
}

module.exports = {
  proposeInvitation,
  approveInvitationSend,
  deliverApprovedInvitation,
  verifyInvitation,
  acceptInvitation,
  acceptInvitationCore,
  linkBankAccount,
  normalizeEmail,
  hash,
  code,
  GENERIC_FAILURE,
};
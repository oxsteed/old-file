'use strict';

const { userContactRead: contactRead } = require('../../security/userContactRead');
const { contactWrite } = require('../../security/userContactWriteMode');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const { sendEmail, sendOTPEmail } = require('../../utils/email');
const AppError = require('../../utils/appError');
const { assertDistinctAdmins } = require('./dualApproval');
const { recordLenderAudit } = require('./audit');
const { withdrawOpenDraftsForGrant } = require('../access/grantReconciliation');
const { generateUserId, userContactColumns } = require('../../security/contactFields');

const SECRET = process.env.OTP_HMAC_SECRET || process.env.JWT_SECRET
  || (process.env.NODE_ENV === 'production' ? null : 'development-only-lender-invitation-secret');

function invitationSecret() {
  if (!SECRET) {
    throw new AppError('Lender invitation signing is not configured.', 503, 'lender_invite_misconfigured');
  }
  return SECRET;
}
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
    throw genericError();
  }
  if (Number(row[field] || 0) >= MAX_ATTEMPTS) {
    throw genericError();
  }
  return null;
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function hash(value, purpose) {
  return crypto.createHmac('sha256', invitationSecret()).update(`${purpose}:${String(value)}`).digest('hex');
}

function code() { return crypto.randomInt(10000000, 100000000).toString(); }

async function recordFailedInviteAttempt(invitationId, attemptColumn) {
  await pool.query(
    `UPDATE lender_invitations
        SET ${attemptColumn} = COALESCE(${attemptColumn}, 0) + 1,
            locked_until = CASE
              WHEN COALESCE(${attemptColumn}, 0) + 1 >= $2 THEN NOW() + interval '1 hour'
              ELSE locked_until
            END
      WHERE id = $1`,
    [invitationId, MAX_ATTEMPTS],
  );
}

function safeBaseUrl() {
  return String(process.env.PUBLIC_APP_URL || process.env.APP_URL || 'https://oxsteed.com').replace(/\/$/, '');
}

async function proposeInvitation({ email, createdBy, expiresAt }) {
  const normalized = normalizeEmail(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized)) {
    throw new AppError('A valid email address is required.', 400, 'validation_failed');
  }
  const expiry = expiresAt ? new Date(expiresAt) : new Date(Date.now() + INVITE_TTL_MS);
  if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
    throw new AppError('A future invitation expiry is required.', 400, 'validation_failed');
  }
  const placeholderHash = hash(crypto.randomBytes(32).toString('hex'), 'lender-invite-pending');
  const { rows } = await pool.query(
    `INSERT INTO lender_invitations (
       email, invite_code_hash, expires_at, created_by, status
     ) VALUES ($1, $2, $3, $4, 'pending_send_approval')
     RETURNING id, email, expires_at, status, created_at`,
    [normalized, placeholderHash, expiry, createdBy],
  );
  await recordLenderAudit(null, {
    eventType: 'lender_invite_proposed',
    entityType: 'lender_invitation',
    entityId: rows[0].id,
    actorUserId: createdBy,
    payload: { email: normalized, expiresAt: expiry.toISOString() },
  });
  return { invitation: rows[0] };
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
  const lookup = contactRead.emailLookup(normalizeEmail(email), { legacyLower: true });
  const { rows: langRows } = await pool.query(
    `SELECT COALESCE(preferred_language, language, 'en') AS lang FROM users WHERE ${lookup.where} LIMIT 1`,
    lookup.params,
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
      : ['SELECT * FROM lender_invitations WHERE email = $1 AND status = \'sent\' AND revoked_at IS NULL AND consumed_at IS NULL AND send_approved_by IS NOT NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE', [normalized]];
    const { rows } = await client.query(query[0], query[1]);
    const row = rows[0];
    if (!row || row.email !== normalized || row.revoked_at || row.status !== 'sent' || !row.send_approved_by
      || new Date(row.expires_at) <= new Date()) {
      if (row && row.email === normalized) {
        await recordFailedInviteAttempt(row.id, 'invite_attempts');
      }
      throw genericError();
    }
    checkAttempts(row, 'invite_attempts');
    const presented = hash(inviteCode, 'lender-invite');
    const ok = crypto.timingSafeEqual(Buffer.from(presented), Buffer.from(row.invite_code_hash));
    if (!ok) {
      await recordFailedInviteAttempt(row.id, 'invite_attempts');
      throw genericError();
    }
    const proof = crypto.randomBytes(32).toString('hex');
    const verificationCode = code();
    await client.query(
      `UPDATE lender_invitations SET proof_hash = $2, proof_expires_at = NOW() + interval '30 minutes',
          verification_code_hash = $3, verification_expires_at = NOW() + interval '15 minutes',
          verification_sent_at = NOW(), verification_attempts = 0, locked_until = NULL
        WHERE id = $1 AND status = 'sent'`,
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
    const valid = row && !row.revoked_at && row.status === 'sent' && row.send_approved_by != null
      && new Date(row.expires_at) > new Date()
      && row.proof_expires_at && new Date(row.proof_expires_at) > new Date()
      && row.verification_expires_at && new Date(row.verification_expires_at) > new Date();
    if (!valid) throw genericError();
    const ok = crypto.timingSafeEqual(Buffer.from(hash(verificationCode, 'lender-verification')), Buffer.from(row.verification_code_hash));
    if (!ok) {
      await recordFailedInviteAttempt(row.id, 'verification_attempts');
      throw genericError();
    }
    const lookup = contactRead.emailLookup(normalized);
    let user = contactRead.hydrate((await client.query(`SELECT ${contactRead.encrypted ? 'id, ' + contactRead.project(['email']) : '*'} FROM users WHERE ${lookup.where} AND deleted_at IS NULL FOR UPDATE`, lookup.params)).rows[0], ['email'], { matchedEmail: normalized });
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
      const contact = userContactColumns(generateUserId(), { email: normalized });
      const inserted = await client.query(
        contactWrite.choose(`INSERT INTO users (email, password_hash, first_name, last_name, role, email_verified,
           age_confirmed, terms_accepted_at, terms_version, onboarding_status, onboarding_completed,
           profile_completed, tier_selected, terms_accepted, contact_completed, membership_tier,
           trial_started_at, trial_ends_at, default_mode, country, preferred_currency, didit_enforcement_required,
           id, email_encrypted, email_blind_index)
         VALUES ($1,$2,$3,$4,'customer',TRUE,TRUE,NOW(),$5,'onboarding_complete',TRUE,TRUE,TRUE,TRUE,TRUE,'tier1',$6,$7,'customer',$8,$9,TRUE,$10,$11,$12)
         RETURNING ${contactRead.encrypted ? 'id, ' + contactRead.project(['email']) : '*'}`, `INSERT INTO users (is_internal_contact_domain, password_hash, first_name, last_name, role, email_verified,
           age_confirmed, terms_accepted_at, terms_version, onboarding_status, onboarding_completed,
           profile_completed, tier_selected, terms_accepted, contact_completed, membership_tier,
           trial_started_at, trial_ends_at, default_mode, country, preferred_currency, didit_enforcement_required,
           id, email_encrypted, email_blind_index, contact_phone_us_shape)
         VALUES ($1,$2,$3,$4,'customer',TRUE,TRUE,NOW(),$5,'onboarding_complete',TRUE,TRUE,TRUE,TRUE,TRUE,'tier1',$6,$7,'customer',$8,$9,TRUE,$10,$11,$12, FALSE)
         RETURNING ${contactRead.encrypted ? 'id, ' + contactRead.project(['email']) : '*'}`),
        [contactWrite.value(contact, 'email'), passwordHash, firstName, lastName, TERMS_CONFIG?.terms_of_service?.version || '2026-03-20', trial_started_at, trial_ends_at, account.country || 'US', account.preferredCurrency || 'USD',
          contact.id, contact.email_encrypted, contact.email_blind_index],
      );
      user = contactRead.hydrate(inserted.rows[0], ['email'], { matchedEmail: normalized });
      created = true;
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
         -- G17-B19: a fresh invite acceptance clears any past expires_at,
         -- or the resolver keeps denying the invited lender.
         expires_at = NULL,
         policy_version = EXCLUDED.policy_version, granted_by = EXCLUDED.granted_by, granted_at = NOW(),
         status_changed_at = NOW(), version = access_grants.version + 1, updated_at = NOW()`,
      [user.id, cap.version, row.send_approved_by || row.created_by],
    );
    // D-1934: the invite grant supersedes any open draft for the same
    // capability.
    await withdrawOpenDraftsForGrant(client, { userId: user.id, capability: 'lender.participate', subjectKey: 'self' });
    await recordLenderAudit(client, {
      eventType: 'lender_invite_accepted',
      entityType: 'lender_invitation',
      entityId: row.id,
      actorUserId: user.id,
      payload: { created },
    });
    return { userId: user.id, invitationId: row.id, created };
  }, 'accept_lender_invitation');
}

async function revokeInvitation({ invitationId, actorId }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `UPDATE lender_invitations
          SET status = 'revoked', revoked_at = NOW(), revoked_by = $2
        WHERE id = $1
          AND consumed_at IS NULL
          AND status IN ('pending_send_approval', 'approved_to_send', 'sent')
        RETURNING *`,
      [invitationId, actorId],
    );
    if (!rows[0]) {
      throw new AppError('Invitation cannot be revoked.', 409, 'lender_invite_not_revocable');
    }
    await recordLenderAudit(client, {
      eventType: 'lender_invite_revoked',
      entityType: 'lender_invitation',
      entityId: invitationId,
      actorUserId: actorId,
      payload: {},
    });
    return rows[0];
  }, 'lender_invite_revoke');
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
  revokeInvitation,
  linkBankAccount,
  normalizeEmail,
  hash,
  code,
  GENERIC_FAILURE,
};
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
  const delivery = await sendEmail({
    to: email,
    subject: 'Your private OxSteed Lender invitation',
    text: `You have been invited to OxSteed's invite-only Lender workspace. Open ${link} and enter this one-time code: ${inviteCode}. This invitation expires ${new Date(expiresAt).toISOString()}.`,
    html: `<p>You have been invited to OxSteed's invite-only Lender workspace.</p><p><a href="${link}">Open your invitation</a></p><p>One-time code: <strong>${inviteCode}</strong></p><p>This invitation expires ${new Date(expiresAt).toISOString()}.</p>`,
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
  acceptInvitationCore,
  linkBankAccount,
  normalizeEmail,
  hash,
  code,
};
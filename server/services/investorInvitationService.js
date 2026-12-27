'use strict';

const { userContactRead: contactRead, authUserProjection } = require('../security/userContactRead');
const { contactWrite } = require('../security/userContactWriteMode');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { sendEmail, sendOTPEmail } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { trialDefaults } = require('../utils/trial');
const { isSignupPasswordValid } = require('../utils/signupValidation');
const { TERMS_CONFIG } = require('../constants/termsConfig');
const { mintInvestorInviteGrants } = require('./access/inviteAutoGrant');
const { generateUserId, userContactColumns } = require('../security/contactFields');
const accessService = require('./access/accessService');
const { logAdminAction } = require('./auditService');

const SECRET = process.env.OTP_HMAC_SECRET || process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? null : 'development-only-investor-invitation-secret');
const GENERIC_FAILURE = 'The invitation could not be verified.';
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CODE_TTL_MS = 15 * 60 * 1000;
const PROOF_TTL_MS = 30 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function hash(value, purpose) {
  if (!SECRET) { const e = new Error('Investor invitations are not configured'); e.statusCode = 503; e.code = 'investor_invite_misconfigured'; throw e; }
  return crypto.createHmac('sha256', SECRET).update(`${purpose}:${String(value)}`).digest('hex');
}

function code() { return crypto.randomInt(10000000, 100000000).toString(); }

// INV-06 (2026-12-15 sector audit): the invitation email used to be a
// bare English HTML paragraph with an ISO timestamp, and the follow-up
// OTP email was always sent in English. Both now use the shared
// branded layout in the recipient's language (the five shipped
// locales; anything else falls back to English), and the expiry is a
// human date and time. Language comes from the admin's invite form or
// the invitee's own page language when given, then the existing
// account's preferred_language.
const INVITE_LANGUAGES = new Set(['en', 'es', 'fr', 'ht', 'ar']);

function normalizeInviteLanguage(language) {
  const normalized = String(language || '').split(',')[0].trim().split(/[-_]/)[0].toLowerCase();
  return INVITE_LANGUAGES.has(normalized) ? normalized : null;
}

const INVITE_EMAIL_COPY = {
  en: {
    subject: 'Your private OxSteed investor invitation',
    eyebrow: 'PRIVATE INVITATION',
    title: 'You are invited to OxSteed Investor',
    intro: 'You have been invited to the private OxSteed Investor workspace.',
    body: 'Open your invitation and enter the one-time code below. We will then email a separate verification code to this address before any access is granted.',
    codeLabel: 'One-time invitation code',
    codeNote: 'Keep this code private. It works once.',
    cta: 'Open your invitation',
    expires: 'This invitation expires on {expiry}.',
    footer: 'You are receiving this email because an OxSteed administrator invited this address to the private Investor workspace. If you were not expecting it, you can ignore it.',
  },
  es: {
    subject: 'Tu invitación privada de inversor de OxSteed',
    eyebrow: 'INVITACIÓN PRIVADA',
    title: 'Estás invitado a OxSteed Investor',
    intro: 'Has sido invitado al espacio privado de inversores de OxSteed.',
    body: 'Abre tu invitación e introduce el código de un solo uso que aparece abajo. Después enviaremos un código de verificación separado a esta dirección antes de conceder cualquier acceso.',
    codeLabel: 'Código de invitación de un solo uso',
    codeNote: 'Mantén este código en privado. Funciona una sola vez.',
    cta: 'Abrir tu invitación',
    expires: 'Esta invitación caduca el {expiry}.',
    footer: 'Recibes este correo porque un administrador de OxSteed invitó esta dirección al espacio privado de inversores. Si no lo esperabas, puedes ignorarlo.',
  },
  fr: {
    subject: 'Votre invitation privée OxSteed Investor',
    eyebrow: 'INVITATION PRIVÉE',
    title: 'Vous êtes invité à OxSteed Investor',
    intro: 'Vous avez été invité dans l’espace privé des investisseurs OxSteed.',
    body: 'Ouvrez votre invitation et saisissez le code à usage unique ci-dessous. Nous enverrons ensuite un code de vérification distinct à cette adresse avant tout accès.',
    codeLabel: 'Code d’invitation à usage unique',
    codeNote: 'Gardez ce code privé. Il ne fonctionne qu’une fois.',
    cta: 'Ouvrir votre invitation',
    expires: 'Cette invitation expire le {expiry}.',
    footer: 'Vous recevez cet e-mail parce qu’un administrateur OxSteed a invité cette adresse dans l’espace privé des investisseurs. Si vous ne l’attendiez pas, vous pouvez l’ignorer.',
  },
  ht: {
    subject: 'Envitasyon prive OxSteed Investor ou a',
    eyebrow: 'ENVITASYON PRIVE',
    title: 'Yo envite ou nan OxSteed Investor',
    intro: 'Yo envite ou nan espas prive envestisè OxSteed la.',
    body: 'Louvri envitasyon ou a epi antre kòd yon sèl fwa ki anba a. Apre sa n ap voye yon lòt kòd verifikasyon nan adrès sa a anvan nou bay okenn aksè.',
    codeLabel: 'Kòd envitasyon yon sèl fwa',
    codeNote: 'Kenbe kòd sa a prive. Li mache yon sèl fwa.',
    cta: 'Louvri envitasyon ou a',
    expires: 'Envitasyon sa a ekspire {expiry}.',
    footer: 'Ou resevwa imèl sa a paske yon administratè OxSteed envite adrès sa a nan espas prive envestisè yo. Si ou pa t ap tann li, ou ka inyore li.',
  },
  ar: {
    subject: 'دعوتك الخاصة إلى OxSteed Investor',
    eyebrow: 'دعوة خاصة',
    title: 'أنت مدعو إلى OxSteed Investor',
    intro: 'لقد تمت دعوتك إلى مساحة عمل المستثمرين الخاصة في OxSteed.',
    body: 'افتح دعوتك وأدخل الرمز لمرة واحدة أدناه. بعد ذلك سنرسل رمز تحقق منفصلًا إلى هذا العنوان قبل منح أي وصول.',
    codeLabel: 'رمز الدعوة لمرة واحدة',
    codeNote: 'احتفظ بهذا الرمز خاصًا. يعمل مرة واحدة فقط.',
    cta: 'فتح دعوتك',
    expires: 'تنتهي صلاحية هذه الدعوة في {expiry}.',
    footer: 'تتلقى هذا البريد لأن مسؤولًا في OxSteed دعا هذا العنوان إلى مساحة عمل المستثمرين الخاصة. إذا لم تكن تتوقعه، يمكنك تجاهله.',
  },
};

function humanExpiry(expiry, language) {
  try {
    return new Intl.DateTimeFormat(language, {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
      hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
    }).format(new Date(expiry));
  } catch {
    return new Date(expiry).toISOString();
  }
}

function renderInvestorInvitationEmail({ link, inviteCode, expiry, language } = {}) {
  const lang = normalizeInviteLanguage(language) || 'en';
  const copy = INVITE_EMAIL_COPY[lang];
  const expiresLine = copy.expires.replace('{expiry}', humanExpiry(expiry, lang));
  const rendered = renderOxSteedEmail({
    language: lang,
    preheader: copy.intro,
    eyebrow: copy.eyebrow,
    title: copy.title,
    intro: copy.intro,
    bodyText: `${copy.body}\n\n${expiresLine}`,
    bodyHtml: `<p style="margin:0 0 16px;font-size:16px;line-height:1.65;">${copy.body}</p><p style="margin:0 0 16px;font-size:16px;line-height:1.65;">${expiresLine}</p>`,
    codeBlocks: [{ label: copy.codeLabel, code: String(inviteCode), note: copy.codeNote, tone: 'orange' }],
    cta: { label: copy.cta, url: link },
    footerText: copy.footer,
  });
  return { subject: copy.subject, html: rendered.html, text: rendered.text, language: lang };
}

async function preferredLanguageForEmail(client, email) {
  try {
    const lookup = contactRead.emailLookup(email);
    const { rows } = await client.query(
      `SELECT preferred_language FROM users WHERE ${lookup.where} AND deleted_at IS NULL LIMIT 1`,
      lookup.params,
    );
    return normalizeInviteLanguage(rows[0]?.preferred_language);
  } catch {
    return null;
  }
}

function safeBaseUrl() {
  return String(process.env.PUBLIC_APP_URL || process.env.APP_URL || 'https://oxsteed.com').replace(/\/$/, '');
}

function genericError(status = 400) {
  const err = new Error(GENERIC_FAILURE);
  err.statusCode = status;
  err.code = 'investor_invitation_invalid';
  return err;
}

function checkAttempts(row, field) {
  if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
    const err = genericError(429);
    err.code = 'investor_invitation_rate_limited';
    return err;
  }
  if (Number(row[field] || 0) >= MAX_ATTEMPTS) {
    const err = genericError(429);
    err.code = 'investor_invitation_rate_limited';
    return err;
  }
  return null;
}

async function createInvitation({ email, createdBy, expiresAt, language } = {}) {
  const normalized = normalizeEmail(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized)) {
    const err = new Error('A valid email address is required.'); err.statusCode = 400; err.code = 'validation_failed'; throw err;
  }
  const inviteCode = code();
  const expiry = expiresAt ? new Date(expiresAt) : new Date(Date.now() + INVITE_TTL_MS);
  if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now()) {
    const err = new Error('Invitation expiry must be in the future.'); err.statusCode = 400; err.code = 'validation_failed'; throw err;
  }
  const { rows } = await pool.query(
    `INSERT INTO investor_invitations (email, invite_code_hash, expires_at, created_by)
     VALUES ($1, $2, $3, $4) RETURNING id, email, expires_at, created_at`,
    [normalized, hash(inviteCode, 'investor-invite'), expiry, createdBy],
  );
  const invitation = rows[0];
  const link = `${safeBaseUrl()}/investor/invite?id=${encodeURIComponent(invitation.id)}`;
  // Dec 2 audit batch (B6): the one-time code stays in this email BY
  // DESIGN. The invitee is an external party with no OxSteed account, so
  // there is no in-app delivery for the code; the email is its only
  // channel, and the link alone (a public invitation id) must not be
  // enough to accept. Mitigations: single-use, 7-day expiry, 5-attempt
  // lockout, hash-stored code, revocation on delivery failure — and the
  // code alone grants nothing: accepting sends a second 15-minute OTP
  // to the same address before any access is granted.
  const inviteLanguage = normalizeInviteLanguage(language)
    || (await preferredLanguageForEmail(pool, normalized)) || 'en';
  const rendered = renderInvestorInvitationEmail({ link, inviteCode, expiry, language: inviteLanguage });
  const delivery = await sendEmail({
    to: normalized,
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
    idempotencyKey: `investor-invite:${invitation.id}`,
  });
  if (!delivery || delivery.success === false) {
    await pool.query('UPDATE investor_invitations SET revoked_at = NOW(), revoked_by = $2 WHERE id = $1', [invitation.id, createdBy]).catch(() => {});
    const err = new Error('Unable to deliver invitation.'); err.statusCode = 503; err.code = 'invitation_delivery_failed'; throw err;
  }
  return invitation;
}

async function verifyInvitation({ id, email, inviteCode, language } = {}) {
  const normalized = normalizeEmail(email);
  if (!normalized || !inviteCode) throw genericError();
  return withTransaction(pool, async (client) => {
    const query = id
      ? ['SELECT * FROM investor_invitations WHERE id = $1 FOR UPDATE', [id]]
      : ['SELECT * FROM investor_invitations WHERE email = $1 AND revoked_at IS NULL AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE', [normalized]];
    const { rows } = await client.query(query[0], query[1]);
    const row = rows[0];
    const limiter = row ? checkAttempts(row, 'invite_attempts') : null;
    if (!row || row.email !== normalized || row.revoked_at || row.consumed_at || new Date(row.expires_at) <= new Date() || limiter) {
      if (row && row.email === normalized && !row.revoked_at && !row.consumed_at) {
        const attempts = Number(row.invite_attempts || 0) + 1;
        await client.query(`UPDATE investor_invitations SET invite_attempts = $2, locked_until = CASE WHEN $2 >= $3 THEN NOW() + interval '1 hour' ELSE locked_until END WHERE id = $1`, [row.id, attempts, MAX_ATTEMPTS]);
      }
      throw limiter || genericError();
    }
    const presented = hash(inviteCode, 'investor-invite');
    const ok = crypto.timingSafeEqual(Buffer.from(presented), Buffer.from(row.invite_code_hash));
    if (!ok) {
      const attempts = Number(row.invite_attempts || 0) + 1;
      await client.query(`UPDATE investor_invitations SET invite_attempts = $2, locked_until = CASE WHEN $2 >= $3 THEN NOW() + interval '1 hour' ELSE locked_until END WHERE id = $1`, [row.id, attempts, MAX_ATTEMPTS]);
      throw attempts >= MAX_ATTEMPTS ? Object.assign(genericError(429), { code: 'investor_invitation_rate_limited' }) : genericError();
    }
    const proof = crypto.randomBytes(32).toString('hex');
    const verificationCode = code();
    await client.query(
      `UPDATE investor_invitations SET proof_hash = $2, proof_expires_at = NOW() + interval '30 minutes',
          verification_code_hash = $3, verification_expires_at = NOW() + interval '15 minutes',
          verification_sent_at = NOW(), verification_attempts = 0, locked_until = NULL WHERE id = $1`,
      [row.id, hash(proof, 'investor-proof'), hash(verificationCode, 'investor-verification')],
    );
    // INV-06: OTP language from the invitee's page when given, else
    // the existing account's preference, else English.
    const otpLanguage = normalizeInviteLanguage(language)
      || (await preferredLanguageForEmail(client, normalized)) || 'en';
    const delivery = await sendOTPEmail(normalized, verificationCode, otpLanguage);
    if (!delivery || delivery.success === false) throw Object.assign(new Error('Unable to send verification code.'), { statusCode: 503, code: 'verification_delivery_failed' });
    return { invitationId: row.id, email: normalized, proof, verificationExpiresAt: new Date(Date.now() + CODE_TTL_MS).toISOString() };
  }, 'verify_private_investor_invitation');
}

async function acceptInvitation({ email, proof, verificationCode, userId = null, account = {}, request } = {}) {
  const normalized = normalizeEmail(email);
  if (!normalized || !proof || !verificationCode) throw genericError();
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM investor_invitations WHERE email = $1 AND proof_hash = $2 FOR UPDATE`,
      [normalized, hash(proof, 'investor-proof')],
    );
    const row = rows[0];
    const limiter = row ? checkAttempts(row, 'verification_attempts') : null;
    const valid = row && !row.revoked_at && !row.consumed_at && new Date(row.expires_at) > new Date()
      && row.proof_expires_at && new Date(row.proof_expires_at) > new Date()
      && row.verification_expires_at && new Date(row.verification_expires_at) > new Date();
    if (!valid || limiter) throw limiter || genericError();
    const ok = crypto.timingSafeEqual(Buffer.from(hash(verificationCode, 'investor-verification')), Buffer.from(row.verification_code_hash));
    if (!ok) {
      const attempts = Number(row.verification_attempts || 0) + 1;
      await client.query(`UPDATE investor_invitations SET verification_attempts = $2, locked_until = CASE WHEN $2 >= $3 THEN NOW() + interval '1 hour' ELSE locked_until END WHERE id = $1`, [row.id, attempts, MAX_ATTEMPTS]);
      throw attempts >= MAX_ATTEMPTS ? Object.assign(genericError(429), { code: 'investor_invitation_rate_limited' }) : genericError();
    }

    const lookup = contactRead.emailLookup(normalized);
    const existing = contactRead.hydrate((await client.query(`SELECT ${authUserProjection()} FROM users WHERE ${lookup.where} AND deleted_at IS NULL FOR UPDATE`, lookup.params)).rows[0], ['email', 'phone'], { matchedEmail: normalized });
    if (existing && (!userId || String(existing.id) !== String(userId))) {
      const err = new Error('Sign in with the invited email to finish this invitation.'); err.statusCode = 409; err.code = 'sign_in_required'; throw err;
    }
    let user = existing;
    if (!user) {
      const password = String(account.password || '');
      if (!isSignupPasswordValid(password)) { const err = new Error('A valid password is required to create your customer account.'); err.statusCode = 400; err.code = 'validation_failed'; throw err; }
      if (account.ageConfirmed !== true || account.termsAccepted !== true) { const err = new Error('Age and terms confirmation are required.'); err.statusCode = 400; err.code = 'validation_failed'; throw err; }
      const { trial_started_at, trial_ends_at } = await trialDefaults();
      const passwordHash = await bcrypt.hash(password, 12);
      const firstName = String(account.firstName || '').trim();
      const lastName = String(account.lastName || '').trim();
      if (!firstName || !lastName) { const err = new Error('First and last name are required.'); err.statusCode = 400; err.code = 'validation_failed'; throw err; }
      const contact = userContactColumns(generateUserId(), {
        email: normalized, phone: account.phone || null,
      });
      const inserted = await client.query(
        contactWrite.choose(`INSERT INTO users (email, password_hash, first_name, last_name, phone, role, email_verified,
           age_confirmed, terms_accepted_at, terms_version, onboarding_status, onboarding_completed,
           profile_completed, tier_selected, terms_accepted, contact_completed, membership_tier,
           trial_started_at, trial_ends_at, default_mode, country, preferred_currency,
           id, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
         VALUES ($1,$2,$3,$4,$5,'customer',TRUE,TRUE,NOW(),$6,'onboarding_complete',TRUE,TRUE,TRUE,TRUE,TRUE,'tier1',$7,$8,'customer',$9,$10,$11,$12,$13,$14,$15)
         RETURNING ${authUserProjection()}`, `INSERT INTO users (is_internal_contact_domain, password_hash, first_name, last_name, contact_phone_us_shape, role, email_verified,
           age_confirmed, terms_accepted_at, terms_version, onboarding_status, onboarding_completed,
           profile_completed, tier_selected, terms_accepted, contact_completed, membership_tier,
           trial_started_at, trial_ends_at, default_mode, country, preferred_currency,
           id, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
         VALUES ($1,$2,$3,$4,$5,'customer',TRUE,TRUE,NOW(),$6,'onboarding_complete',TRUE,TRUE,TRUE,TRUE,TRUE,'tier1',$7,$8,'customer',$9,$10,$11,$12,$13,$14,$15)
         RETURNING ${authUserProjection()}`),
        [contactWrite.value(contact, 'email'), passwordHash, firstName, lastName, contactWrite.value(contact, 'phone'), TERMS_CONFIG?.terms_of_service?.version || '2026-03-20', trial_started_at, trial_ends_at, account.country || 'US', account.preferredCurrency || 'USD',
          contact.id, contact.email_encrypted, contact.email_blind_index,
          contact.phone_encrypted, contact.phone_blind_index],
      );
      user = contactRead.hydrate(inserted.rows[0], ['email', 'phone'], { matchedEmail: normalized });
    }
    // Slice 1 (D-1234): the invite IS the admission. An invited investor
    // needs no separate review queue: the admission is approved here, and
    // the investor.participate + investor.reporting grants are minted in
    // the same transaction, after the OTP step proved the email. The
    // review queue stays only for people who request access without an
    // invite. Activation (identity, authority, eligibility, agreement)
    // still holds the grants until its evidence exists (D-1235).
    const admission = await client.query(
      `INSERT INTO investor_admissions (invitation_id, user_id, email, status) VALUES ($1,$2,$3,'approved')
       ON CONFLICT (invitation_id) DO UPDATE SET status = 'approved', updated_at = NOW() RETURNING *`, [row.id, user.id, normalized],
    );
    const grants = await mintInvestorInviteGrants(client, {
      userId: user.id, invitationId: row.id, grantedBy: row.created_by,
    });
    await client.query(`UPDATE investor_invitations SET consumed_at = NOW(), accepted_by_user_id = $2, proof_hash = NULL, verification_code_hash = NULL WHERE id = $1`, [row.id, user.id]);
    return { user, admission: admission.rows[0], grants, created: !existing };
  }, 'accept_private_investor_invitation');
}

/**
 * Revoke an invitation. A reason is required (D-1236) and the revocation
 * is written to the admin audit log. Revocation works both ways: a
 * pending invite is cancelled, and revoking a consumed invite also
 * revokes the investor grants minted from it, revokes the reporting
 * audience, and withdraws the admission, so the bridge stops admitting
 * the person.
 */
async function revokeInvitation({ id, adminId, reason, req } = {}) {
  const why = String(reason || '').trim();
  if (why.length < 5) {
    const err = new Error('A reason of at least 5 characters is required.');
    err.statusCode = 400; err.code = 'reason_required'; throw err;
  }
  if (why.length > 1000) {
    const err = new Error('Reason is too long.'); err.statusCode = 400; err.code = 'reason_too_long'; throw err;
  }
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM investor_invitations WHERE id = $1 FOR UPDATE', [id]);
    const row = rows[0];
    if (!row) { const err = genericError(404); err.code = 'not_found'; throw err; }
    if (row.revoked_at) { const err = genericError(409); err.code = 'already_revoked'; throw err; }
    await client.query('UPDATE investor_invitations SET revoked_at = NOW(), revoked_by = $2 WHERE id = $1', [id, adminId]);
    let revokedGrants = [];
    let accessRemovedFor = null;
    if (row.consumed_at && row.accepted_by_user_id) {
      accessRemovedFor = row.accepted_by_user_id;
      const { rows: grants } = await client.query(
        `UPDATE access_grants SET status = 'revoked', status_changed_at = NOW(), status_changed_by = $2,
                status_reason_code = 'investor_invite_revoked', version = version + 1, updated_at = NOW()
           WHERE user_id = $1 AND capability IN ('investor.participate', 'investor.reporting')
             AND provenance_reason = 'investor_invite' AND status = 'active'
           RETURNING id, capability`,
        [accessRemovedFor, adminId],
      );
      revokedGrants = grants || [];
      if (revokedGrants.length) {
        const grantIds = revokedGrants.map((g) => g.id);
        const { rows: audiences } = await client.query(
          `SELECT grant_id, datasets, entity_ids FROM investor_reporting_audiences
            WHERE grant_id = ANY($1::bigint[]) AND status = 'active'`,
          [grantIds],
        );
        await client.query(
          `UPDATE investor_reporting_audiences SET status = 'revoked', revoked_at = NOW(), updated_at = NOW()
            WHERE grant_id = ANY($1::bigint[]) AND status = 'active'`,
          [grantIds],
        );
        for (const audience of audiences) {
          // eslint-disable-next-line no-await-in-loop
          await client.query(
            `INSERT INTO investor_reporting_audience_events
               (user_id, grant_id, kind, datasets, entity_ids, reason_code)
             VALUES ($1, $2, 'removed', $3, $4, 'investor_invite_revoked')`,
            [accessRemovedFor, audience.grant_id, JSON.stringify(audience.datasets || []), audience.entity_ids || []],
          );
        }
        await client.query(
          `UPDATE investor_admissions SET status = 'withdrawn', updated_at = NOW()
            WHERE invitation_id = $1 AND status = 'approved'`,
          [id],
        );
        // eslint-disable-next-line no-await-in-loop
        await accessService.bumpProjection(client, accessRemovedFor);
      }
    }
    await logAdminAction({
      adminId,
      action: 'investor_invitation_revoked',
      targetType: 'investor_invitation',
      targetKey: id,
      description: `Investor invitation revoked${revokedGrants.length ? ' and investor access removed' : ''}: ${why}`,
      before: { status: row.consumed_at ? 'consumed' : 'pending', email: row.email },
      after: { status: 'revoked', accessRemovedFor, revokedGrants: revokedGrants.map((g) => g.capability) },
      req,
      client,
    });
    return { id, revoked_at: new Date().toISOString(), accessRemovedFor };
  }, 'revoke_investor_invitation');
}

module.exports = { normalizeEmail, hash, createInvitation, verifyInvitation, acceptInvitation, revokeInvitation, GENERIC_FAILURE, normalizeInviteLanguage, renderInvestorInvitationEmail };

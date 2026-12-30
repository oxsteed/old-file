const twilio = require('twilio');
const pool = require('../db');
const logger = require('../utils/logger');
// Top-level crypto: also fixes a latent crash in requestPhoneVerification /
// verifyPhoneWithOTP, which call crypto.createHash with no top-level require
// (generateOTP only has a function-scoped one).
const crypto = require('crypto');
const { isPracticeMode } = require('../practice/runtime');
const { hashLowEntropyCode, lowEntropyCodeCandidates } = require('../security/bearerTokens');
const { userContactColumns } = require('../security/contactFields');
const { finishUserContactSuccessorWrite, runUserContactVerificationBoundary } = require('../security/userContactSuccessor');

const client = process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN
  ? twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
  : null;
const fromNumber = process.env.TWILIO_PHONE_NUMBER || '+1234567890';

const paymentLayerFlags = require('./paymentLayerFlags');
const { COUNTRIES, normalizeCountryCode } = require('../validation/countries');

/**
 * E.164 normalisation. Numbers that already carry "+" (or "00") keep their
 * country code; national numbers get the calling code of `countryCode`
 * (default US, which matches today's behaviour).
 */
function toE164(phoneNumber, countryCode = 'US') {
  const raw = String(phoneNumber || '').trim();
  if (!raw) return null;
  let digits = raw.replace(/[^0-9]/g, '');
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (raw.startsWith('00')) { digits = digits.slice(2); return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null; }
  const country = COUNTRIES[normalizeCountryCode(countryCode) || 'US'] || COUNTRIES.US;
  const calling = country.calling;
  if (digits.startsWith('0')) digits = digits.replace(/^0+/, '');
  if (calling === '1' && digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  const full = `${calling}${digits}`;
  return full.length >= 8 && full.length <= 15 ? `+${full}` : null;
}

/** Country for an E.164 number by longest calling-code match (NANP → null). */
function countryForE164(e164) {
  const digits = String(e164 || '').replace(/[^0-9]/g, '');
  let best = null;
  for (const [code, info] of Object.entries(COUNTRIES)) {
    if (!info.calling || info.calling === '1') continue;
    if (digits.startsWith(info.calling) && (!best || info.calling.length > best.calling.length)) best = { code, calling: info.calling };
  }
  return best ? best.code : null;
}

/** Per-country sender: TWILIO_MESSAGING_SERVICE_SID_<CC> or TWILIO_FROM_<CC>. */
function senderFor(e164, countryCode = null) {
  if (!paymentLayerFlags.isEnabled('COUNTRY_SMS')) return { from: fromNumber };
  const cc = normalizeCountryCode(countryCode || '') || countryForE164(e164);
  if (cc) {
    const service = process.env[`TWILIO_MESSAGING_SERVICE_SID_${cc}`];
    if (service) return { messagingServiceSid: service };
    const from = process.env[`TWILIO_FROM_${cc}`];
    if (from) return { from };
  }
  if (process.env.TWILIO_MESSAGING_SERVICE_SID) return { messagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID };
  return { from: fromNumber };
}

function isTwilioConfigured() {
  return Boolean(client && process.env.TWILIO_PHONE_NUMBER);
}

// Item 51 (shared send-failure classifier): a failure is definitive when
// the provider answered (an HTTP status on the thrown error) or when
// nothing was ever attempted (provider_not_configured). A transport error
// with no status (timeout, reset, DNS) is genuinely uncertain — the
// message may have been accepted before the socket died — so the caller
// must keep any budget reservation it holds.
function isDefinitiveSendFailure(error) {
  if (!error) return false;
  if (error.code === 'provider_not_configured') return true;
  return typeof error.status === 'number';
}

// Send SMS if user opted in
async function sendOrderCreatedSMS(userId, orderId, orderAmount) {
  const message = `Order #${orderId} confirmed. Total: $${(orderAmount / 100).toFixed(2)}. View: oxsteed.com/orders/${orderId}`;
  return sendSMSIfOptedIn(userId, message, 'order_created', orderId);
}

async function sendPaymentConfirmedSMS(userId, orderId) {
  const message = `Payment confirmed for order #${orderId}. Your order is being prepared.`;
  return sendSMSIfOptedIn(userId, message, 'payment_confirmed', orderId);
}

async function sendOrderShippedSMS(userId, orderId, trackingNumber = null) {
  let message = `Order #${orderId} has shipped!`;
  if (trackingNumber) {
    message += ` Tracking: ${trackingNumber}`;
  }
  return sendSMSIfOptedIn(userId, message, 'order_shipped', orderId);
}

async function sendOrderCancelledSMS(userId, orderId) {
  const message = `Order #${orderId} has been cancelled. Check your email for more details.`;
  return sendSMSIfOptedIn(userId, message, 'order_cancelled', orderId);
}

async function sendOrderRefundedSMS(userId, orderId, refundAmount = null) {
  let message = `Refund initiated for order #${orderId}.`;
  if (refundAmount) {
    message += ` Amount: $${(refundAmount / 100).toFixed(2)}.`;
  }
  message += ` It will appear in your account within 5-7 business days.`;
  return sendSMSIfOptedIn(userId, message, 'order_refunded', orderId);
}

// ITEM 9: SMS privacy helpers. Full message bodies never reach sms_logs:
// we store only the SHA-256 hash of the body plus a 20-char redacted preview.
function normalizePhoneDigits(phoneNumber) {
  return String(phoneNumber || '').replace(/[^0-9]/g, '');
}

function buildMessageHash(messageBody) {
  return crypto.createHash('sha256').update(String(messageBody), 'utf8').digest('hex');
}

function buildMessagePreview(messageBody) {
  return String(messageBody).replace(/\s+/g, ' ').trim().slice(0, 20) + '...';
}

// Core SMS sending function
async function sendSMSIfOptedIn(userId, messageBody, notificationType, orderId = null) {
  try {
    // Check if user has SMS enabled
    const userResult = await pool.query(
      `SELECT u.phone_number, u.phone_e164, u.phone_verified, np.sms_enabled,
              np.sms_notifications
       FROM users u
       LEFT JOIN notification_preferences np ON np.user_id = u.id
       WHERE u.id = $1`,
      [userId]
    );

    if (!userResult.rows.length) {
      logger.warn('User not found for SMS', { userId });
      return false;
    }

    const { phone_verified, sms_enabled, sms_notifications } = userResult.rows[0];
    const phone_number = paymentLayerFlags.isEnabled('COUNTRY_SMS')
      ? (userResult.rows[0].phone_e164 || toE164(userResult.rows[0].phone_number) || userResult.rows[0].phone_number)
      : userResult.rows[0].phone_number;

    // Validate preconditions
    if (!phone_number) {
      logger.debug('User has no phone number for SMS', { userId, notificationType });
      return false;
    }

    if (!phone_verified) {
      logger.debug('User phone not verified for SMS', { userId, notificationType });
      return false;
    }

    if (sms_enabled === false) {
      logger.debug('User has SMS disabled', { userId, notificationType });
      return false;
    }

    // Master toggle from the notification settings page: when the user turns
    // off SMS notifications entirely, no SMS is sent regardless of the
    // per-type opt-ins above.
    if (sms_notifications === false) {
      logger.debug('User has SMS notifications master toggle disabled', { userId, notificationType });
      return false;
    }

    // Item 14: honour the sms_opt_outs STOP list. Opt-outs are stored
    // digits-normalized, so check both the raw digits and the E.164
    // digits — a STOP recorded as +15551234567 must also block the same
    // number written as (555) 123-4567, and vice versa.
    const stopCandidates = [...new Set(
      [normalizePhoneDigits(phone_number), normalizePhoneDigits(toE164(phone_number))].filter(Boolean)
    )];
    if (stopCandidates.length) {
      const optOut = await pool.query(
        `SELECT 1 FROM sms_opt_outs WHERE phone_number = ANY($1::text[])`,
        [stopCandidates]
      );
      if (optOut.rows.length) {
        logger.info('SMS refused: recipient opted out (STOP)', { userId, notificationType });
        return false;
      }
    }

    // Check notification type preference. SELECT np.* (never a
    // dynamic-column SELECT): the per-type column may not exist yet —
    // calendar reminder types have no sms_* column — and a missing column
    // would throw here and refuse every send for that type. An absent
    // key reads as undefined and defaults to allowed.
    const notificationTypeField = `sms_${notificationType}`;
    const prefResult = await pool.query(
      `SELECT np.* FROM notification_preferences np WHERE np.user_id = $1`,
      [userId]
    );

    if (prefResult.rows.length && prefResult.rows[0][notificationTypeField] === false) {
      logger.debug('User has disabled this notification type', {
        userId,
        notificationType
      });
      return false;
    }

    // Rate limit check: max 1 per order event per user
    const recentSms = await pool.query(
      `SELECT COUNT(*) as count FROM sms_logs
       WHERE user_id = $1
         AND notification_type = $2
         AND sent_at > CURRENT_TIMESTAMP - INTERVAL '5 minutes'`,
      [userId, notificationType]
    );

    if (parseInt(recentSms.rows[0].count) > 0) {
      logger.warn('SMS rate limit exceeded', { userId, notificationType });
      return false;
    }

    const isOrderSms = orderId != null;
    let budgetOrderKey = null;
    if (isOrderSms) {
      // Item 32: the budget is per event type (2 per type per order per
      // day), so a cancellation/refund SMS is never crowded out by two
      // earlier lifecycle sends for the same order.
      budgetOrderKey = `${String(orderId)}:${notificationType}`;
      const budget = await pool.query(`INSERT INTO order_sms_budgets(user_id,order_key,day,reserved)
        VALUES($1,$2,CURRENT_DATE,1) ON CONFLICT(user_id,order_key,day)
        DO UPDATE SET reserved=order_sms_budgets.reserved+1 WHERE order_sms_budgets.reserved<2 RETURNING reserved`,
        [userId, budgetOrderKey]);
      if (!budget.rows.length) {
        logger.warn('Order SMS budget exhausted', { userId, orderId, notificationType });
        return false;
      }
      // Retain reservations on an uncertain send outcome; never retry past cap.
    }
    // Item 32: order SMS must use the configured provider. sendTwilioSMS
    // returns a mock_sid when Twilio is unconfigured, which made callers
    // believe an SMS was sent; sendConfiguredSMS throws instead, and the
    // outer handler reports the failure honestly.
    let result;
    try {
      result = isOrderSms
        ? await sendConfiguredSMS(phone_number, messageBody, userId)
        : await sendTwilioSMS(phone_number, messageBody, userId);
    } catch (sendErr) {
      // Item 51: a definitive failure must not burn a budget slot. Release
      // the reservation when the provider rejected the send (an HTTP
      // status, or nothing was ever attempted because the provider is
      // unconfigured). Keep it only for genuinely uncertain outcomes —
      // transport errors with no status, where the message may still have
      // been accepted — so a retry cannot double-send past the cap.
      if (budgetOrderKey && isDefinitiveSendFailure(sendErr)) {
        await pool.query(
          `UPDATE order_sms_budgets SET reserved = GREATEST(reserved - 1, 0)
            WHERE user_id = $1 AND order_key = $2 AND day = CURRENT_DATE`,
          [userId, budgetOrderKey]
        ).catch(() => {});
        logger.warn('Order SMS reservation released after definitive send failure', {
          userId, orderId, notificationType, error: sendErr.message,
        });
      }
      throw sendErr;
    }

    // Audit fix (ITEM 9): do not store the full SMS body. Log the SHA-256 hash
    // and a 20-char redacted preview only; message_body is hard-coded to the
    // '[redacted]' marker literal so the full text never reaches the database.
    await pool.query(
      `INSERT INTO sms_logs (user_id, phone_number, message_body, message_hash, message_preview, notification_type, twilio_sid, status)
       VALUES ($1, $2, '[redacted]', $3, $4, $5, $6, $7)`,
      [userId, phone_number, buildMessageHash(messageBody), buildMessagePreview(messageBody), notificationType, result.sid, result.status]
    );

    logger.info('SMS sent successfully', {
      userId,
      notificationType,
      twilioSid: result.sid
    });

    return true;
  } catch (error) {
    logger.error('Error sending SMS', { error, userId, notificationType });
    return false;
  }
}

// Send SMS via Twilio API
async function sendTwilioSMS(phoneNumber, messageBody, userId = null) {
  if (isPracticeMode()) {
    const { captureOutboundMessage } = require('./practiceInboxService');
    const captured = await captureOutboundMessage({
      channel: 'sms', to: phoneNumber, body: messageBody, userId,
      context: { source: 'twilio_notification' },
    });
    return captured.captured
      ? { sid: `practice_${captured.id}`, status: 'queued' }
      : { sid: null, status: 'not_captured' };
  }
  try {
    if (!client) {
      logger.warn('Twilio credentials not configured, SMS not sent');
      return { sid: 'mock_sid', status: 'queued' };
    }

    const message = await client.messages.create({
      body: messageBody,
      ...senderFor(phoneNumber),
      to: phoneNumber
    });

    return { sid: message.sid, status: message.status };
  } catch (error) {
    // Review P3-852: never log the raw recipient number (PII).
    logger.error('Twilio API error', { error, maskedPhone: maskPhoneNumber(phoneNumber) });
    throw error;
  }
}

// Generate OTP code for verification
function generateOTP() {
  // Audit fix: use crypto.randomInt, not Math.random, for OTP generation.
  const crypto = require('crypto');
  return crypto.randomInt(100000, 1000000).toString();
}

// Request phone verification
async function requestPhoneVerification(userId, phoneNumber) {
  try {
    if (!phoneNumber || phoneNumber.length < 10) {
      throw new Error('Invalid phone number');
    }

    const otp = generateOTP();
    // D-2641: HMAC under a server secret; a bare hash of a 6-digit code
    // is enumerable offline after any database read. Fail closed.
    const otpHash = hashLowEntropyCode(otp);

    // Upsert verification token
    await pool.query(
      `INSERT INTO sms_opt_in_tokens (user_id, phone_number, token)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, phone_number) DO UPDATE
       SET token = $3, verified = FALSE, expires_at = CURRENT_TIMESTAMP + INTERVAL '15 minutes'`,
      [userId, phoneNumber, otpHash]
    );

    // Send OTP via SMS (fallback message if Twilio unavailable)
    const message = `Your OxSteed verification code is: ${otp}. This code expires in 15 minutes.`;
    await sendTwilioSMS(phoneNumber, message);

    logger.info('Phone verification OTP sent', { userId, maskedPhone: maskPhoneNumber(phoneNumber) });
    return { success: true, maskedPhone: maskPhoneNumber(phoneNumber) };
  } catch (error) {
    logger.error('Error requesting phone verification', { error, userId });
    throw error;
  }
}

// Verify phone with OTP
async function verifyPhoneWithOTP(userId, otp) {
  return runUserContactVerificationBoundary(pool,
    () => verifyPhoneWithOTPLegacy(userId, otp),
    client => verifyPhoneWithOTPSuccessor(client, userId, otp), 'sms_contact_verification');
}

async function verifyPhoneWithOTPSuccessor(client,userId,otp) {
  // Parent-first lock, then one exact still-valid matching token. This
  // avoids silently selecting an arbitrary phone if two live tokens match.
  const parent=await client.query(`SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL
    AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL FOR UPDATE`,[userId]);
  if(parent.rows.length!==1) throw new Error('Invalid or expired OTP');
  const {rows}=await client.query(`SELECT id,phone_number,token FROM sms_opt_in_tokens
    WHERE user_id=$1 AND token=ANY($2::text[]) AND verified=FALSE
      AND expires_at>clock_timestamp() ORDER BY id LIMIT 2 FOR UPDATE`,
    [userId,lowEntropyCodeCandidates(otp)]);
  if(rows.length!==1) throw new Error('Invalid or expired OTP');
  const challenge=rows[0];
  const consumed=await client.query(`UPDATE sms_opt_in_tokens SET verified=TRUE,verified_at=CURRENT_TIMESTAMP
    WHERE id=$1 AND user_id=$2 AND phone_number=$3 AND token=$4
      AND verified=FALSE AND expires_at>clock_timestamp()`,
    [challenge.id,userId,challenge.phone_number,challenge.token]);
  if(consumed.rowCount!==1) throw new Error('Invalid or expired OTP');
  const contact=userContactColumns(userId,{phone:challenge.phone_number});
  const changed=await client.query(`UPDATE users SET phone=$1,phone_number=$1,phone_encrypted=$3,phone_blind_index=$4,
    phone_verified=TRUE,phone_verified_at=CURRENT_TIMESTAMP
    WHERE id=$2 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL RETURNING id`,
    [contact.phone,userId,contact.phone_encrypted,contact.phone_blind_index]);
  if(changed.rows.length!==1)throw new Error('Invalid or expired OTP');
  await finishUserContactSuccessorWrite(client,contact,changed.rows[0].id);
  return {success:true,phoneNumber:challenge.phone_number};
}

async function verifyPhoneWithOTPLegacy(userId, otp) {
  try {
    const result = await pool.query(
      `SELECT id, phone_number FROM sms_opt_in_tokens
       WHERE user_id = $1
         AND token = ANY($2::text[])
         AND verified = FALSE
         AND expires_at > CURRENT_TIMESTAMP`,
      [userId, lowEntropyCodeCandidates(otp)]
    );

    if (!result.rows.length) {
      throw new Error('Invalid or expired OTP');
    }

    const { phone_number } = result.rows[0];

    // Mark as verified and update user
    await pool.query(
      `UPDATE sms_opt_in_tokens
       SET verified = TRUE, verified_at = CURRENT_TIMESTAMP
       WHERE user_id = $1 AND phone_number = $2`,
      [userId, phone_number]
    );

    // D-3101: the verified number becomes canonical phone +
    // phone_number together, dual-written through the helper.
    const contact = userContactColumns(userId, { phone: phone_number });
    await pool.query(
      `UPDATE users
       SET phone = $1, phone_number = $1,
           phone_encrypted = $3, phone_blind_index = $4,
           phone_verified = TRUE, phone_verified_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [contact.phone, userId, contact.phone_encrypted, contact.phone_blind_index]
    );

    logger.info('Phone number verified', { userId, maskedPhone: maskPhoneNumber(phone_number) });
    return { success: true, phoneNumber: phone_number };
  } catch (error) {
    logger.error('Error verifying phone OTP', { error, userId });
    throw error;
  }
}

// Get SMS logs for user
async function getSMSLogs(userId, limit = 20, skip = 0) {
  try {
    // ITEM 9: read only the privacy-safe columns; message_body is never
    // selected on the read path.
    const result = await pool.query(
      `SELECT id, notification_type, message_hash, message_preview, status, sent_at
       FROM sms_logs
       WHERE user_id = $1
       ORDER BY sent_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, skip]
    );

    return result.rows;
  } catch (error) {
    logger.error('Error fetching SMS logs', { error, userId });
    throw error;
  }
}

// Mask phone number for display
function maskPhoneNumber(phoneNumber) {
  if (!phoneNumber || phoneNumber.length < 4) return 'XX-XXXX';
  const lastFour = phoneNumber.slice(-4);
  return `***-${lastFour}`;
}

/**
 * Send an SMS to a raw phone number that is NOT tied to a user account
 * (e.g. a restaurant guest who ordered at a kiosk without signing in).
 *
 * ITEM 10 consent governor: before every send we honor STOP opt-outs from
 * sms_opt_outs (digits-normalized phone) and enforce a max of 5 direct sends
 * per phone per 15 minutes, counted from sms_logs. When
 * options.requireVerified is true, the phone must belong to a phone_verified
 * user or the send is refused. Refused sends are logged to the app logger but
 * never reach Twilio and never write an sms_logs row.
 *
 * Successful direct sends are LOGGED (user_id NULL, hash + preview only) so
 * the rate limit has something to count against.
 *
 * Best-effort: returns null on bad input or refusal; never throws so callers
 * can fire-and-forget without guarding.
 *
 * @param {string} phoneNumber  E.164-ish phone number
 * @param {string} messageBody  Message text
 * @param {object} [options]   { notificationType?: string, requireVerified?: boolean }
 * @returns {Promise<{sid:string,status:string}|null>}
 */
async function sendDirectSMS(phoneNumber, messageBody, options = {}) {
  try {
    const phone = (phoneNumber || '').trim();
    if (!phone || phone.replace(/[^0-9]/g, '').length < 7) return null;
    if (!messageBody) return null;
    const digits = normalizePhoneDigits(phone);
    const notificationType = options.notificationType || 'direct';

    // STOP honored: digits-normalized lookup against sms_opt_outs.
    const optOut = await pool.query(
      `SELECT 1 FROM sms_opt_outs WHERE phone_number = $1`,
      [digits]
    );
    if (optOut.rows.length) {
      logger.info('sendDirectSMS refused: recipient opted out', {
        maskedPhone: maskPhoneNumber(phone),
        notificationType
      });
      return null;
    }

    // Verification gate: when the caller requires it, the phone must belong
    // to a phone_verified user.
    if (options.requireVerified) {
      const verified = await pool.query(
        `SELECT 1 FROM users
         WHERE regexp_replace(phone_number, '[^0-9]', '', 'g') = $1
           AND phone_verified = TRUE
         LIMIT 1`,
        [digits]
      );
      if (!verified.rows.length) {
        logger.info('sendDirectSMS refused: phone not verified', {
          maskedPhone: maskPhoneNumber(phone),
          notificationType
        });
        return null;
      }
    }

    // Rate limit: max 5 direct sends per phone per 15 minutes.
    const recent = await pool.query(
      `SELECT COUNT(*) as count FROM sms_logs
       WHERE regexp_replace(phone_number, '[^0-9]', '', 'g') = $1
         AND sent_at > CURRENT_TIMESTAMP - INTERVAL '15 minutes'`,
      [digits]
    );
    if (parseInt(recent.rows[0].count, 10) >= 5) {
      logger.warn('sendDirectSMS rate limit exceeded', {
        maskedPhone: maskPhoneNumber(phone),
        notificationType
      });
      return null;
    }

    const result = await sendTwilioSMS(phone, messageBody);

    // ITEM 9: direct sends are logged too (powers the rate limit above), but
    // with hash + preview only; message_body is the '[redacted]' literal and
    // user_id is NULL for guest sends.
    await pool.query(
      `INSERT INTO sms_logs (user_id, phone_number, message_body, message_hash, message_preview, notification_type, twilio_sid, status)
       VALUES (NULL, $1, '[redacted]', $2, $3, $4, $5, $6)`,
      [phone, buildMessageHash(messageBody), buildMessagePreview(messageBody), notificationType, result.sid, result.status]
    );

    return result;
  } catch (error) {
    logger.error('sendDirectSMS failed', { error: error.message });
    return null;
  }
}

// Shared provider path for transactional SMS that has no signed-in user
// context (OTP and job-alert messages). Keeping this in the notification
// service avoids a second Twilio client with different configuration rules.
async function sendTransactionalSMS(phoneNumber, messageBody, options = {}) {
  if (isPracticeMode()) {
    const { captureOutboundMessage } = require('./practiceInboxService');
    const captured = await captureOutboundMessage({
      channel: 'sms', to: phoneNumber, body: messageBody, userId: options.userId || null,
      context: { source: 'transactional_sms' },
    });
    return captured.captured
      ? { success: true, sid: `practice_${captured.id}`, provider: 'practice_inbox' }
      : { success: false, error: 'Practice inbox is unavailable' };
  }
  if (!client || !process.env.TWILIO_PHONE_NUMBER) {
    return { success: false, error: 'Twilio not configured' };
  }
  const to = toE164(phoneNumber, options.countryCode || 'US');
  if (!to) return { success: false, error: 'Invalid phone number' };
  try {
    const result = await client.messages.create({
      body: String(messageBody || '').slice(0, 1600),
      ...senderFor(to, options.countryCode),
      to,
    });
    return { success: true, sid: result.sid };
  } catch (error) {
    logger.error('Transactional SMS send failed', { error: error.message });
    return { success: false, error: error.message };
  }
}

// Support channel delivery must never use the legacy mock fallback. Returning
// a provider error lets the caller persist an honest failed attempt instead of
// telling an agent that an SMS was sent when Twilio is unavailable.
async function sendConfiguredSMS(phoneNumber, messageBody, userId = null) {
  if (isPracticeMode()) {
    const { captureOutboundMessage } = require('./practiceInboxService');
    const captured = await captureOutboundMessage({
      channel: 'sms', to: phoneNumber, body: messageBody, userId,
      context: { source: 'configured_sms' },
    });
    if (!captured.captured) {
      const error = new Error('Practice inbox is unavailable');
      error.code = 'practice_inbox_unavailable';
      throw error;
    }
    return { sid: `practice_${captured.id}`, status: 'queued' };
  }
  if (!isTwilioConfigured()) {
    const error = new Error('Twilio is not configured');
    error.code = 'provider_not_configured';
    throw error;
  }
  return sendTwilioSMS(phoneNumber, messageBody);
}

module.exports = {
  sendOrderCreatedSMS,
  sendPaymentConfirmedSMS,
  sendOrderShippedSMS,
  sendOrderCancelledSMS,
  sendOrderRefundedSMS,
  sendSMSIfOptedIn,
  sendDirectSMS,
  sendTransactionalSMS,
  sendConfiguredSMS,
  isTwilioConfigured,
  requestPhoneVerification,
  verifyPhoneWithOTP,
  getSMSLogs,
  generateOTP,
  maskPhoneNumber,
  toE164,
  countryForE164,
  senderFor
};

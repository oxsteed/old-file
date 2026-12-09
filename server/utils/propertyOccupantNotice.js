'use strict';
// Groups 5+6 slice C (G6-R31, D-1852): occupant notices for account-less
// occupants. Status/note notices and the manual entry notice used to
// require requester_id and silently skip everyone else, so a public-intake
// tenant who filed with only an email or phone never heard their repair
// progressed. This helper delivers the same notice content through the
// stored contact instead, following best_update_channel from the intake
// template, and falling back to whichever contact exists. An account
// holder still gets the in-app notice. Copy is the existing notification
// template in English: an account-less occupant has no stored language.
// Delivery failures are logged and reported, never thrown: a failed page
// must not fail the status update that triggered it.
const logger = require('./logger');
const { sendNotification } = require('../services/notificationService');
const { sendEmail } = require('./email');
const { sendTransactionalSMS } = require('../services/smsNotificationService');
const { businessTeamNotifications } = require('./businessTeamNotificationTemplates');

function templateCopy(type) {
  const tpl = businessTeamNotifications[type];
  if (!tpl) return { title: 'OxSteed', body: '' };
  return { title: tpl.title?.en || 'OxSteed', body: tpl.body?.en || '' };
}
function fill(text, request, extra) {
  return String(text || '')
    .replaceAll('{title}', request.title || '')
    .replaceAll('{property}', request.property_label || '')
    .replaceAll('{status}', extra?.status || '');
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function deliverOccupantNotice(request, { type, data = {}, actionUrl = null, idempotencyKey = null } = {}) {
  if (request.requester_id) {
    await sendNotification({ userId: request.requester_id, type, data, action_url: actionUrl, idempotencyKey });
    return { notified: true, channel: 'account' };
  }
  const channel = request.template_intake?.best_update_channel || null;
  const email = String(request.contact_email || '').trim();
  const phone = String(request.contact_phone || '').trim();
  const { title, body } = templateCopy(type);
  const subject = fill(title, request, data);
  let text = fill(body, request, data);
  if (data.status) text += `\nStatus: ${data.status}`;
  const useEmail = channel === 'email' || (!channel && email);
  try {
    if (useEmail && EMAIL_RE.test(email)) {
      const out = await sendEmail({ to: email, subject, text, idempotencyKey: idempotencyKey ? `contact:${idempotencyKey}` : undefined });
      return { notified: out?.success === true, channel: 'email', error: out?.success === true ? undefined : (out?.error || 'email_failed') };
    }
    if (phone) {
      // D-1852: 'phone' has no voice-call path for notices; the stored
      // number is reached by SMS text instead.
      const out = await sendTransactionalSMS(phone, `${subject}\n${text}`);
      return { notified: out?.success === true, channel: 'sms', error: out?.success === true ? undefined : (out?.error || 'sms_failed') };
    }
    if (EMAIL_RE.test(email)) {
      const out = await sendEmail({ to: email, subject, text, idempotencyKey: idempotencyKey ? `contact:${idempotencyKey}` : undefined });
      return { notified: out?.success === true, channel: 'email', error: out?.success === true ? undefined : (out?.error || 'email_failed') };
    }
  } catch (err) {
    logger.warn('[property] occupant contact notice failed', { requestId: request.id, type, error: err.message });
    return { notified: false, channel: 'none', error: err.message };
  }
  return { notified: false, channel: 'none', error: 'no_contact' };
}

module.exports = { deliverOccupantNotice };

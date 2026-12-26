'use strict';

// Footer newsletter subscribe/unsubscribe (D-1775..D-1778).
//
// POST /api/newsletter/subscribe is public: the footer form posts
// { email, locale, source }. Email is the dedupe key (stored lowercased and
// trimmed); a resubscribe reactivates an unsubscribed row instead of
// inserting a duplicate. No confirmation email is sent (D-1778): no email
// provider is configured, so subscribe succeeds silently on the spot.
//
// GET /api/newsletter/unsubscribe?token= is the link a future newsletter
// footer will carry. It returns a minimal HTML confirmation page (D-1777):
// the URL is a link a human clicks in a browser, not an API call.

const { issueBearerToken, bearerTokenCandidates } = require('../security/bearerTokens');
const db = require('../db');
const logger = require('../utils/logger');
const { validate, rules } = require('../utils/validate');
const { sendValidationError } = require('../utils/apiError');

// The five user-visible locales. Anything else falls back to 'en' rather
// than rejecting the subscribe: the locale only picks the language of a
// future newsletter, it must never block the signup.
const NEWSLETTER_LOCALES = new Set(['en', 'es', 'fr', 'ht', 'ar']);

function normalizeLocale(value) {
  const locale = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return NEWSLETTER_LOCALES.has(locale) ? locale : 'en';
}

function normalizeSource(value) {
  if (typeof value !== 'string') return 'footer';
  const source = value.trim().slice(0, 64);
  return source === '' ? 'footer' : source;
}

// ─── POST /api/newsletter/subscribe ──────────────────────────────────────────
exports.subscribe = async (req, res) => {
  const errs = validate(req.body || {}, { email: [rules.required, rules.email] });
  if (errs) return sendValidationError(res, errs);

  const email = String(req.body.email).trim().toLowerCase();
  const locale = normalizeLocale(req.body.locale);
  const source = normalizeSource(req.body.source);

  try {
    await db.query(
      `INSERT INTO newsletter_subscribers (email, locale, source, unsubscribe_token)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE
         SET locale = EXCLUDED.locale,
             source = EXCLUDED.source,
             subscribed_at = NOW(),
             unsubscribed_at = NULL`,
      [email, locale, source, issueBearerToken().stored],
    );
    return res.status(200).json({ ok: true });
  } catch (err) {
    logger.error('Newsletter subscribe failed', { message: err.message });
    return res.status(500).json({ error: 'Subscription failed. Please try again later.' });
  }
};

// ─── GET /api/newsletter/unsubscribe ─────────────────────────────────────────
function unsubscribePage(title, body) {
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<title>${title}</title></head><body style="font-family:system-ui,sans-serif;`
    + 'max-width:32rem;margin:4rem auto;padding:0 1rem;text-align:center">'
    + `<h1>${title}</h1><p>${body}</p></body></html>`;
}

exports.unsubscribe = async (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (!token) {
    return res.status(400).type('html').send(unsubscribePage(
      'Unsubscribe',
      'This unsubscribe link is missing its token. Please use the link from the newsletter email.',
    ));
  }

  try {
    const { rowCount } = await db.query(
      `UPDATE newsletter_subscribers
          SET unsubscribed_at = COALESCE(unsubscribed_at, NOW())
        WHERE unsubscribe_token = ANY($1::text[])`,
      [bearerTokenCandidates(token)],
    );
    if (rowCount === 0) {
      return res.status(404).type('html').send(unsubscribePage(
        'Unsubscribe',
        'This unsubscribe link is not recognized. You may already be unsubscribed, or the link may be out of date.',
      ));
    }
    return res.status(200).type('html').send(unsubscribePage(
      'Unsubscribed',
      'You have been unsubscribed from the OxSteed newsletter. You can resubscribe any time from the footer of oxsteed.com.',
    ));
  } catch (err) {
    logger.error('Newsletter unsubscribe failed', { message: err.message });
    return res.status(500).type('html').send(unsubscribePage(
      'Unsubscribe',
      'Something went wrong. Please try again later.',
    ));
  }
};

'use strict';

/**
 * D-2720/D-2721/D-2722 (2026-12-22): email one-off sender unification.
 * Branding is a transport invariant in utils/email; the named backlog
 * senders use the structured renderer. This gate pins both, plus the
 * rule that no new raw email document builder appears outside the
 * allowlist (non-email documents and the owner-SMTP path).
 */

process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || 're_test_key';

const fs = require('fs');
const path = require('path');

const {
  renderOxSteedEmail,
  ensureBrandedEmail,
  isBrandedEmailHtml,
  extractEmailBodyHtml,
  BRANDED_EMAIL_MARKER,
} = require('../utils/emailTemplate');

jest.unmock('../utils/email');
const { sendEmail, sendEmailBatch } = require('../utils/email');

const SERVER_ROOT = path.join(__dirname, '..');

function readServer(rel) {
  return fs.readFileSync(path.join(SERVER_ROOT, rel), 'utf8');
}

describe('ensureBrandedEmail (D-2720)', () => {
  test('renderer output carries the marker and is never double-wrapped', () => {
    const rendered = renderOxSteedEmail({ title: 'Hello', intro: 'Body line' });
    expect(rendered.html).toContain(BRANDED_EMAIL_MARKER);
    expect(isBrandedEmailHtml(rendered.html)).toBe(true);
    const ensured = ensureBrandedEmail({ subject: 'Hello', html: rendered.html, text: rendered.text });
    expect(ensured.wrapped).toBe(false);
    expect(ensured.html).toBe(rendered.html);
    expect(ensured.text).toBe(rendered.text);
  });

  test('pre-marker branded mail (stored outbox payloads) is not double-wrapped', () => {
    const rendered = renderOxSteedEmail({ title: 'Stored', intro: 'Old payload' });
    const legacy = rendered.html.replace(BRANDED_EMAIL_MARKER, '');
    expect(isBrandedEmailHtml(legacy)).toBe(true);
    const ensured = ensureBrandedEmail({ subject: 'Stored', html: legacy, text: 'kept' });
    expect(ensured.wrapped).toBe(false);
    expect(ensured.html).toBe(legacy);
    expect(ensured.text).toBe('kept');
  });

  test('raw fragment is wrapped, subject becomes title, text preserved byte for byte', () => {
    const ensured = ensureBrandedEmail({
      subject: 'Your booking is confirmed',
      html: '<h2>Your booking is confirmed</h2><p>See you <strong>Friday</strong>.</p>',
      text: 'Your booking is confirmed\n\nSee you Friday.',
    });
    expect(ensured.wrapped).toBe(true);
    expect(ensured.html).toContain(BRANDED_EMAIL_MARKER);
    expect(ensured.html).toContain('/icons/icon-512.png');
    expect(ensured.html).toContain('See you <strong>Friday</strong>.');
    // Duplicate leading heading dropped; title rendered once by layout.
    expect(ensured.html.match(/Your booking is confirmed/g)).toHaveLength(2); // title + preheader
    expect(ensured.text).toBe('Your booking is confirmed\n\nSee you Friday.');
  });

  test('full HTML document loses its shell, styles and active content', () => {
    const ensured = ensureBrandedEmail({
      subject: 'Digest',
      html: '<!doctype html><html lang="es"><head><style>body{color:red}</style><script>alert(1)</script></head>'
        + '<body style="background:#000"><p onclick="evil()">Hola</p>'
        + '<a href="javascript:evil()">tap</a><iframe src="https://example.com"></iframe></body></html>',
      text: 'Hola',
      language: 'es',
    });
    expect(ensured.html).toContain('Hola');
    expect(ensured.html).not.toContain('alert(1)');
    expect(ensured.html).not.toContain('onclick');
    expect(ensured.html).not.toContain('javascript:');
    expect(ensured.html).not.toContain('<iframe');
    expect(ensured.html).not.toContain('color:red');
    expect(ensured.html).toContain('lang="es"');
    expect(ensured.html).toContain('>Ayuda<');
  });

  test('text-only mail gains branded HTML and keeps its text', () => {
    const ensured = ensureBrandedEmail({
      subject: 'Household invitation',
      text: 'You were invited.\n\nSign in to accept.',
    });
    expect(ensured.html).toContain(BRANDED_EMAIL_MARKER);
    expect(ensured.html).toContain('You were invited.');
    expect(ensured.html).toContain('Sign in to accept.');
    expect(ensured.text).toBe('You were invited.\n\nSign in to accept.');
  });

  test('HTML-only mail gains a plain-text part with footer links', () => {
    const ensured = ensureBrandedEmail({
      subject: 'Verification code',
      html: '<p>Your code is <strong>123456</strong></p>',
    });
    expect(ensured.text).toContain('123456');
    expect(ensured.text).toContain('Support: ');
    expect(ensured.text).toContain('Privacy: ');
  });

  test('unsubscribe slot and RTL language survive wrapping', () => {
    const ensured = ensureBrandedEmail({
      subject: 'نشرة',
      text: 'مرحبا',
      language: 'ar',
      unsubscribeUrl: '/api/notifications/email/unsubscribe-one-click?token=abc',
    });
    expect(ensured.html).toContain('dir="rtl"');
    expect(ensured.html).toContain('إلغاء الاشتراك');
    expect(ensured.html).toContain('unsubscribe-one-click?token=abc');
  });

  test('extractEmailBodyHtml unwraps forms but keeps their content', () => {
    expect(extractEmailBodyHtml('<form action="/x"><p>Keep me</p></form>')).toBe('<p>Keep me</p>');
  });
});

describe('transport enforcement (D-2720)', () => {
  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'test-email-id', data: [{ id: 'a' }, { id: 'b' }] }),
    });
  });
  afterEach(() => { delete global.fetch; });

  test('sendEmail brands a one-off sender and preserves delivery semantics', async () => {
    const result = await sendEmail({
      to: 'user@example.com',
      subject: 'One-off subject',
      html: '<p>Raw body</p>',
      text: 'Raw body',
      idempotencyKey: 'one-off:1',
      headers: { 'List-Unsubscribe': '<https://oxsteed.com/unsub>' },
      replyTo: 'support@oxsteed.com',
      language: 'fr',
    });
    expect(result.success).toBe(true);
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers['Idempotency-Key']).toBe('one-off:1');
    const body = JSON.parse(init.body);
    expect(body.subject).toBe('One-off subject');
    expect(body.text).toBe('Raw body');
    expect(body.html).toContain(BRANDED_EMAIL_MARKER);
    expect(body.html).toContain('Raw body');
    expect(body.html).toContain('lang="fr"');
    expect(body.headers).toEqual({ 'List-Unsubscribe': '<https://oxsteed.com/unsub>' });
    expect(body.reply_to).toBe('support@oxsteed.com');
    expect(body).not.toHaveProperty('language');
    expect(body).not.toHaveProperty('unsubscribeUrl');
  });

  test('sendEmailBatch brands every message and forwards only provider fields', async () => {
    await sendEmailBatch([
      { to: 'a@example.com', subject: 'Digest A', html: '<!doctype html><html><body><p>A</p></body></html>', text: 'A', language: 'es', idempotencyKey: 'inner-1' },
      { to: 'b@example.com', subject: 'Digest B', text: 'B only', unsubscribeUrl: '/unsub?token=x' },
    ], { idempotencyKey: 'batch:1' });
    const [, init] = global.fetch.mock.calls[0];
    expect(init.headers['Idempotency-Key']).toBe('batch:1');
    const messages = JSON.parse(init.body);
    expect(messages).toHaveLength(2);
    for (const message of messages) {
      expect(message.html).toContain(BRANDED_EMAIL_MARKER);
      expect(message.from).toContain('<');
      expect(message).not.toHaveProperty('language');
      expect(message).not.toHaveProperty('unsubscribeUrl');
      expect(message).not.toHaveProperty('idempotencyKey');
    }
    expect(messages[0].text).toBe('A');
    expect(messages[0].html).toContain('lang="es"');
    expect(messages[1].text).toBe('B only');
    expect(messages[1].html).toContain('/unsub?token=x');
  });
});

describe('named backlog senders use the structured renderer (D-2722)', () => {
  const MIGRATED = [
    'services/bookingEmailService.js',
    'services/careers/notify.js',
    'services/careers/marketplace/delivery.js',
    'services/creditCompliance/notices.js',
    'jobs/emailDigestBatch.js',
    'controllers/supportController.js',
    'controllers/householdController.js',
    'routes/auditRequests.js',
    'services/stepupChallengeService.js',
    'controllers/verificationController.js',
    'controllers/foodController.js',
    'services/ccpaErasureService.js',
  ];

  test.each(MIGRATED)('%s renders through the branded renderer', (rel) => {
    // Careers marketplace delivery renders through renderCareerEmail,
    // the careers wrapper over renderOxSteedEmail in careers/notify.
    expect(readServer(rel)).toMatch(/renderOxSteedEmail|renderCareerEmail/);
  });

  test('no raw email document builders outside the allowlist', () => {
    // Allowlisted full-document builders are not platform email:
    // gift-card print/preview document, checkout completion web page,
    // and the branded renderer itself. Everything else that builds a
    // <!doctype html> string in server code is a new one-off skin.
    const ALLOWLIST = new Set([
      'utils/emailTemplate.js',
      'services/restaurantGiftCardFulfillment.js',
      'controllers/foodController.js',
      'services/broadcastDeliveryService.js', // unsubscribe web page
      'services/storeHubPage.js', // operator web page
    ]);
    const offenders = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.js')) {
          const rel = path.relative(SERVER_ROOT, full);
          if (ALLOWLIST.has(rel)) continue;
          const source = fs.readFileSync(full, 'utf8');
          if (/<!doctype html>/i.test(source) && /sendEmail|emailService|subject\s*:/.test(source)) {
            offenders.push(rel);
          }
        }
      }
    };
    walk(SERVER_ROOT);
    expect(offenders).toEqual([]);
  });
});

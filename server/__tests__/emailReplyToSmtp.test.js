'use strict';

/**
 * Dec 2 audit batch B7 (P2-6): From/Reply-To consistency and per-user SMTP
 * hardening.
 *
 * - Platform path: sendEmail accepts replyTo and forwards it as reply_to
 *   to Resend, so mail that says "reply to this email" is actually
 *   replyable (consulting no-show follow-up, launch-checklist templates).
 *   An invalid replyTo is dropped, never sent.
 * - Display names are sanitized before being embedded in the quoted From
 *   header on both paths (quotes escaped, line breaks stripped).
 * - Per-user SMTP path: custom headers now pass through, and the
 *   idempotency key becomes a stable Message-ID so a retried mail dedupes
 *   at the receiving server.
 */
process.env.RESEND_API_KEY = 're_testkey123';
jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const nodemailer = require('nodemailer');
// The global test setup mocks ../utils/email (so no suite ever sends real
// mail). B7 tests the REAL sendEmail body, so it loads the actual module;
// the mock still applies to every other module that requires utils/email.
const { sendEmail, EMAIL_ADDRESSES } = jest.requireActual('../utils/email');
const { sanitizeDisplayName } = require('../utils/sanitizeDisplayName');
const { send: sendViaSmtp } = require('../services/emailService');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const smtpConfig = { host: 'smtp.example.com', user: 'sender@example.com', pass: 'secret' };

describe('sanitizeDisplayName', () => {
  test('escapes quotes and backslashes, strips line breaks', () => {
    expect(sanitizeDisplayName('Acme "Corp"')).toBe('Acme \\"Corp\\"');
    expect(sanitizeDisplayName('Bad\r\nBcc: victim@x.com')).toBe('Bad Bcc: victim@x.com');
    expect(sanitizeDisplayName('a\\b')).toBe('a\\\\b');
    expect(sanitizeDisplayName('OxSteed')).toBe('OxSteed');
  });
});

describe('platform sendEmail replyTo', () => {
  let fetchMock;
  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 're_123' }) });
    global.fetch = fetchMock;
  });
  afterEach(() => { delete global.fetch; });

  test('replyTo is forwarded as reply_to to Resend', async () => {
    const result = await sendEmail({
      to: 'user@example.com',
      subject: 'Hi',
      text: 'hi',
      html: '<p>hi</p>',
      replyTo: EMAIL_ADDRESSES.support,
    });
    expect(result.success).toBe(true);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.reply_to).toBe('support@oxsteed.com');
    expect(body.from).toBe('OxSteed <noreply@oxsteed.com>');
  });

  test('no reply_to when replyTo is absent, and invalid replyTo is dropped', async () => {
    await sendEmail({ to: 'a@b.com', subject: 's', text: 't', html: '<p>t</p>' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).reply_to).toBeUndefined();
    await sendEmail({ to: 'a@b.com', subject: 's', text: 't', html: '<p>t</p>', replyTo: 'not-an-email\r\nBcc: x@y.z' });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).reply_to).toBeUndefined();
  });

  test('a hostile fromName cannot break the From header', async () => {
    await sendEmail({ to: 'a@b.com', subject: 's', text: 't', html: '<p>t</p>', fromName: 'Evil"\r\nBcc: victim@x.com' });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.from).not.toContain('\r');
    expect(body.from).not.toContain('\n');
    expect(body.from).toContain('\\"');
  });
});

describe('per-user SMTP path hardening', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  test('custom headers pass through and idempotencyKey becomes a stable Message-ID', async () => {
    const sendMail = jest.fn().mockResolvedValue({ messageId: 'm1' });
    nodemailer.createTransport.mockReturnValue({ sendMail });
    const opts = {
      to: 'a@b.com',
      subject: 's',
      html: '<p>hi</p>',
      smtpConfig,
      idempotencyKey: 'booking-confirm:123',
      headers: { 'X-Custom': 'yes' },
    };
    await sendViaSmtp(opts);
    await sendViaSmtp(opts);
    const first = sendMail.mock.calls[0][0];
    const second = sendMail.mock.calls[1][0];
    expect(first.headers['X-Custom']).toBe('yes');
    const expectedId = `<${crypto.createHash('sha256').update('booking-confirm:123').digest('hex')}@oxsteed.com>`;
    expect(first.headers['Message-ID']).toBe(expectedId);
    expect(second.headers['Message-ID']).toBe(expectedId);
  });

  test('an explicit Message-ID is kept, and a quoted fromName is escaped', async () => {
    const sendMail = jest.fn().mockResolvedValue({ messageId: 'm2' });
    nodemailer.createTransport.mockReturnValue({ sendMail });
    await sendViaSmtp({
      to: 'a@b.com',
      subject: 's',
      html: '<p>hi</p>',
      smtpConfig: { ...smtpConfig, fromName: 'Acme "Corp"' },
      idempotencyKey: 'k1',
      headers: { 'Message-ID': '<custom@example.com>' },
    });
    const args = sendMail.mock.calls[0][0];
    expect(args.headers['Message-ID']).toBe('<custom@example.com>');
    expect(args.from).toBe('"Acme \\"Corp\\"" <sender@example.com>');
  });
});

describe('reply-to call sites and log masking (Dec 2 B7, B6 follow-through)', () => {
  test('both "reply to this email" sends carry a real Reply-To', () => {
    const noShow = fs.readFileSync(path.join(REPO_ROOT, 'server/jobs/consultingNoShowFollowup.js'), 'utf8');
    expect(noShow).toContain('replyTo: EMAIL_ADDRESSES.support');
    const launch = fs.readFileSync(path.join(REPO_ROOT, 'server/controllers/businessLaunchNotesController.js'), 'utf8');
    expect(launch).toContain('replyTo: EMAIL_ADDRESSES.support');
  });

  test('launch-notes send/tracking logs mask the recipient address', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'server/controllers/businessLaunchNotesController.js'), 'utf8');
    expect(src).not.toMatch(/logger\.(info|error)\([^)]*,\s*\{[^}]*\bto: (?!maskEmail\()/);
    expect(src).toContain('to: maskEmail(to)');
  });
});

'use strict';

/**
 * Dec 2 audit batch (A12, P1-5/P1-6/P1-7): digests and notification mail
 * carry List-Unsubscribe headers and linked footers; one-off senders route
 * links through absoluteUrl instead of raw ${process.env.CLIENT_URL}.
 */

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/socketService', () => ({
  broadcastToUser: jest.fn(),
}));
jest.mock('../services/webPushService', () => ({
  isConfigured: jest.fn().mockReturnValue(false),
  sendToUser: jest.fn(),
}));
jest.mock('../services/mobilePushService', () => ({
  isConfigured: jest.fn().mockReturnValue(false),
  sendToUser: jest.fn(),
}));
jest.mock('expo-server-sdk', () => {
  const Expo = jest.fn().mockImplementation(() => ({
    chunkPushNotifications: jest.fn((messages) => [messages]),
    sendPushNotificationsAsync: jest.fn().mockResolvedValue([{ status: 'ok' }]),
  }));
  Expo.isExpoPushToken = jest.fn().mockReturnValue(false);
  return { Expo };
});
jest.mock('../services/emailService', () => ({ send: jest.fn().mockResolvedValue({ success: true }) }));

const db = require('../db');
const { sendEmail } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { sendNotification } = require('../services/notificationService');
const { processSingleUserDigest, buildDigestEmailHtml } = require('../jobs/emailDigestBatch');
const bookingEmailService = require('../services/bookingEmailService');
const emailService = require('../services/emailService');

const prefs = {
  email: 'customer@example.invalid',
  first_name: 'Casey',
  is_banned: false,
  preferred_language: 'en',
  in_app_payment_failed: true,
  push_payment_failed: true,
  email_payment_failed: true,
  web_push_enabled: false,
  quiet_hours_enabled: false,
};

beforeEach(() => {
  jest.clearAllMocks();
  db.query.mockReset();
  db.query.mockResolvedValue({ rows: [], rowCount: 0 });
  sendEmail.mockResolvedValue({ success: true, id: 'synthetic-email' });
});

describe('renderOxSteedEmail footerLinks (Dec 2 A12)', () => {
  test('footer links render as real links in HTML and plain lines in text', () => {
    const rendered = renderOxSteedEmail({
      title: 'Hello',
      intro: 'Body.',
      footerLinks: [
        { label: 'Manage notifications', url: '/settings/notifications' },
        { label: 'Unsubscribe', url: '/api/notifications/email/unsubscribe-one-click?token=abc' },
      ],
    });
    expect(rendered.html).toContain('<a href="https://oxsteed.com/settings/notifications"');
    expect(rendered.html).toContain('Manage notifications</a>');
    expect(rendered.html).toContain('unsubscribe-one-click?token=abc');
    expect(rendered.text).toContain('Manage notifications: https://oxsteed.com/settings/notifications');
  });
});

describe('notification mail (Dec 2 A12, P1-6/P1-7)', () => {
  function mockPrefsAndRow() {
    db.query
      .mockResolvedValueOnce({ rows: [{ ...prefs }] })
      .mockResolvedValueOnce({ rows: [{ id: 'notif-1' }] })
      .mockResolvedValue({ rows: [], rowCount: 0 });
  }

  test('an absolute same-origin action_url keeps its Track CTA and the mail carries List-Unsubscribe', async () => {
    mockPrefsAndRow();
    const result = await sendNotification({
      userId: 'customer-1',
      type: 'payment_failed',
      title: 'Payment failed',
      body: 'Your payment could not be processed.',
      action_url: 'https://oxsteed.com/orders/123/track',
    });
    expect(result.success).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const emailArg = sendEmail.mock.calls[0][0];
    expect(emailArg.headers).toMatchObject({
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(emailArg.headers['List-Unsubscribe']).toMatch(/^<https:\/\/oxsteed\.com\/api\/notifications\/email\/unsubscribe-one-click\?token=[a-f0-9]{64}>$/);
    // The CTA survived: the absolute track URL was reduced to its path.
    expect(emailArg.html).toContain('href="https://oxsteed.com/orders/123/track"');
    // The footer words are real links to the preferences page.
    expect(emailArg.html).toContain('<a href="https://oxsteed.com/settings/notifications"');
    expect(emailArg.html).not.toContain('undefined/settings/notifications');
  });

  test('a cross-origin action_url is dropped (open-redirect guard intact)', async () => {
    mockPrefsAndRow();
    await sendNotification({
      userId: 'customer-1',
      type: 'payment_failed',
      title: 'Payment failed',
      body: 'Your payment could not be processed.',
      action_url: 'https://evil.example/orders/123/track',
    });
    const emailArg = sendEmail.mock.calls[0][0];
    expect(emailArg.html).not.toContain('evil.example');
  });
});

describe('digest mail (Dec 2 A12, P1-5)', () => {
  test('the digest footer points at /settings/notifications, never the dead links', () => {
    const html = buildDigestEmailHtml('Casey', [{ title: 'Hi', body: 'Update', created_at: new Date().toISOString() }], 'daily', 'en');
    expect(html).toContain('href="https://oxsteed.com/settings/notifications"');
    expect(html).not.toContain('oxsteed.com/notifications"');
    expect(html).not.toContain('email-preferences');
  });

  test('processSingleUserDigest sends List-Unsubscribe headers', async () => {
    db.query.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('FROM users')) return { rows: [{ email: 'customer@example.invalid', first_name: 'Casey', preferred_language: 'en' }] };
      if (q.includes('FROM email_digest_queue')) return { rows: [{ id: 1, type: 'payment_failed', title: 'Hi', body: 'Update', created_at: new Date().toISOString() }] };
      return { rows: [], rowCount: 0 };
    });
    const sent = await processSingleUserDigest('user-1', 'daily');
    expect(sent).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const emailArg = sendEmail.mock.calls[0][0];
    expect(emailArg.headers).toMatchObject({
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(emailArg.headers['List-Unsubscribe']).toMatch(/^<https:\/\/oxsteed\.com\/api\/notifications\/email\/unsubscribe-one-click\?token=[a-f0-9]{64}>$/);
  });
});

describe('booking mail links (Dec 2 A12, P1-7)', () => {
  test('booking confirmation links go through absoluteUrl', async () => {
    const booking = { start_date: '2026-12-10', end_date: '2026-12-12', total_price: 5000 };
    const tool = { name: 'Drill' };
    const customer = { email: 'c@example.invalid', first_name: 'Casey', last_name: 'C', preferred_language: 'en' };
    const owner = { email: 'o@example.invalid', first_name: 'Ollie', preferred_language: 'en' };
    await bookingEmailService.sendBookingConfirmation(booking, tool, customer, owner);
    expect(emailService.send).toHaveBeenCalled();
    const html = emailService.send.mock.calls.map((c) => c[0].html).join('\n');
    expect(html).toContain('href="https://oxsteed.com/my-bookings"');
    expect(html).not.toContain('undefined/my-bookings');
  });
});

// Dec 2 audit batch (C7): booking mail escaped exactly once. The old code
// pre-escaped the translateBody vars AND escaped the composed body again,
// so `&` rendered literally as `&amp;` in the inbox (and subjects carried
// `&amp;` too, since subjects are plain text and must never be escaped).
describe('booking mail escaping (Dec 2 C7)', () => {
  test('ampersands and angle brackets escape exactly once in body and subject', async () => {
    const booking = { start_date: '2026-12-10', end_date: '2026-12-12', total_price: 5000 };
    const tool = { name: 'Hammer & Drill <Pro>' };
    const customer = { email: 'c@example.invalid', first_name: 'Tom & Jerry', last_name: 'C', preferred_language: 'en' };
    const owner = { email: 'o@example.invalid', first_name: 'Ollie', preferred_language: 'en' };
    await bookingEmailService.sendBookingConfirmation(booking, tool, customer, owner);
    expect(emailService.send).toHaveBeenCalledTimes(2);
    for (const call of emailService.send.mock.calls) {
      const { subject, html } = call[0];
      // No double-escaping anywhere in the mail.
      expect(html).not.toContain('&amp;amp;');
      expect(html).not.toContain('&amp;lt;');
      expect(html).not.toContain('&amp;gt;');
      expect(subject).not.toContain('&amp;');
      // Subjects are plain text: the raw name, not an entity.
      expect(subject).toContain('Hammer & Drill <Pro>');
    }
    const html = emailService.send.mock.calls.map((c) => c[0].html).join('\n');
    // Single-escaped in the HTML body: safe, and renders as the real name.
    expect(html).toContain('Hammer &amp; Drill &lt;Pro&gt;');
    expect(html).toContain('Tom &amp; Jerry');
  });

  test('approved mail escapes exactly once, including the fallback sentence', async () => {
    const booking = { start_date: '2026-12-10', end_date: '2026-12-12', total_price: 5000 };
    const tool = { name: 'Saw & Sons' };
    const customer = { email: 'c@example.invalid', first_name: 'Ana & Bo', preferred_language: 'en' };
    await bookingEmailService.sendBookingApproved(booking, tool, customer);
    expect(emailService.send).toHaveBeenCalledTimes(1);
    const { subject, html } = emailService.send.mock.calls[0][0];
    expect(html).not.toContain('&amp;amp;');
    expect(subject).toContain('Saw & Sons');
    expect(subject).not.toContain('&amp;');
    expect(html).toContain('Saw &amp; Sons');
  });
});

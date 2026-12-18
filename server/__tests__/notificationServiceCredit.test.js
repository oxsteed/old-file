'use strict';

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
    sendPushNotificationsAsync: jest.fn().mockResolvedValue([{
      status: 'error',
      message: 'device is no longer registered',
      details: { error: 'DeviceNotRegistered' },
    }]),
  }));
  Expo.isExpoPushToken = jest.fn().mockReturnValue(true);
  return { Expo };
});

const db = require('../db');
const { sendNotification } = require('../services/notificationService');
const { sendEmail } = require('../utils/email');

const prefs = {
  email: null,
  first_name: 'Credit',
  is_banned: false,
  preferred_language: 'en',
  in_app_oxsteed_credit_transaction: true,
  push_oxsteed_credit_transaction: true,
  web_push_enabled: false,
  quiet_hours_enabled: false,
};

beforeEach(() => {
  jest.clearAllMocks();
  db.query.mockReset();
  db.query.mockResolvedValue({ rows: [], rowCount: 0 });
  sendEmail.mockResolvedValue({ success: true, id: 'synthetic-email' });
});

test('failed security email remains retryable and never marks email sent', async () => {
  db.query.mockResolvedValueOnce({ rows: [{ ...prefs, email: 'test@example.invalid' }] })
    .mockResolvedValueOnce({ rows: [{ id: 'security-notice' }] });
  sendEmail.mockResolvedValueOnce({ success: false });
  const result = await sendNotification({ userId: 'customer-1', type: 'oxsteed_credit_card_security', idempotencyKey: 'credit-outbox:1' });
  expect(result.success).toBe(false);
  expect(db.query.mock.calls.some(([sql]) => sql.includes('SET is_email_sent = true'))).toBe(false);
});

test('loads notification preferences without the removed helper profile token column', async () => {
  db.query
    .mockResolvedValueOnce({ rows: [prefs] })
    .mockResolvedValueOnce({ rows: [{ id: 'notification-1' }] })
    .mockResolvedValueOnce({ rows: [] });

  await expect(sendNotification({
    userId: 'customer-1',
    type: 'oxsteed_credit_transaction',
    title: 'Credit activity',
    body: 'A test transaction posted.',
  })).resolves.toMatchObject({ success: true, notificationId: 'notification-1' });

  expect(db.query.mock.calls[0][0]).not.toMatch(/helper_profiles|push_token/);
  expect(db.query.mock.calls[0][0]).toContain('notification_preferences');
});

test('disables an unregistered Expo token in the current mobile token registry', async () => {
  db.query
    .mockResolvedValueOnce({ rows: [prefs] })
    .mockResolvedValueOnce({ rows: [{ id: 'notification-2' }] })
    .mockResolvedValue({ rows: [], rowCount: 0 });

  const result = await sendNotification({
    userId: 'customer-1',
    type: 'oxsteed_credit_transaction',
    title: 'Credit activity',
    body: 'A test transaction posted.',
    pushToken: 'ExponentPushToken[test-token]',
  });
  // Keep the failure details visible if the service's non-throwing guard trips.
  // Item 19: the return now carries the delivered breakdown (in-app row
  // persisted; Expo ticket errored so push did not ack; email not attempted
  // for this type in this mock setup).
  expect(result).toEqual({ success: true, notificationId: 'notification-2',
    delivered: { inApp: true, push: false, email: false, emailQueued: false } });

  const cleanupCall = db.query.mock.calls.find(([sql]) => sql.includes('disabled_at = NOW()'));
  expect(cleanupCall).toBeDefined();
  expect(cleanupCall[0]).toContain('UPDATE mobile_push_tokens');
  expect(cleanupCall[0]).not.toContain('helper_profiles');
  // Lookup by token_hash (spec 6.5) with legacy plaintext dual-read.
  expect(cleanupCall[1][0]).toMatch(/^[a-f0-9]{64}$/);
  expect(cleanupCall[1][1]).toBe('ExponentPushToken[test-token]');
});

test('reuses an existing delivery-keyed notification without broadcasting twice', async () => {
  db.query
    .mockResolvedValueOnce({ rows: [prefs] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ id: 'notification-existing', is_push_sent: true, is_email_sent: false }] });

  const result = await sendNotification({
    userId: 'customer-1',
    type: 'new_message',
    title: 'New message',
    body: 'Hello',
    idempotencyKey: 'message:message-1:customer-1',
  });

  // Item 19: the deduped row is reported as in-app delivered, and its
  // stored is_push_sent=true carries into the push leg (no re-fire).
  expect(result).toEqual({ success: true, notificationId: 'notification-existing',
    delivered: { inApp: true, push: true, email: false, emailQueued: false } });
  expect(db.query.mock.calls[1][0]).toContain('delivery_key');
  expect(db.query.mock.calls[2][0]).toContain('WHERE delivery_key = $1');
  expect(require('../services/socketService').broadcastToUser).not.toHaveBeenCalled();
});

// W10.5: prove the real notification service creates a localized row and email,
// rather than accepting a mocked emitter with missing title/body templates.
describe('W10.5 lifecycle delivery', () => {
  const types = ['dispute_update', 'subscription_renewed', 'subscription_cancelled', 'subscription_past_due', 'payment_failed'];
  const languages = ['en', 'es', 'fr', 'ht', 'ar'];
  test.each(languages.flatMap((lang) => types.map((type) => [lang, type])))('%s %s delivers matching catalog copy', async (lang, type) => {
    const legacy = require(`../../client/src/locales/${lang}.json`).reviewLifecycleNotifications[type];
    const namespaced = require(`../../client/src/i18n/locales/${lang}/common.json`).reviewLifecycleNotifications[type];
    expect(namespaced).toEqual(legacy);
    expect(require('../utils/i18n').tNotif(type, lang)).toEqual(legacy);
    db.query.mockImplementation(async (sql) => {
      if (/SELECT np\.\*/.test(sql)) return { rows: [{ ...prefs, email: 'synthetic@example.invalid', preferred_language: lang }] };
      if (/INSERT INTO notifications/.test(sql)) return { rows: [{ id: 'lifecycle-notice' }] };
      return { rows: [] };
    });
    expect(await sendNotification({ userId: 'customer', type, action_url: '/support', idempotencyKey: `synthetic:${lang}:${type}` }))
      .toMatchObject({ success: true });
    const insert = db.query.mock.calls.find(([sql]) => /INSERT INTO notifications/.test(sql));
    expect(insert[1][2]).toBe(legacy.title); expect(insert[1][3]).toBe(legacy.body);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ subject: legacy.title, idempotencyKey: `synthetic:${lang}:${type}` }));
    if (lang === 'ar') expect(sendEmail.mock.calls[0][0].html).toMatch(/dir="rtl"/);
  });
});

describe('W11 warranty and job-start delivery', () => {
  const types = ['warranty_claim_filed', 'warranty_claim_updated', 'job_started'];
  test.each(['en', 'es', 'fr', 'ht', 'ar'].flatMap(lang => types.map(type => [lang, type])))('%s %s uses actual localized notification and email', async (lang, type) => {
    const legacy = require(`../../client/src/locales/${lang}.json`).reviewW11Notifications[type];
    expect(require(`../../client/src/i18n/locales/${lang}/common.json`).reviewW11Notifications[type]).toEqual(legacy);
    expect(require('../utils/i18n').tNotif(type, lang)).toEqual(legacy);
    db.query.mockImplementation(async sql => {
      if (/SELECT np\.\*/.test(sql)) return { rows: [{ ...prefs, email: 'synthetic@example.invalid', preferred_language: lang }] };
      if (/INSERT INTO notifications/.test(sql)) return { rows: [{ id: 'w11-notice' }] };
      return { rows: [] };
    });
    const key = `w11-fixture:${lang}:${type}`;
    expect(await sendNotification({ userId: 'participant', type, action_url: '/agreements/synthetic', idempotencyKey: key })).toMatchObject({ success: true });
    const insert = db.query.mock.calls.find(([sql]) => /INSERT INTO notifications/.test(sql));
    expect(insert[1][2]).toBe(legacy.title);
    expect(insert[1][3]).toBe(legacy.body);
    expect(insert[1][6]).toBe(key);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ subject: legacy.title, idempotencyKey: key }));
    expect(sendEmail.mock.calls[0][0].html).toContain(legacy.body);
    if (lang === 'ar') expect(sendEmail.mock.calls[0][0].html).toContain('dir="rtl"');
  });
  test.each(types)('%s respects disabled email preferences', async type => {
    db.query.mockResolvedValueOnce({ rows: [{ ...prefs, email: 'synthetic@example.invalid', email_notifications: false }] })
      .mockResolvedValueOnce({ rows: [{ id: 'w11-optout-notice' }] });
    expect(await sendNotification({ userId: 'participant', type, idempotencyKey: `w11-optout:${type}` })).toMatchObject({ success: true });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe('cash-out settlement email (notifications audit item 20)', () => {
  test.each([
    ['credit_cashout_paid', 'Your cash-out was paid'],
    ['credit_cashout_failed', 'Your cash-out failed'],
  ])('%s reaches email', async (type, title) => {
    db.query
      .mockResolvedValueOnce({ rows: [{ ...prefs, email: 'helper@example.invalid' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'cashout-notice' }] });
    const result = await sendNotification({
      userId: 'helper-1', type, title, body: 'Cash-out of $25.00 settled.',
      action_url: '/wallet', idempotencyKey: `credit-cashout:test:${type}`,
    });
    expect(result.success).toBe(true);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      subject: title, idempotencyKey: `credit-cashout:test:${type}`,
    }));
    expect(db.query.mock.calls.some(([sql]) => sql.includes('SET is_email_sent = true'))).toBe(true);
  });
});

describe('W11 Learn review alert delivery', () => {
  const types = ['learn_video_review_received', 'learn_video_review_overdue'];
  test.each(['en', 'es', 'fr', 'ht', 'ar'].flatMap(lang => types.map(type => [lang, type])))(
    '%s %s uses actual localized notification and email', async (lang, type) => {
      const catalog = require(`../../client/src/locales/${lang}.json`).reviewW11Notifications;
      expect(require(`../../client/src/i18n/locales/${lang}/common.json`).reviewW11Notifications).toEqual(catalog);
      const template = require('../utils/i18n').tNotif(type, lang);
      expect(template).toEqual(catalog[type]);
      db.query.mockImplementation(async sql => {
        if (/SELECT np\.\*/.test(sql)) return { rows: [{ ...prefs, email: 'synthetic@example.invalid', preferred_language: lang }] };
        if (/INSERT INTO notifications/.test(sql)) return { rows: [{ id: 'w11-learn-notice' }] };
        return { rows: [] };
      });
      const key = `w11-learn:${lang}:${type}`;
      expect(await sendNotification({ userId: 'reviewer', type, action_url: '/admin/learn/submissions', idempotencyKey: key })).toMatchObject({ success: true });
      const insert = db.query.mock.calls.find(([sql]) => /INSERT INTO notifications/.test(sql));
      expect(insert[1][2]).toBe(template.title);
      expect(insert[1][3]).toBe(template.body);
      expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ subject: template.title, idempotencyKey: key }));
      if (lang === 'ar') expect(sendEmail.mock.calls[0][0].html).toContain('dir="rtl"');
    },
  );
});

// G15-B4 (D-905): the shipped and delayed notices email the buyer with
// the localized title and the View Order button, instead of staying
// in-app only like the accept/decline siblings never did.
describe('G15-B4 supplier shipped/delayed email delivery', () => {
  test.each(['supplier_order_shipped', 'supplier_order_delayed'])(
    '%s emails the buyer with the localized title and View Order button',
    async (type) => {
      db.query.mockImplementation(async (sql) => {
        if (/SELECT np\.\*/.test(sql)) return { rows: [{ ...prefs, email: 'synthetic@example.invalid', preferred_language: 'en' }] };
        if (/INSERT INTO notifications/.test(sql)) return { rows: [{ id: 'b4-notice' }] };
        return { rows: [] };
      });
      const key = `synthetic:b4:${type}`;
      const result = await sendNotification({
        userId: 'customer',
        type,
        data: { order_id: 42, params: { orderId: 42 } },
        action_url: '/marketplace/orders/42',
        idempotencyKey: key,
      });
      expect(result).toMatchObject({ success: true });
      const { tNotif, tNotifEmail } = require('../utils/i18n');
      const copy = tNotif(type, 'en', { orderId: 42 });
      expect(copy.title).toBeTruthy();
      expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ subject: copy.title, idempotencyKey: key }));
      expect(sendEmail.mock.calls[0][0].html).toContain('View Order');
      expect(tNotifEmail(type, 'en').buttonText).toBe('View Order');
    }
  );
});

// G15-B3 (D-906): the ship-back notice emails the supplier (dashboard
// button) and the stale-approval reminder emails the buyer (View Order
// button), through the same allow-list the B4 types joined.
describe('G15-B3 return ship-back and reminder email delivery', () => {
  test.each([
    ['supplier_return_shipped_back', 'supplier', '/affiliate', 'View Affiliate Dashboard'],
    ['supplier_return_ship_reminder', 'customer', '/marketplace/orders/42', 'View Order'],
  ])(
    '%s emails with the localized title and %s button',
    async (type, userId, actionUrl, buttonText) => {
      db.query.mockImplementation(async (sql) => {
        if (/SELECT np\.\*/.test(sql)) return { rows: [{ ...prefs, email: 'synthetic@example.invalid', preferred_language: 'en' }] };
        if (/INSERT INTO notifications/.test(sql)) return { rows: [{ id: 'b3-notice' }] };
        return { rows: [] };
      });
      const key = `synthetic:b3:${type}`;
      const result = await sendNotification({
        userId,
        type,
        data: { order_id: 42, params: { orderId: 42 } },
        action_url: actionUrl,
        idempotencyKey: key,
      });
      expect(result).toMatchObject({ success: true });
      const { tNotif, tNotifEmail } = require('../utils/i18n');
      const copy = tNotif(type, 'en', { orderId: 42 });
      expect(copy.title).toBeTruthy();
      expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ subject: copy.title, idempotencyKey: key }));
      expect(sendEmail.mock.calls[0][0].html).toContain(buttonText);
      expect(tNotifEmail(type, 'en').buttonText).toBe(buttonText);
    }
  );
});

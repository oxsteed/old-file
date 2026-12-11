'use strict';

// Email-leg verification for the new shared-path notice types (items 53/54):
// each type must be in notificationService emailTypes so the in-app row is
// not the only leg. The in-app leg is covered by the per-surface tests;
// this file pins the email leg through the real sendNotification.

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/socketService', () => ({ broadcastToUser: jest.fn() }));
jest.mock('../services/webPushService', () => ({
  isConfigured: jest.fn().mockReturnValue(false),
  sendToUser: jest.fn(),
}));
jest.mock('../services/mobilePushService', () => ({
  isConfigured: jest.fn().mockReturnValue(false),
  sendToUser: jest.fn(),
}));

const db = require('../db');
const { sendEmail } = require('../utils/email');
const { sendNotification } = require('../services/notificationService');

const BASE_PREFS = {
  email: 'user@example.com',
  first_name: 'A',
  is_banned: false,
  preferred_language: 'en',
  push_notifications: true,
  quiet_hours_enabled: false,
};

function mockPrefs(prefs = {}) {
  db.query.mockReset();
  db.query.mockResolvedValue({ rows: [], rowCount: 0 });
  db.query
    .mockResolvedValueOnce({ rows: [{ ...BASE_PREFS, ...prefs }] })
    .mockResolvedValueOnce({ rows: [{ id: 'n1', is_push_sent: false, is_email_sent: false }] });
}

beforeEach(() => {
  jest.clearAllMocks();
  sendEmail.mockResolvedValue({ success: true });
});

test('consulting_session_scheduled reaches email (item 53)', async () => {
  mockPrefs();
  const result = await sendNotification({
    userId: 'consultant-1',
    type: 'consulting_session_scheduled',
    data: { session_id: 1, scheduled_session_id: 99 },
    action_url: '/consulting/contractor-dashboard',
    emailChannel: true,
    inAppChannel: false,
    pushChannel: false,
    idempotencyKey: 'consulting-session-scheduled:1',
  });
  expect(result.success).toBe(true);
  expect(sendEmail).toHaveBeenCalledTimes(1);
});

test.each(['affiliate_payout_processed', 'affiliate_payout_voided'])(
  '%s reaches email (item 54)',
  async (type) => {
    mockPrefs();
    const result = await sendNotification({
      userId: 'owner-1',
      type,
      data: { payout_id: 7, params: { payoutId: 7, voidedCount: 1 } },
      action_url: '/affiliate',
      emailChannel: true,
      inAppChannel: false,
      pushChannel: false,
      idempotencyKey: `email-leg:${type}:7`,
    });
    expect(result.success).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  },
);

// N15 (D-744): the five Invest money-event types reach email — they are
// in emailTypes as non-transactional, so the mail fires only when the
// recipient's email toggles allow it (mocked prefs allow it here).
test.each([
  'invest_distribution_paid',
  'invest_proceeds_released',
  'invest_raise_closed',
  'invest_commitment_excluded',
  'invest_amendment_reconfirmation_requested',
])('%s reaches email (N15)', async (type) => {
  mockPrefs();
  const result = await sendNotification({
    userId: 'investor-1',
    type,
    body: 'Caller specifics here.',
    data: { opportunityId: 'opp-1' },
    action_url: '/invest/my-investments',
    emailChannel: true,
    inAppChannel: false,
    pushChannel: false,
    idempotencyKey: `email-leg:${type}:1`,
  });
  expect(result.success).toBe(true);
  expect(sendEmail).toHaveBeenCalledTimes(1);
});

// ADMIN-A3 (D-1969): super_admin_lifecycle is transactional email, so it
// reaches an offline super-admin even with email toggles off and a global
// unsubscribe (D-1028 in-app + email rule).
test('super_admin_lifecycle reaches email despite opt-outs (ADMIN-A3)', async () => {
  mockPrefs({ email_notifications: false, unsubscribe_all: true, email_frequency: 'off' });
  const result = await sendNotification({
    userId: 'super-admin-2',
    type: 'super_admin_lifecycle',
    title: 'Admin account change',
    body: 'target@example.com was created as a super admin by maker@example.com.',
    data: { event: 'super_admin_created' },
    action_url: '/admin/super/admin-accounts',
    pushChannel: false,
  });
  expect(result.success).toBe(true);
  expect(sendEmail).toHaveBeenCalledTimes(1);
});

'use strict';

// G18-B8 (D-1957): ordinary grant create/revoke notifies the affected
// admin in-app + email (sendNotification delivers both), best-effort.

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn() }));
jest.mock('../utils/logger', () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn() }));

const db = require('../db');
const { sendNotification } = require('../services/notificationService');
const ctrl = require('../controllers/adminPermissionController');
const { notifyGrantChange } = require('../services/adminGrantNotifications');

function makeRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

const future = () => new Date(Date.now() + 7 * 86400000).toISOString();

beforeEach(() => {
  db.query.mockReset();
  sendNotification.mockReset();
  sendNotification.mockResolvedValue({ success: true });
});

describe('G18-B8 grant change notices', () => {
  test('createGrant notifies the grantee with permissions and expiry', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 9, role: 'admin', email: 'a@example.test' }] })
      .mockResolvedValueOnce({ rows: [{ id: 42, permissions: ['manage_support'] }] });
    const res = makeRes();
    await ctrl.createGrant(
      { user: { id: 1 }, body: { grantee_id: 9, permissions: ['manage_support'], expires_at: future() } },
      res
    );
    expect(res.statusCode).toBe(201);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: 9,
      type: 'admin_permission_grant_created',
      data: expect.objectContaining({ event: 'created', grantId: 42, permissions: ['manage_support'] }),
    }));
    expect(sendNotification.mock.calls[0][0].body).toContain('manage_support');
  });

  test('revokeGrant notifies the grantee', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 42, grantee_id: 9, grantee_email: 'a@example.test', permissions: ['manage_support'], expires_at: future(), revoked_at: null }] })
      .mockResolvedValueOnce({ rows: [] });
    const res = makeRes();
    await ctrl.revokeGrant({ user: { id: 1 }, params: { id: '42' } }, res);
    expect(res.body).toEqual({ message: 'Grant revoked.' });
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: 9,
      type: 'admin_permission_grant_revoked',
      data: expect.objectContaining({ event: 'revoked', grantId: 42 }),
    }));
  });

  test('a notification failure never fails the grant change', async () => {
    sendNotification.mockRejectedValue(new Error('resend down'));
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 9, role: 'admin', email: 'a@example.test' }] })
      .mockResolvedValueOnce({ rows: [{ id: 43, permissions: ['manage_support'] }] });
    const res = makeRes();
    await ctrl.createGrant(
      { user: { id: 1 }, body: { grantee_id: 9, permissions: ['manage_support'], expires_at: future() } },
      res
    );
    expect(res.statusCode).toBe(201);
    expect(res.body.grant.id).toBe(43);
  });

  test('notifyGrantChange rejects unknown events without sending', async () => {
    await expect(notifyGrantChange({ event: 'expired', granteeId: 9 }))
      .resolves.toMatchObject({ notified: 0 });
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test('both notice types are cataloged with localized titles', () => {
    const { NOTIFICATION_TYPES } = require('../utils/notificationTypeCatalog');
    const types = NOTIFICATION_TYPES.map((entry) => entry.type);
    expect(types).toContain('admin_permission_grant_created');
    expect(types).toContain('admin_permission_grant_revoked');
    const { tNotif } = require('../utils/i18n');
    for (const type of ['admin_permission_grant_created', 'admin_permission_grant_revoked']) {
      for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
        expect(tNotif(type, lang).title).toBeTruthy();
      }
    }
  });
});

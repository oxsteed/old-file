'use strict';

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../utils/logger', () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn() }));

const db = require('../db');
const { logAdminAction } = require('../services/auditService');
const ctrl = require('../controllers/adminPermissionController');

function makeRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

describe('AD-P2-11: staff role templates with short default expiry', () => {
  beforeEach(() => {
    db.query.mockReset();
    logAdminAction.mockClear();
  });

  test('every template only uses catalogued permissions and expires within 30 days', () => {
    const scopes = Object.keys(ctrl.PERMISSION_SCOPES);
    for (const [key, tpl] of Object.entries(ctrl.ROLE_TEMPLATES)) {
      expect(tpl.permissions.length).toBeGreaterThan(0);
      for (const p of tpl.permissions) expect(scopes).toContain(p);
      expect(tpl.defaultExpiryDays).toBeGreaterThan(0);
      expect(tpl.defaultExpiryDays).toBeLessThanOrEqual(30);
      expect(key).toMatch(/^[a-z_]+$/);
    }
  });

  test('getScopes publishes the templates', () => {
    const res = makeRes();
    ctrl.getScopes({}, res);
    expect(res.body.templates.map((t) => t.key)).toEqual(Object.keys(ctrl.ROLE_TEMPLATES));
    expect(res.body.scopes.length).toBeGreaterThan(5);
  });

  test('a template grant with no expiry gets the template default and an audit marker', async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: 9, role: 'admin', email: 'a@example.test' }] })
      .mockResolvedValueOnce({ rows: [{ id: 1, permissions: [] }] });
    const res = makeRes();
    const before = Date.now();
    await ctrl.createGrant({ user: { id: 1 }, body: { grantee_id: 9, template: 'operations_dispatcher' } }, res);
    expect(res.statusCode).toBe(201);
    const insertArgs = db.query.mock.calls[1][1];
    expect(JSON.parse(insertArgs[2])).toEqual(ctrl.ROLE_TEMPLATES.operations_dispatcher.permissions);
    const expiresMs = insertArgs[3].getTime() - before;
    expect(expiresMs).toBeGreaterThan(6.9 * 86400000);
    expect(expiresMs).toBeLessThan(7.1 * 86400000);
    expect(logAdminAction.mock.calls[0][0].description).toContain('template operations_dispatcher');
  });

  test('unknown template is rejected and inherited keys are not templates', async () => {
    for (const template of ['nope', 'constructor', '__proto__']) {
      const res = makeRes();
      await ctrl.createGrant({ user: { id: 1 }, body: { grantee_id: 9, template } }, res);
      expect(res.statusCode).toBe(400);
    }
    expect(db.query).not.toHaveBeenCalled();
  });

  test('a grant still needs an expiry when no template is chosen', async () => {
    const res = makeRes();
    await ctrl.createGrant({ user: { id: 1 }, body: { grantee_id: 9, permissions: ['manage_support'] } }, res);
    expect(res.statusCode).toBe(400);
  });
});

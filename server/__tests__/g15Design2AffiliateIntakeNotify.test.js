'use strict';

/**
 * G15-N3/N4/N5 (2026-12-13 design2 slice A):
 *  N3: supplier-order escalation notified manage_operations holders,
 *      but the queue resolves only for super_admin / manage_financials.
 *      The notice must go to the resolvers.
 *  N4: correction-request and statement-dispute intake notified no
 *      admin at all; both must notify the same resolver audience.
 *  N5: unique-index races (23505) on enroll / referral-link create /
 *      rename answered 500; they must answer the 409 the pre-check
 *      returns (G15-A10 precedent).
 */

const { mockQuery, resetMocks } = require('./setup');

jest.mock('stripe', () => () => ({ transfers: { create: jest.fn() } }));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue({}) }));
jest.mock('../services/sanctionsScreeningService', () => ({
  assertSanctionsClear: jest.fn().mockResolvedValue({ cleared: true }),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../services/adminGrantFanout', () => ({
  listAdminsWithGlobalGrant: jest.fn(),
}));
jest.mock('../services/affiliateSupplierOrders', () => ({
  SUPPLIER_ORDER_STATUSES: [],
  ESCALATION_REASONS: new Set(['other']),
  listSupplierOrders: jest.fn(),
  getSupplierOrderDetail: jest.fn(),
  decideSupplierOrder: jest.fn(),
  shipSupplierOrder: jest.fn(),
  fulfillSupplierOrderLines: jest.fn(),
  raiseSupplierOrderDelay: jest.fn(),
  resolveSupplierOrderDelay: jest.fn(),
  raiseSupplierOrderEscalation: jest.fn(),
  listSupplierOrderEscalations: jest.fn(),
  listAdminSupplierOrderEscalations: jest.fn(),
  serializeEscalation: (row) => row,
}));

const { sendNotification } = require('../services/notificationService');
const { listAdminsWithGlobalGrant } = require('../services/adminGrantFanout');
const supplierOrders = require('../services/affiliateSupplierOrders');
const controller = require('../controllers/affiliatePayoutsController');

const ADMINS = [
  { id: 'super-1', role: 'super_admin' },
  { id: 'fin-mgr', role: 'admin' },
  { id: 'fin-view', role: 'admin' },
  { id: 'ops-mgr', role: 'admin' },
];
const GRANTS = {
  'fin-mgr': ['manage_financials'],
  'fin-view': ['view_financials'],
  'ops-mgr': ['manage_operations'],
};

function route(handlers) {
  mockQuery.mockImplementation(async (sql, params) => {
    const text = String(sql);
    for (const [pattern, value] of handlers) {
      if (pattern.test(text)) {
        if (value instanceof Error) throw value;
        return typeof value === 'function' ? value(params) : value;
      }
    }
    return { rows: [] };
  });
}

const adminRows = [/FROM users\s+WHERE role IN/, { rows: ADMINS }];
const ownedProgram = [/FROM affiliate_programs WHERE id = \$1 AND helper_id = \$2/,
  { rows: [{ id: 9, helper_id: 'owner-1', program_type: 'custom', status: 'active' }] }];

function makeRes() {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

function notifiedUserIds() {
  return sendNotification.mock.calls.map(([arg]) => arg.userId).sort();
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  sendNotification.mockResolvedValue({ success: true });
  // The fan-out helper resolves super_admin + manage_financials in SQL;
  // here it returns exactly that audience from the fixture grants.
  listAdminsWithGlobalGrant.mockImplementation(async (permission) => (
    ADMINS.filter((a) => a.role === 'super_admin' || (GRANTS[a.id] || []).includes(permission))
  ));
});

test('N3: escalation notifies resolvers (super + manage_financials), not manage_operations/view-only', async () => {
  route([ownedProgram, adminRows]);
  supplierOrders.raiseSupplierOrderEscalation.mockResolvedValue({ id: 55, order_id: 77 });
  const res = makeRes();
  await controller.createSupplierOrderEscalation({
    user: { id: 'owner-1' },
    params: { programId: 9, orderId: 77 },
    body: { reason: 'other', description: 'stuck' },
  }, res);
  expect(res.json).toHaveBeenCalledWith({ success: true, data: { id: 55, order_id: 77 } });
  expect(notifiedUserIds()).toEqual(['fin-mgr', 'super-1']);
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
    type: 'supplier_order_escalated',
    action_url: '/admin/super/affiliate-queues',
  }));
});

test('N4: correction-request intake notifies the resolver audience', async () => {
  route([
    ownedProgram,
    [/FROM affiliate_referral_attributions\s+WHERE id = \$1/, { rows: [{ id: 31, referral_link_id: 4 }] }],
    [/FROM affiliate_referral_correction_requests\s+WHERE attribution_id/, { rows: [] }],
    [/INSERT INTO affiliate_referral_correction_requests/, {
      rows: [{
        id: 61, attribution_id: 31, affiliate_program_id: 9, requested_by: 'owner-1',
        requested_action: 'reverse', target_link_id: null, previous_link_id: 4,
        reason: 'wrong link', status: 'pending',
      }],
    }],
    adminRows,
  ]);
  const res = makeRes();
  await controller.createCorrectionRequest({
    user: { id: 'owner-1' },
    params: { programId: 9, attributionId: 31 },
    body: { requestedAction: 'reverse', reason: 'wrong link' },
  }, res);
  expect(res.status).toHaveBeenCalledWith(201);
  expect(notifiedUserIds()).toEqual(['fin-mgr', 'super-1']);
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
    type: 'affiliate_correction_request_created',
    action_url: '/admin/super/affiliate-queues',
    idempotencyKey: expect.stringContaining('61'),
  }));
});

test('N4: statement-dispute intake notifies the resolver audience', async () => {
  route([
    ownedProgram,
    [/FROM affiliate_payouts WHERE id = \$1 AND affiliate_program_id/, { rows: [{ id: 88 }] }],
    [/FROM affiliate_statement_disputes\s+WHERE payout_id/, { rows: [] }],
    [/INSERT INTO affiliate_statement_disputes/, {
      rows: [{
        id: 71, affiliate_program_id: 9, payout_id: 88, raised_by: 'owner-1',
        reason: 'wrong_total', description: 'short', status: 'open',
      }],
    }],
    adminRows,
  ]);
  const res = makeRes();
  await controller.createStatementDispute({
    user: { id: 'owner-1' },
    params: { programId: 9, payoutId: 88 },
    body: { reason: 'wrong_total', description: 'short' },
  }, res);
  expect(res.status).toHaveBeenCalledWith(201);
  expect(notifiedUserIds()).toEqual(['fin-mgr', 'super-1']);
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
    type: 'affiliate_statement_dispute_created',
    action_url: '/admin/super/affiliate-queues',
    idempotencyKey: expect.stringContaining('71'),
  }));
});

test('N4: a notify failure never fails correction intake', async () => {
  route([
    ownedProgram,
    [/FROM affiliate_referral_attributions\s+WHERE id = \$1/, { rows: [{ id: 31, referral_link_id: 4 }] }],
    [/FROM affiliate_referral_correction_requests\s+WHERE attribution_id/, { rows: [] }],
    [/INSERT INTO affiliate_referral_correction_requests/, {
      rows: [{
        id: 62, attribution_id: 31, affiliate_program_id: 9, requested_by: 'owner-1',
        requested_action: 'reverse', target_link_id: null, previous_link_id: 4,
        reason: 'wrong link', status: 'pending',
      }],
    }],
    [/FROM users\s+WHERE role IN/, new Error('db down')],
  ]);
  const res = makeRes();
  await controller.createCorrectionRequest({
    user: { id: 'owner-1' },
    params: { programId: 9, attributionId: 31 },
    body: { requestedAction: 'reverse', reason: 'wrong link' },
  }, res);
  expect(res.status).toHaveBeenCalledWith(201);
});

function uniqueViolation(constraint) {
  const err = new Error('duplicate key value violates unique constraint');
  err.code = '23505';
  err.constraint = constraint;
  return err;
}

test('N5: enroll race (23505 on helper+type) answers 409, not 500', async () => {
  route([
    [/FROM affiliate_program_rate_configs/, { rows: [{ commission_rate: '5.00' }] }],
    [/FROM affiliate_programs WHERE helper_id = \$1 AND program_type/, { rows: [] }],
    [/INSERT INTO affiliate_programs/, uniqueViolation('affiliate_programs_helper_id_program_type_key')],
  ]);
  const res = makeRes();
  await controller.createAffiliateProgram({
    user: { id: 'owner-1' },
    body: {
      program_type: 'custom', termsAccepted: true, termsVersion: '2026-11-28',
    },
  }, res);
  expect(res.status).toHaveBeenCalledWith(409);
});

test('N5: referral-link create label race answers 409 without burning code retries', async () => {
  let insertAttempts = 0;
  route([
    ownedProgram,
    [/SELECT id FROM affiliate_referral_links/, { rows: [] }],
    [/INSERT INTO affiliate_referral_links/, () => {
      insertAttempts += 1;
      throw uniqueViolation('affiliate_referral_links_affiliate_program_id_label_key');
    }],
  ]);
  const res = makeRes();
  await controller.createReferralLink({
    user: { id: 'owner-1' },
    params: { programId: 9 },
    body: { label: 'Spring push' },
  }, res);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(insertAttempts).toBe(1);
});

test('N5: referral-link rename label race answers 409, not 500', async () => {
  route([
    ownedProgram,
    [/FROM affiliate_referral_links\s+WHERE id = \$1 AND affiliate_program_id/, { rows: [{ id: 4, label: 'Old' }] }],
    [/SELECT id FROM affiliate_referral_links/, { rows: [] }],
    [/UPDATE affiliate_referral_links\s+SET label/, uniqueViolation('affiliate_referral_links_affiliate_program_id_label_key')],
  ]);
  const res = makeRes();
  await controller.renameReferralLink({
    user: { id: 'owner-1' },
    params: { programId: 9, linkId: 4 },
    body: { label: 'Spring push' },
  }, res);
  expect(res.status).toHaveBeenCalledWith(409);
});

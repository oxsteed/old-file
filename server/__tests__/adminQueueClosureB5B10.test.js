'use strict';

// ADMIN-B5/B6/B7/B8/B9/B10 (2026-12-11 admin slice B): legacy close
// routes pass the queue closure gates, booking context is region and
// case scoped, queue oversight is scoped per queue, and the region
// seam that 503'd global non-super admins is fixed.

const { mockQuery, resetMocks } = require('./setup');
const queueClosure = require('../services/queueClosure');
const queueClosureController = require('../controllers/queueClosureController');
const supportController = require('../controllers/supportController');
const { transitionAdminComplianceCase } = require('../controllers/oxsteedCreditController');
const { resolveScope, ScopeUnavailableError } = require('../utils/scopeFilter');
const { sendEmail } = require('../utils/email');

const OWNER_ID = '00000000-0000-4000-8000-000000000a01';
const OTHER_ID = '00000000-0000-4000-8000-000000000a02';
const CUSTOMER_ID = '00000000-0000-4000-8000-000000000a03';
const TICKET_ID = '00000000-0000-4000-8000-000000000a04';
const CASE_ID = '00000000-0000-4000-8000-000000000a05';
const BOOKING_ID = '00000000-0000-4000-8000-000000000a06';
const CONVERSATION_ID = '00000000-0000-4000-8000-000000000a07';
const REGION_US = {
  id: 7, name: 'US', boundary_definition: { type: 'country_only', countries: ['US'] },
};

beforeEach(() => {
  resetMocks();
  sendEmail.mockClear();
  mockQuery.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
});

function resDouble() {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}

function supportRow(overrides = {}) {
  return {
    id: TICKET_ID, ticket_number: 42, subject: 'Help', status: 'in_progress',
    category: 'general', user_id: CUSTOMER_ID, assigned_to: OWNER_ID,
    email: 'customer@example.com', metadata: {},
    linked_dispute_id: null, linked_dispute_status: null,
    linked_dispute_resolution: null, linked_dispute_refund: null,
    ...overrides,
  };
}

function complianceRow(overrides = {}) {
  return {
    id: CASE_ID, case_type: 'sanctions_hit', subject_type: 'customer',
    subject_id: CUSTOMER_ID, severity: 'high', status: 'investigating',
    assigned_to: OWNER_ID, evidence: { notification_reference: 'notice-1' },
    resolution_note: null,
    ...overrides,
  };
}

// Stateful ticket mock shared by the checklist, the lifecycle
// transition, and the metadata stamp.
function mockTicketDb(initial = {}) {
  const state = { row: supportRow(initial), stampParams: null };
  mockQuery.mockImplementation(async (sql, params) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return { rows: [] };
    if (/SELECT id, user_id FROM support_tickets/.test(sql)) {
      return { rows: [{ id: state.row.id, user_id: state.row.user_id }] };
    }
    if (/FROM support_tickets t/.test(sql)) return { rows: [state.row] };
    if (/UPDATE support_tickets SET status/.test(sql)) {
      state.row = { ...state.row, status: params[1] };
      return { rows: [state.row] };
    }
    if (/INSERT INTO support_ticket_events/.test(sql)) {
      return { rows: [{ id: `evt-${params[4]}` }] };
    }
    if (/UPDATE support_tickets\s+SET metadata/.test(sql)) {
      state.stampParams = params;
      return { rows: [] };
    }
    return { rows: [] };
  });
  return state;
}

describe('region seam: resolveScope null sentinel', () => {
  test('loader null sentinel (global grant) resolves global for a non-super admin', () => {
    expect(resolveScope({ isSuper: false, assigned_regions: null })).toEqual({ type: 'global' });
  });

  test('never-loaded scope still fails closed', () => {
    expect(() => resolveScope({ isSuper: false })).toThrow(ScopeUnavailableError);
  });

  test('scope lookup failure still fails closed even with the sentinel', () => {
    expect(() => resolveScope({
      isSuper: false, assigned_regions: null, region_scope_unavailable: true,
    })).toThrow(ScopeUnavailableError);
  });
});

describe('ADMIN-B5 support checklist root cause and category flags', () => {
  const checklistFor = (row, opts = {}) => queueClosure.getClosureChecklist(
    { query: jest.fn(async () => ({ rows: [] })) }, 'support', TICKET_ID,
    { row, closingNote: 'Fixed the thing for the customer.', ...opts }
  );

  test('root cause is required on every support close', async () => {
    const missing = await checklistFor(supportRow());
    expect(missing.missing).toContain('root_cause_noted');
    const unknown = await checklistFor(supportRow(), { rootCause: 'unknown' });
    expect(unknown.missing).toContain('root_cause_noted');
    const ok = await checklistFor(supportRow(), { rootCause: 'Stale cache entry' });
    expect(ok.missing).not.toContain('root_cause_noted');
    expect(ok.canClose).toBe(true);
  });

  test('stored root cause in metadata satisfies the condition', async () => {
    const ok = await checklistFor(supportRow({ metadata: { root_cause: 'Bad deploy flag' } }));
    expect(ok.canClose).toBe(true);
  });

  test('billing and dispute categories require a second person', async () => {
    for (const category of ['billing', 'dispute']) {
      const checklist = await checklistFor(supportRow({ category }), { rootCause: 'Double charge' });
      expect(checklist.secondPersonRequired).toBe(true);
    }
  });

  test('account and verification categories require a second person', async () => {
    for (const category of ['account', 'verification']) {
      const checklist = await checklistFor(supportRow({ category }), { rootCause: 'Locked out' });
      expect(checklist.secondPersonRequired).toBe(true);
    }
  });

  test('general category does not, metadata flags still do', async () => {
    const general = await checklistFor(supportRow(), { rootCause: 'Typo in the form' });
    expect(general.secondPersonRequired).toBe(false);
    const flagged = await checklistFor(
      supportRow({ metadata: { involves_sanctions: true } }), { rootCause: 'Screening hit' }
    );
    expect(flagged.secondPersonRequired).toBe(true);
  });
});

describe('ADMIN-B8 second person requires a named owner in every queue', () => {
  test('unassigned billing ticket cannot be closed by one admin', async () => {
    const client = { query: jest.fn(async () => ({ rows: [supportRow({ category: 'billing', assigned_to: null })] })) };
    await expect(queueClosure.closeQueueItem(client, 'support', TICKET_ID,
      { id: OTHER_ID, role: 'admin' },
      { closingNote: 'Refund issued to the customer.', rootCause: 'Double charge', moneyReference: 're_1' }
    )).rejects.toMatchObject({ status: 409, code: 'queue_closure_second_person_required' });
  });

  test('unassigned sanctions case cannot be closed by one super-admin', async () => {
    const client = { query: jest.fn(async () => ({ rows: [complianceRow({ assigned_to: null })] })) };
    await expect(queueClosure.closeQueueItem(client, 'compliance', CASE_ID,
      { id: OTHER_ID, role: 'super_admin' },
      { closingNote: 'Reviewed the hit and recorded the decision.', stepup: { challengeId: 'c1', code: '123456' } }
    )).rejects.toMatchObject({ status: 409, code: 'queue_closure_second_person_required' });
  });

  test('assigned billing ticket still refuses its owner and accepts another admin', async () => {
    mockTicketDb({ category: 'billing' });
    await expect(queueClosure.closeQueueItem(null, 'support', TICKET_ID,
      { id: OWNER_ID, role: 'admin' },
      { closingNote: 'Refund issued to the customer.', rootCause: 'Double charge', moneyReference: 're_1' }
    )).rejects.toMatchObject({ status: 409, code: 'queue_closure_second_person_required' });
    const closed = await queueClosure.closeQueueItem(null, 'support', TICKET_ID,
      { id: OTHER_ID, role: 'admin' },
      { closingNote: 'Refund issued to the customer.', rootCause: 'Double charge', moneyReference: 're_1' }
    );
    expect(closed.ticket.status).toBe('resolved');
    expect(closed.eventId).toBe('evt-resolved');
  });
});

describe('ADMIN-B10 compliance checklist is honest', () => {
  test('no hardcoded audit_record_exists condition', async () => {
    const checklist = await queueClosure.getClosureChecklist(
      { query: jest.fn() }, 'compliance', CASE_ID,
      { row: complianceRow(), closingNote: 'Reviewed and recorded.' }
    );
    expect(checklist.conditions.map((c) => c.key)).toEqual([
      'decision_recorded', 'customer_notified', 'money_block_resolved',
    ]);
    expect(checklist.canClose).toBe(true);
  });
});

describe('ADMIN-B5 support status route goes through the checklist', () => {
  const statusReq = (body) => ({
    user: { id: OTHER_ID, role: 'super_admin' }, isSuper: true,
    assigned_regions: null, params: { ticketId: TICKET_ID }, body, headers: {},
  });

  test('resolve without a closing note is refused before any transition', async () => {
    mockTicketDb();
    const res = resDouble(); const next = jest.fn();
    await supportController.updateStatus(statusReq({ status: 'resolved' }), res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      status: 400, code: 'validation_failed',
    }));
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE support_tickets SET status/.test(sql))).toBe(false);
  });

  test('resolve with note and root cause closes and keys the email to the event', async () => {
    const state = mockTicketDb();
    const res = resDouble(); const next = jest.fn();
    await supportController.updateStatus(statusReq({
      status: 'resolved',
      closingNote: 'Reset the account and confirmed with the customer.',
      rootCause: 'Expired session token',
    }), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.json.mock.calls[0][0].ticket.status).toBe('resolved');
    expect(state.stampParams).toContain('Expired session token');
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey: 'support-ticket-resolved:evt-resolved',
    }));
  });

  test('closed stays closed, including from open', async () => {
    mockTicketDb({ status: 'open' });
    const res = resDouble(); const next = jest.fn();
    await supportController.updateStatus(statusReq({
      status: 'closed',
      closingNote: 'Duplicate of the earlier ticket, merged there.',
      rootCause: 'Customer filed twice',
    }), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.json.mock.calls[0][0].ticket.status).toBe('closed');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('non-closing transitions are unchanged', async () => {
    mockTicketDb({ status: 'in_progress' });
    const res = resDouble(); const next = jest.fn();
    await supportController.updateStatus(statusReq({ status: 'waiting_user' }), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.json.mock.calls[0][0].ticket.status).toBe('waiting_user');
  });
});

describe('ADMIN-B7 compliance legacy resolve passes the queue gates', () => {
  const transitionReq = (user, body) => ({
    user, params: { id: CASE_ID }, body, headers: {}, ip: '127.0.0.1',
  });
  const stepupQueries = () => mockQuery.mock.calls
    .some(([sql]) => /oxsteed_credit_stepup_challenges/.test(sql));

  test('non-super-admin resolve is refused before the step-up is touched', async () => {
    mockQuery.mockImplementation(async () => ({ rows: [complianceRow()] }));
    const res = resDouble(); const next = jest.fn();
    await transitionAdminComplianceCase(transitionReq(
      { id: OTHER_ID, role: 'admin' },
      { toStatus: 'resolved', reason: 'Reviewed the hit and recorded the decision.', stepupChallengeId: 'c1', stepupCode: '123456' }
    ), res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      status: 403, code: 'queue_closure_super_admin_required',
    }));
    expect(stepupQueries()).toBe(false);
  });

  test('assignedTo at resolve time is refused', async () => {
    const res = resDouble(); const next = jest.fn();
    await transitionAdminComplianceCase(transitionReq(
      { id: OTHER_ID, role: 'super_admin' },
      { toStatus: 'resolved', reason: 'Reviewed the hit and recorded the decision.', assignedTo: OWNER_ID }
    ), res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      status: 400, code: 'credit_case_assigned_to_not_allowed_on_resolve',
    }));
  });

  test('case owner cannot resolve their own sanctions case; step-up untouched', async () => {
    mockQuery.mockImplementation(async () => ({ rows: [complianceRow()] }));
    const res = resDouble(); const next = jest.fn();
    await transitionAdminComplianceCase(transitionReq(
      { id: OWNER_ID, role: 'super_admin' },
      { toStatus: 'resolved', reason: 'Reviewed the hit and recorded the decision.', stepupChallengeId: 'c1', stepupCode: '123456' }
    ), res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      status: 409, code: 'queue_closure_second_person_required',
    }));
    expect(stepupQueries()).toBe(false);
  });

  test('checklist failure is named before the step-up is touched', async () => {
    mockQuery.mockImplementation(async () => ({
      rows: [complianceRow({ evidence: {} })],
    }));
    const res = resDouble(); const next = jest.fn();
    await transitionAdminComplianceCase(transitionReq(
      { id: OTHER_ID, role: 'super_admin' },
      { toStatus: 'resolved', reason: 'Reviewed the hit and recorded the decision.', stepupChallengeId: 'c1', stepupCode: '123456' }
    ), res, next);
    const err = next.mock.calls[0][0];
    expect(err).toMatchObject({ status: 409, code: 'queue_closure_blocked' });
    expect(err.fields.missing).toContain('customer_notified');
    expect(stepupQueries()).toBe(false);
  });

  test('non-resolving transitions still require the step-up first', async () => {
    const res = resDouble(); const next = jest.fn();
    await transitionAdminComplianceCase(transitionReq(
      { id: OTHER_ID, role: 'admin' },
      { toStatus: 'investigating', reason: 'Opening the investigation now.' }
    ), res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      code: 'credit_stepup_challenge_required',
    }));
  });
});

describe('ADMIN-B9 queue oversight scoping and reassign eligibility', () => {
  function mockGrants({ grantRows = [], regionRows = [] } = {}) {
    mockQuery.mockImplementation(async (sql) => {
      if (/delegation_grants/.test(sql)) return { rows: grantRows };
      if (/JOIN admin_regions/.test(sql)) return { rows: regionRows };
      return { rows: [] };
    });
  }
  const scopeReq = (role = 'admin') => ({ user: { id: OTHER_ID, role } });

  test('support queue refuses an operations admin without manage_support', async () => {
    mockGrants();
    await expect(queueClosureController.resolveQueueScope(scopeReq(), 'support'))
      .rejects.toMatchObject({ status: 403, code: 'queue_scope_forbidden' });
  });

  test('support queue region-filters a regional manage_support grant', async () => {
    mockGrants({
      grantRows: [{ id: 1, region_id: 7, grant_source: 'direct' }],
      regionRows: [REGION_US],
    });
    const scope = await queueClosureController.resolveQueueScope(scopeReq(), 'support');
    expect(scope.type).toBe('regions');
    expect(scope.regionIds).toEqual([7]);
  });

  test('compliance queue is super or global manage_financials only', async () => {
    mockGrants({ grantRows: [{ id: 1, region_id: 7, grant_source: 'direct' }] });
    await expect(queueClosureController.resolveQueueScope(scopeReq(), 'compliance'))
      .rejects.toMatchObject({ status: 403, code: 'queue_scope_forbidden' });
    mockGrants({ grantRows: [{ id: 1, region_id: null, grant_source: 'direct' }] });
    await expect(queueClosureController.resolveQueueScope(scopeReq(), 'compliance'))
      .resolves.toEqual({ type: 'global' });
    await expect(queueClosureController.resolveQueueScope(scopeReq('super_admin'), 'compliance'))
      .resolves.toEqual({ type: 'global' });
  });

  test('incident queue requires global manage_operations', async () => {
    mockGrants();
    await expect(queueClosureController.resolveQueueScope(scopeReq(), 'incident'))
      .rejects.toMatchObject({ status: 403, code: 'queue_scope_forbidden' });
  });

  function reassignClient(ownerRow, { regionalGrant = false } = {}) {
    return {
      query: jest.fn(async (sql) => {
        if (/FROM admin_permission_grants/.test(sql)) return { rows: regionalGrant ? [{ '?column?': 1 }] : [] };
        if (/SELECT id, role, is_active FROM users/.test(sql)) return { rows: ownerRow ? [ownerRow] : [] };
        if (/SELECT assigned_to FROM/.test(sql)) return { rows: [{ assigned_to: OWNER_ID }] };
        if (/SELECT COALESCE\(commander_id/.test(sql)) return { rows: [{ owner: OWNER_ID }] };
        return { rows: [] };
      }),
    };
  }

  test('reassign refuses a non-admin owner', async () => {
    await expect(queueClosure.reassignQueueItem(
      reassignClient({ id: OTHER_ID, role: 'customer', is_active: true }),
      'support', TICKET_ID, { id: OWNER_ID, role: 'super_admin' },
      { toOwnerId: OTHER_ID, reason: 'Handing over' }
    )).rejects.toMatchObject({ status: 400, code: 'queue_owner_ineligible' });
  });

  test('reassign refuses an inactive admin and an admin without the queue grant', async () => {
    await expect(queueClosure.reassignQueueItem(
      reassignClient({ id: OTHER_ID, role: 'admin', is_active: false }),
      'support', TICKET_ID, { id: OWNER_ID, role: 'super_admin' },
      { toOwnerId: OTHER_ID, reason: 'Handing over' }
    )).rejects.toMatchObject({ code: 'queue_owner_ineligible' });
    mockGrants();
    await expect(queueClosure.reassignQueueItem(
      reassignClient({ id: OTHER_ID, role: 'admin', is_active: true }),
      'support', TICKET_ID, { id: OWNER_ID, role: 'super_admin' },
      { toOwnerId: OTHER_ID, reason: 'Handing over' }
    )).rejects.toMatchObject({ code: 'queue_owner_ineligible' });
  });

  test('reassign accepts a regional manage_support owner for support only', async () => {
    mockGrants({ grantRows: [{ id: 1, region_id: 7, grant_source: 'direct' }] });
    const ok = await queueClosure.reassignQueueItem(
      reassignClient({ id: OTHER_ID, role: 'admin', is_active: true }, { regionalGrant: true }),
      'support', TICKET_ID, { id: OWNER_ID, role: 'super_admin' },
      { toOwnerId: OTHER_ID, reason: 'Handing over' }
    );
    expect(ok.toOwnerId).toBe(OTHER_ID);
    await expect(queueClosure.reassignQueueItem(
      reassignClient({ id: OTHER_ID, role: 'admin', is_active: true }),
      'compliance', CASE_ID, { id: OWNER_ID, role: 'super_admin' },
      { toOwnerId: OTHER_ID, reason: 'Handing over' }
    )).rejects.toMatchObject({ code: 'queue_owner_ineligible' });
  });

  test('reassign accepts a super-admin owner without a grant', async () => {
    const ok = await queueClosure.reassignQueueItem(
      reassignClient({ id: OTHER_ID, role: 'super_admin', is_active: true }),
      'compliance', CASE_ID, { id: OWNER_ID, role: 'super_admin' },
      { toOwnerId: OTHER_ID, reason: 'Handing over' }
    );
    expect(ok.toOwnerId).toBe(OTHER_ID);
  });
});

describe('ADMIN-B6 booking context scope, case link, and audit', () => {
  const bookingRow = {
    id: BOOKING_ID, status: 'accepted', service_name: 'Cleaning',
    customer_id: CUSTOMER_ID, helper_id: null,
    recipient_name: 'Recip', recipient_phone: '555-0100',
    site_contact_name: 'Site', site_contact_phone: '555-0101',
    customer_first_name: 'C', customer_last_name: 'One', customer_email: 'c@example.com',
  };
  const toolRow = {
    id: 99, tool_id: 5, status: 'payment_confirmed', customer_id: CUSTOMER_ID,
    owner_id: OWNER_ID, tool_name: 'Saw', tool_category: 'tools',
    total_price: '75.00', renter_first_name: 'C', renter_last_name: 'One',
    renter_email: 'c@example.com', owner_first_name: 'O', owner_last_name: 'Two',
    owner_email: 'o@example.com',
  };

  function mockContextDb({ grantRows = [], anchorCountry = 'US', caseRows = [{ id: CONVERSATION_ID }], auditFails = false } = {}) {
    mockQuery.mockImplementation(async (sql) => {
      if (/delegation_grants/.test(sql)) return { rows: grantRows };
      if (/JOIN admin_regions/.test(sql)) return { rows: grantRows.some((g) => g.region_id != null) ? [REGION_US] : [] };
      if (/FROM support_agents sa/.test(sql)) return { rows: [{ id: 'agent-1', user_id: OTHER_ID }] };
      if (/FROM support_conversations sc/.test(sql)) return { rows: caseRows };
      if (/FROM booking_requests b/.test(sql)) return { rows: [bookingRow] };
      if (/FROM tool_rentals_bookings b/.test(sql)) return { rows: [toolRow] };
      if (/FROM users WHERE id/.test(sql)) {
        return { rows: [{ id: CUSTOMER_ID, country: anchorCountry, city: null, state: null, zip_code: null, latitude: null, longitude: null }] };
      }
      if (/INSERT INTO admin_audit_log/.test(sql)) {
        if (auditFails) throw new Error('audit down');
        return { rows: [] };
      }
      return { rows: [] };
    });
  }
  const auditActions = () => mockQuery.mock.calls
    .filter(([sql]) => /INSERT INTO admin_audit_log/.test(sql))
    .map(([, params]) => params.find((v) => typeof v === 'string' && v.includes('_viewed')));

  test('admin role without manage_support cannot shortcut through the support route', async () => {
    mockContextDb();
    const res = resDouble();
    await supportController.getSupportBooking({
      user: { id: OTHER_ID, role: 'admin' }, params: { bookingId: BOOKING_ID }, query: {}, headers: {},
    }, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json.mock.calls[0][0].code).toBe('support_grant_required');
    expect(mockQuery.mock.calls.some(([sql]) => /FROM booking_requests/.test(sql))).toBe(false);
  });

  test('regional admin reads only bookings whose customer is in region', async () => {
    const req = {
      user: { id: OTHER_ID, role: 'admin' }, isSuper: false,
      assigned_regions: [REGION_US], grantedPermission: 'manage_support',
      params: { bookingId: BOOKING_ID }, query: {}, headers: {},
    };
    mockContextDb({ anchorCountry: 'CA' });
    const denied = resDouble();
    await supportController.getSupportBooking(req, denied);
    expect(denied.status).toHaveBeenCalledWith(403);
    expect(denied.json.mock.calls[0][0].code).toBe('region_access_denied');
    expect(auditActions()).toEqual([]);

    mockContextDb({ anchorCountry: 'US' });
    const allowed = resDouble();
    await supportController.getSupportBooking(req, allowed);
    expect(allowed.json.mock.calls[0][0].booking.id).toBe(BOOKING_ID);
    expect(auditActions()).toContain('support_booking_viewed');
  });

  test('tool booking agent leg requires a linked case and audits the read', async () => {
    const base = {
      user: { id: OTHER_ID, role: 'customer' },
      params: { toolBookingId: '99' }, headers: {},
    };
    mockContextDb();
    const noCase = resDouble();
    await supportController.getSupportToolBooking({ ...base, query: {} }, noCase);
    expect(noCase.status).toHaveBeenCalledWith(403);
    expect(noCase.json.mock.calls[0][0].code).toBe('tool_booking_case_required');
    expect(mockQuery.mock.calls.some(([sql]) => /FROM tool_rentals_bookings/.test(sql))).toBe(false);

    const withCase = resDouble();
    await supportController.getSupportToolBooking(
      { ...base, query: { conversation_id: CONVERSATION_ID } }, withCase
    );
    expect(withCase.json.mock.calls[0][0].toolBooking.id).toBe(99);
    expect(auditActions()).toContain('support_tool_booking_viewed');
    const caseCall = mockQuery.mock.calls.find(([sql]) => /FROM support_conversations sc/.test(sql));
    expect(caseCall[0]).toContain("channel_metadata->>'tool_booking_id' = $2");
  });

  test('tool booking audit failure fails closed on the admin leg', async () => {
    mockContextDb({ auditFails: true });
    const res = resDouble();
    await supportController.getSupportToolBooking({
      user: { id: OTHER_ID, role: 'super_admin' }, isSuper: true,
      params: { toolBookingId: '99' }, query: {}, headers: {},
    }, res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('c@example.com');
  });
});

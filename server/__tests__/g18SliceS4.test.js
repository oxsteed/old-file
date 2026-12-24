'use strict';

// Group 18 slice S4 (2026-12-11): G18-A1/A2/A3/A4/A15/A16/A17.
// Mock/unit patterns only; no DB. Decisions D-1959..D-1962.

const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');

const mockSend = jest.fn().mockResolvedValue({ success: true });
jest.mock('../services/notificationService', () => ({ sendNotification: (...a) => mockSend(...a) }));
jest.mock('../middleware/adminAuth', () => ({
  hasGlobalGrant: jest.fn().mockResolvedValue(true),
}));
jest.mock('../utils/storage', () => ({
  uploadFile: jest.fn(),
  getSignedDownloadUrl: jest.fn().mockResolvedValue('https://cdn.example/x'),
  deleteFile: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/supportNotificationService', () => ({
  scheduleSupportMessageNotifications: jest.fn(),
  SUPPORT_STAFF_ALERT_LIMIT: 25,
}));

const { disputeViewSelect, presentDisputeRow, evidenceDeadlineFor } = require('../utils/disputeView');
const disputeController = require('../controllers/disputeController');
const supportController = require('../controllers/supportController');
const i18n = require('../utils/i18n');

const CLIENT_ID = '00000000-0000-4000-8000-0000000000c1';
const HELPER_ID = '00000000-0000-4000-8000-0000000000c2';
const ADMIN_ID = '00000000-0000-4000-8000-0000000000c3';
const AGENT_USER_ID = '00000000-0000-4000-8000-0000000000c4';
const BOOKING_ID = '00000000-0000-4000-8000-0000000000b1';
const CONVERSATION_ID = '00000000-0000-4000-8000-0000000000b2';
const JOB_ID = '00000000-0000-4000-8000-0000000000b3';
const REQUEST_ID = '00000000-0000-4000-8000-0000000000b4';

function resDouble() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
}
const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  mockSend.mockResolvedValue({ success: true });
});

describe('G18-A1 dispute internal notes and opener email stay staff-only', () => {
  test('party select nulls them, admin select keeps them', () => {
    const party = disputeViewSelect();
    expect(party).toContain('NULL AS opened_by_email');
    expect(party).toContain('NULL AS resolution_notes');
    expect(party).not.toContain('u_op.email AS opened_by_email');
    expect(party).not.toContain('d.admin_notes AS resolution_notes');
    const admin = disputeViewSelect({ admin: true });
    expect(admin).toContain('u_op.email AS opened_by_email');
    expect(admin).toContain('d.admin_notes AS resolution_notes');
  });

  test('presentDisputeRow strips d.* admin_notes for parties only', () => {
    const row = { id: 1, admin_notes: 'internal', resolution_notes: 'internal', opened_by_email: 'a@b.c', status: 'open' };
    expect(presentDisputeRow(row)).toEqual({ id: 1, status: 'open' });
    expect(presentDisputeRow(row, { admin: true })).toBe(row);
  });

  test('getDispute: party response carries no internal fields, admin keeps them', async () => {
    const row = {
      id: 1, opened_by: CLIENT_ID, against_user: HELPER_ID,
      client_id: CLIENT_ID, assigned_helper_id: HELPER_ID,
      admin_notes: 'internal', resolution_notes: 'internal', opened_by_email: 'a@b.c',
    };
    mockQuery.mockImplementation(async (sql) => {
      if (/FROM disputes d/.test(sql)) return { rows: [row] };
      return { rows: [] };
    });
    const partyRes = resDouble();
    await disputeController.getDispute(
      { user: { id: HELPER_ID, role: 'helper' }, params: { disputeId: 1 } }, partyRes, jest.fn());
    const partyDispute = partyRes.json.mock.calls[0][0].dispute;
    expect(partyDispute).not.toHaveProperty('admin_notes');
    expect(partyDispute).not.toHaveProperty('resolution_notes');
    expect(partyDispute).not.toHaveProperty('opened_by_email');
    expect(mockQuery.mock.calls[0][0]).toContain('NULL AS resolution_notes');

    const adminRes = resDouble();
    await disputeController.getDispute(
      { user: { id: ADMIN_ID, role: 'admin' }, params: { disputeId: 1 } }, adminRes, jest.fn());
    expect(adminRes.json.mock.calls[0][0].dispute.admin_notes).toBe('internal');
    expect(adminRes.json.mock.calls[0][0].dispute.opened_by_email).toBe('a@b.c');
  });

  test('getMyDisputes strips internal fields', async () => {
    mockQuery.mockResolvedValue({
      rows: [{ id: 1, opened_by: CLIENT_ID, admin_notes: 'x', resolution_notes: 'x', opened_by_email: 'a@b.c' }],
    });
    const res = resDouble();
    await disputeController.getMyDisputes({ user: { id: CLIENT_ID } }, res, jest.fn());
    expect(res.json.mock.calls[0][0].disputes[0]).toEqual({ id: 1, opened_by: CLIENT_ID, is_opener: true });
  });

  test('party dispute page no longer renders resolution_notes', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../client/src/pages/disputes/DisputeDetail.jsx'), 'utf8');
    expect(src).not.toContain('resolution_notes');
    expect(src).toContain("err.response?.data?.code === 'evidence_deadline_passed'");
  });
});

// ── submitEvidence harness ────────────────────────────────────────────────
function mockEvidenceDb({ dispute, replay = null }) {
  mockQuery.mockImplementation(async (sql) => {
    if (/FROM disputes d LEFT JOIN jobs/.test(sql)) return { rows: [dispute] };
    if (/SELECT \* FROM dispute_evidence/.test(sql)) return { rows: replay ? [replay] : [] };
    if (/FOR UPDATE/.test(sql)) {
      return { rows: [{ id: dispute.id, status: dispute.status, opened_at: dispute.opened_at, created_at: dispute.created_at, reopened_at: dispute.reopened_at }] };
    }
    if (/INSERT INTO dispute_evidence/.test(sql)) {
      return { rows: [{ id: 'ev-1', dispute_id: dispute.id, submitted_by: CLIENT_ID, type: 'text' }] };
    }
    if (/FROM users\s+WHERE role IN/.test(sql)) return { rows: [{ id: ADMIN_ID, role: 'super_admin' }] };
    return { rows: [] };
  });
}
function evidenceReq({ userId = CLIENT_ID, role = 'customer', body = {}, headers = {} } = {}) {
  return {
    user: { id: userId, role },
    params: { disputeId: '41' },
    body: { content: 'Photos of the unfinished work.', ...body },
    files: [],
    get: (name) => headers[name],
  };
}
const baseDispute = (over = {}) => ({
  id: '41', status: 'open', opened_by: CLIENT_ID, against_user: HELPER_ID,
  client_id: CLIENT_ID, assigned_helper_id: HELPER_ID,
  opened_at: daysAgo(1), created_at: daysAgo(1), reopened_at: null, ...over,
});

describe('G18-A3 evidence submission notifies', () => {
  test('shared filing notifies the other party and the admin queue, idempotently keyed', async () => {
    mockEvidenceDb({ dispute: baseDispute() });
    const res = resDouble();
    await disputeController.submitEvidence(
      evidenceReq({ body: { visibility: 'shared' } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(201);
    const sent = mockSend.mock.calls.map(([n]) => n);
    expect(sent.map((n) => n.userId).sort()).toEqual([ADMIN_ID, HELPER_ID].sort());
    for (const n of sent) {
      expect(n.type).toBe('dispute_evidence_submitted');
      expect(n.idempotencyKey).toContain('dispute:41:evidence:ev-1:');
    }
    expect(sent.find((n) => n.userId === ADMIN_ID).action_url).toBe('/admin/disputes/41');
    expect(sent.find((n) => n.userId === HELPER_ID).action_url).toBe('/disputes/41');
  });

  test('admin-only filing notifies admins but not the counterparty', async () => {
    mockEvidenceDb({ dispute: baseDispute() });
    const res = resDouble();
    await disputeController.submitEvidence(evidenceReq(), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(201);
    expect(mockSend.mock.calls.map(([n]) => n.userId)).toEqual([ADMIN_ID]);
  });

  test('template is localized in all five languages', () => {
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const n = i18n.tNotif('dispute_evidence_submitted', lang);
      expect(n.title).toBeTruthy();
      expect(n.body).toBeTruthy();
    }
  });
});

describe('G18-A4 evidence deadline is enforced server-side', () => {
  test('party filing after the deadline is refused 409 and inserts nothing', async () => {
    mockEvidenceDb({ dispute: baseDispute({ opened_at: daysAgo(30), created_at: daysAgo(30) }) });
    const next = jest.fn();
    await disputeController.submitEvidence(evidenceReq(), resDouble(), next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      status: 409, code: 'evidence_deadline_passed',
    }));
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO dispute_evidence/.test(sql))).toBe(false);
    expect(mockSend).not.toHaveBeenCalled();
  });

  test('admin may still file late evidence', async () => {
    mockEvidenceDb({ dispute: baseDispute({ opened_at: daysAgo(30), created_at: daysAgo(30) }) });
    const res = resDouble();
    await disputeController.submitEvidence(
      evidenceReq({ userId: ADMIN_ID, role: 'admin' }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(201);
  });

  test('a reopen starts a fresh window', async () => {
    const dispute = baseDispute({ opened_at: daysAgo(30), created_at: daysAgo(30), reopened_at: daysAgo(1) });
    expect(evidenceDeadlineFor(dispute).getTime()).toBeGreaterThan(Date.now());
    mockEvidenceDb({ dispute });
    const res = resDouble();
    await disputeController.submitEvidence(evidenceReq(), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(201);
  });

  test('idempotent replay after the deadline succeeds and does not re-notify', async () => {
    const replay = { id: 'ev-1', dispute_id: '41', submitted_by: CLIENT_ID, client_request_id: REQUEST_ID };
    mockEvidenceDb({
      dispute: baseDispute({ opened_at: daysAgo(30), created_at: daysAgo(30) }),
      replay,
    });
    const res = resDouble();
    await disputeController.submitEvidence(
      evidenceReq({ body: { clientRequestId: REQUEST_ID } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0].idempotent).toBe(true);
    expect(mockSend).not.toHaveBeenCalled();
  });
});

// ── getSupportBooking harness ─────────────────────────────────────────────
const bookingRow = {
  id: BOOKING_ID, status: 'accepted', service_name: 'Cleaning',
  customer_id: CLIENT_ID, helper_id: HELPER_ID,
  recipient_name: 'Recip', recipient_phone: '555-0100',
  site_contact_name: 'Site', site_contact_phone: '555-0101',
  customer_first_name: 'C', customer_last_name: 'One', customer_email: 'c@example.com',
  helper_first_name: 'H', helper_last_name: 'One', helper_email: 'h@example.com',
};
function mockBookingDb({ caseRows = [{ id: CONVERSATION_ID }], auditFails = false } = {}) {
  mockQuery.mockImplementation(async (sql) => {
    if (/FROM support_agents sa/.test(sql)) return { rows: [{ id: 'agent-1', user_id: AGENT_USER_ID }] };
    if (/FROM support_conversations sc/.test(sql)) return { rows: caseRows };
    if (/FROM booking_requests b/.test(sql)) return { rows: [bookingRow] };
    if (/INSERT INTO admin_audit_log/.test(sql)) {
      if (auditFails) throw new Error('audit down');
      return { rows: [] };
    }
    return { rows: [] };
  });
}
const bookingReq = ({ role = 'customer', query = {} } = {}) => ({
  user: { id: role === 'admin' ? ADMIN_ID : AGENT_USER_ID, role },
  params: { bookingId: BOOKING_ID },
  query,
  headers: {},
});

describe('G18-A2 support booking read is case-scoped and audited', () => {
  test('platform agent without case context is refused', async () => {
    mockBookingDb();
    const res = resDouble();
    await supportController.getSupportBooking(bookingReq(), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json.mock.calls[0][0].code).toBe('booking_case_required');
    expect(mockQuery.mock.calls.some(([sql]) => /FROM booking_requests/.test(sql))).toBe(false);
  });

  test('platform agent whose case does not link the booking (or is another agent\'s) is refused', async () => {
    mockBookingDb({ caseRows: [] });
    const res = resDouble();
    await supportController.getSupportBooking(
      bookingReq({ query: { conversation_id: CONVERSATION_ID } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json.mock.calls[0][0].code).toBe('booking_case_required');
    const caseCall = mockQuery.mock.calls.find(([sql]) => /FROM support_conversations sc/.test(sql));
    expect(caseCall[0]).toContain("channel_metadata->>'booking_id' = $2");
    expect(caseCall[1]).toEqual([CONVERSATION_ID, BOOKING_ID, 'agent-1']);
  });

  test('case-linked agent reads the booking and an audit row is written', async () => {
    mockBookingDb();
    const res = resDouble();
    await supportController.getSupportBooking(
      bookingReq({ query: { conversation_id: CONVERSATION_ID } }), res);
    expect(res.json.mock.calls[0][0].booking.recipient.phone).toBe('555-0100');
    const audit = mockQuery.mock.calls.find(([sql]) => /INSERT INTO admin_audit_log/.test(sql));
    expect(audit).toBeTruthy();
    expect(audit[1]).toContain('support_booking_viewed');
    expect(audit[1][0]).toBe(AGENT_USER_ID);
  });

  test('admin with manage_support keeps the direct read, still audited', async () => {
    mockBookingDb();
    const res = resDouble();
    await supportController.getSupportBooking(bookingReq({ role: 'admin' }), res);
    expect(res.json.mock.calls[0][0].booking.id).toBe(BOOKING_ID);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO admin_audit_log/.test(sql))).toBe(true);
  });

  test('audit failure fails closed: phones are not served', async () => {
    mockBookingDb({ auditFails: true });
    const res = resDouble();
    await supportController.getSupportBooking(bookingReq({ role: 'admin' }), res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('555-0100');
  });

  test('workspace passes the open conversation as case context', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../client/src/components/support/SupportConversationWorkspace.jsx'), 'utf8');
    expect(src).toContain('params: { conversation_id: selectedId }');
  });
});

// ── adminReply harness ────────────────────────────────────────────────────
function mockTicketDb(ticket) {
  mockQuery.mockImplementation(async (sql) => {
    if (/FROM support_tickets t LEFT JOIN users/.test(sql)) return { rows: [ticket] };
    if (/INSERT INTO support_messages/.test(sql)) return { rows: [{ id: 'msg-1', content: 'hi' }] };
    if (/SELECT \* FROM support_messages/.test(sql)) return { rows: [] };
    return { rows: [] };
  });
}
const ticketRow = (over = {}) => ({
  id: 'ticket-1', ticket_number: 1001, status: 'in_progress', user_id: CLIENT_ID,
  name: 'User One', email: 'user@example.com', subject: 'Help',
  assigned_to: ADMIN_ID, first_response_at: daysAgo(1), metadata: {}, ...over,
});
const replyReq = (body = {}, over = {}) => ({
  user: { id: ADMIN_ID, first_name: 'Admin', last_name: 'One', email: 'a@example.com', role: 'super_admin' },
  isSuper: true,
  params: { ticketId: 'ticket-1' },
  body: { content: 'We are looking into this.', ...body },
  get: () => undefined,
  headers: {},
  ...over,
});
const ticketUpdateCall = () => mockQuery.mock.calls.find(([sql]) => /UPDATE support_tickets SET/.test(sql));

describe('G18-A15 waiting_user is explicit and reversible', () => {
  test('plain public reply does not flip in_progress to waiting_user', async () => {
    mockTicketDb(ticketRow());
    const res = resDouble();
    await supportController.adminReply(replyReq(), res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json.mock.calls[0][0]).toMatchObject({
      ticket_status: 'in_progress', information_requested: false,
    });
    expect(JSON.stringify(ticketUpdateCall())).not.toContain('waiting_user');
  });

  test('explicit request_information flips and stamps structured state', async () => {
    mockTicketDb(ticketRow());
    const res = resDouble();
    await supportController.adminReply(replyReq({ request_information: true }), res);
    expect(res.json.mock.calls[0][0]).toMatchObject({
      ticket_status: 'waiting_user', information_requested: true,
    });
    const [, params] = ticketUpdateCall();
    expect(params).toContain('waiting_user');
    const stamped = params.map((p) => { try { return JSON.parse(p); } catch { return null; } })
      .find((p) => p && p.requested_at);
    expect(stamped).toMatchObject({ requested_by: ADMIN_ID, message_id: 'msg-1', cleared_at: null });
  });

  test('replying from waiting_user without the flag withdraws the request', async () => {
    mockTicketDb(ticketRow({
      status: 'waiting_user',
      metadata: { information_request: { requested_at: daysAgo(1), requested_by: ADMIN_ID, message_id: 'msg-0', cleared_at: null } },
    }));
    const res = resDouble();
    await supportController.adminReply(replyReq(), res);
    expect(res.json.mock.calls[0][0]).toMatchObject({
      ticket_status: 'in_progress', information_requested: false,
    });
    const [, params] = ticketUpdateCall();
    const stamped = params.map((p) => { try { return JSON.parse(p); } catch { return null; } })
      .find((p) => p && p.cleared_at);
    expect(stamped.cleared_via).toBe('admin_reply_without_request');
  });

  test('internal note never requests information', async () => {
    mockTicketDb(ticketRow());
    const res = resDouble();
    await supportController.adminReply(
      replyReq({ is_internal: true, request_information: true }), res);
    expect(res.json.mock.calls[0][0]).toMatchObject({
      ticket_status: 'in_progress', information_requested: false,
    });
  });

  test('customer reply clears the information request', async () => {
    const ticket = ticketRow({
      status: 'waiting_user',
      metadata: { information_request: { requested_at: daysAgo(1), requested_by: ADMIN_ID, cleared_at: null } },
    });
    mockQuery.mockImplementation(async (sql) => {
      if (/FROM support_tickets\s+WHERE id = \$1 AND user_id/.test(sql)) return { rows: [ticket] };
      if (/INSERT INTO support_messages/.test(sql)) return { rows: [{ id: 'msg-2' }] };
      return { rows: [] };
    });
    const res = resDouble();
    await supportController.replyToMyTicket({
      user: { id: CLIENT_ID }, params: { ticketId: 'ticket-1' },
      body: { content: 'Here is the information.' }, get: () => undefined,
    }, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(201);
    const update = mockQuery.mock.calls.find(([sql]) => /UPDATE support_tickets/.test(sql));
    expect(update[0]).toContain("THEN 'in_progress'");
    expect(JSON.parse(update[1][1])).toMatchObject({ cleared_via: 'customer_reply', cleared_by: CLIENT_ID });
  });
});

describe('G18-A16 closed tickets take no reply, super admin included', () => {
  test.each(['resolved', 'closed'])('super-admin reply into %s ticket is 409 ticket_closed', async (status) => {
    mockTicketDb(ticketRow({ status }));
    const res = resDouble();
    await supportController.adminReply(replyReq(), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json.mock.calls[0][0].code).toBe('ticket_closed');
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO support_messages/.test(sql))).toBe(false);
  });

  test('admin UI hides the reply form on closed tickets and offers reopen', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../client/src/admin/pages/SupportTickets.jsx'), 'utf8');
    expect(src).toContain('adminSupportTickets.detail.closedNotice');
    expect(src).toContain('request_information: !isInternal && requestInformation');
    expect(src).not.toContain('(!isClosed || isSuper)');
  });
});

// ── submitSupportRequest harness ──────────────────────────────────────────
function mockIntakeDb({ partyRows = [], emailUserRows = [] } = {}) {
  mockQuery.mockImplementation(async (sql) => {
    if (/SELECT id FROM users WHERE LOWER\(email\)/.test(sql)) return { rows: emailUserRows };
    if (/SELECT id FROM jobs WHERE id = \$1 AND \(client_id/.test(sql)) return { rows: partyRows };
    // One Case (Phase 2): intake writes a case through createSupportCase.
    if (/INSERT INTO support_conversations/.test(sql)) {
      return { rows: [{ id: 'case-1', case_number: 1001, status: 'open', priority: 'normal', created_at: 'now' }] };
    }
    if (/INSERT INTO support_conversation_messages/.test(sql)) return { rows: [{ id: 'msg-1' }] };
    return { rows: [] };
  });
}
const intakeReq = ({ user = null, category = 'billing' } = {}) => ({
  user,
  body: {
    name: 'User One', email: 'user@example.com', subject: 'Help',
    message: 'I need help with this job.', category, job_id: JOB_ID,
  },
  get: () => undefined,
});
const intakeInsert = () => mockQuery.mock.calls.find(([sql]) => /INSERT INTO support_conversations/.test(sql));

describe('G18-A17 intake job link is party-checked for all categories', () => {
  test('authenticated party keeps the link in a non-dispute category', async () => {
    mockIntakeDb({ partyRows: [{ id: JOB_ID }] });
    const res = resDouble();
    await supportController.submitSupportRequest(
      intakeReq({ user: { id: CLIENT_ID, role: 'customer' } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json.mock.calls[0][0].job_linked).toBe(true);
    expect(intakeInsert()[1][9]).toBe('job');
    expect(intakeInsert()[1][10]).toBe(JOB_ID);
    expect(JSON.parse(intakeInsert()[1][11]).job_id).toBe(JOB_ID);
  });

  test('authenticated non-party ticket is created without the job link', async () => {
    mockIntakeDb({ partyRows: [] });
    const res = resDouble();
    await supportController.submitSupportRequest(
      intakeReq({ user: { id: CLIENT_ID, role: 'customer' } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json.mock.calls[0][0].job_linked).toBe(false);
    expect(intakeInsert()[1][9]).toBeNull();
    expect(JSON.parse(intakeInsert()[1][11]).job_id).toBeUndefined();
  });

  test('guest ticket is created without the job link even when the email matches a party', async () => {
    mockIntakeDb({ partyRows: [{ id: JOB_ID }], emailUserRows: [{ id: CLIENT_ID }] });
    const res = resDouble();
    await supportController.submitSupportRequest(intakeReq(), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json.mock.calls[0][0].job_linked).toBe(false);
    expect(intakeInsert()[1][9]).toBeNull();
    expect(JSON.parse(intakeInsert()[1][11]).job_id).toBeUndefined();
  });

  test('guest ticket without a job is unaffected', async () => {
    mockIntakeDb();
    const req = intakeReq();
    delete req.body.job_id;
    const res = resDouble();
    await supportController.submitSupportRequest(req, res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json.mock.calls[0][0].job_linked).toBe(false);
  });
});

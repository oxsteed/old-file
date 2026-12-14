'use strict';

// Audit fix 2026-12-14 batch G2R2, server slice (Group 2 household
// delegate re-audit): prep/availability scope gates, spending-approval
// currency, visit-action gates and notifications, recipient document
// kinds, share-target scope, task integrity, export sections, prep
// field clearing, reminder targets, calendar status, coordinator
// scope requirement, members gate, missed-followup future refusal,
// bounded reads, scope-preview ids, address-scope wording, and the
// planned-need expiry sweep exception guard.

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
  sendBulkNotification: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue(undefined),
}));

const fs = require('node:fs');
const path = require('node:path');
const { mockQuery, resetMocks } = require('./setup');
const { sendNotification } = require('../services/notificationService');
const ctrl = require('../controllers/householdController');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const OWNER = '11111111-1111-4111-8111-111111111111';
const DELEGATE = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const RECIPIENT = '44444444-4444-4444-8444-444444444444';
const HELPER = '55555555-5555-4555-8555-555555555555';
const BOOKING = '66666666-6666-4666-8666-666666666666';
const DELEGATION_ID = '77777777-7777-4777-8777-777777777777';
const TARGET_ID = '88888888-8888-4888-8888-888888888888';
const TASK_ID = '99999999-9999-4999-8999-999999999999';
const DOC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const day = (offset) => new Date(Date.now() + offset * 24 * 60 * 60 * 1000)
  .toISOString().slice(0, 10);

function delegationRow(scopes, extra = {}) {
  return {
    id: DELEGATION_ID,
    owner_id: OWNER,
    delegate_user_id: DELEGATE,
    delegate_email: 'delegate@example.invalid',
    delegate_name: 'Dana Delegate',
    scopes,
    status: 'accepted',
    expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    is_coordinator: false,
    coordinator_until: null,
    handoff_note: null,
    handoff_from_delegation_id: null,
    handoff_acknowledged_at: null,
    spending_threshold_cents: null,
    spending_threshold_currency: null,
    updated_at: new Date(),
    ...extra,
  };
}

function bookingRow(extra = {}) {
  return {
    id: BOOKING,
    customer_id: OWNER,
    helper_id: HELPER,
    recipient_user_id: RECIPIENT,
    site_contact_user_id: null,
    booked_by_user_id: null,
    service_name: 'Tap repair',
    status: 'confirmed',
    requested_date: day(2),
    timezone: null,
    ...extra,
  };
}

function prepRow(extra = {}) {
  return {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    booking_id: BOOKING,
    owner_id: OWNER,
    assigned_delegate_user_id: null,
    checklist: [],
    supplies: [],
    accessibility_needs: 'Step-free entry',
    arrival_instructions: 'Ring twice',
    availability: [],
    summary: null,
    follow_up: null,
    disruption: null,
    handoff_note: null,
    handoff_acknowledged_at: null,
    reminder_sent_at: null,
    supplies_reminder_sent_at: null,
    updated_at: new Date(),
    ...extra,
  };
}

// One router for every query the slice touches; each test sets the
// rows it cares about and reads back the captured calls.
let state;
let calls;
function installRouter() {
  calls = [];
  mockQuery.mockImplementation(async (sql, params) => {
    calls.push({ sql, params });
    const has = (text) => sql.includes(text);
    if (has("SET status = 'expired'")) return { rows: [], rowCount: 0 };
    if (has('coordinator_until IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (has('INSERT INTO household_delegation_activity')) return { rows: [], rowCount: 1 };
    if (has('SELECT * FROM household_delegations WHERE id = $1')) {
      const row = state.delegationsById[params[0]];
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (has('delegate_user_id = $2') && has('FROM household_delegations')) {
      const row = state.activeDelegation;
      const match = row && String(row.delegate_user_id) === String(params[1]);
      return { rows: match ? [row] : [], rowCount: match ? 1 : 0 };
    }
    if (has('FROM household_delegations') && has('ANY($2::uuid[])')) {
      return { rows: state.shareTargets, rowCount: state.shareTargets.length };
    }
    if (has('SELECT id, delegate_user_id FROM household_delegations')
      && has('view_records')) {
      return { rows: state.audience, rowCount: state.audience.length };
    }
    if (has('SELECT d.id, d.delegate_user_id')) return { rows: [], rowCount: 0 };
    if (has('UPDATE household_delegations')) {
      return { rows: [state.delegationsById[DELEGATION_ID] || delegationRow([])], rowCount: 1 };
    }
    if (has('SELECT * FROM booking_requests WHERE id = $1')) {
      return { rows: state.booking ? [state.booking] : [], rowCount: state.booking ? 1 : 0 };
    }
    if (has('FROM booking_requests b')) return { rows: [], rowCount: 0 };
    if (has('SELECT * FROM household_visit_preps WHERE booking_id = $1')) {
      return { rows: state.prep ? [state.prep] : [], rowCount: state.prep ? 1 : 0 };
    }
    if (has('INSERT INTO household_visit_preps')) {
      return { rows: [state.prep || prepRow()], rowCount: 1 };
    }
    if (has('UPDATE household_visit_preps')) {
      return { rows: [state.updatedPrep || state.prep || prepRow()], rowCount: 1 };
    }
    if (has('SELECT preferred_currency FROM users')) {
      return { rows: [{ preferred_currency: state.ownerCurrency }], rowCount: 1 };
    }
    if (has('INSERT INTO household_spending_approvals')) {
      return {
        rows: [{
          id: DOC_ID, owner_id: params[0], delegation_id: params[1],
          requested_by: params[2], booking_id: params[3],
          amount_cents: params[4], currency: params[5], reason: params[6],
          status: 'pending',
        }],
        rowCount: 1,
      };
    }
    if (has('FROM household_spending_approvals')) {
      return { rows: state.approvalRows, rowCount: state.approvalRows.length };
    }
    if (has('SELECT * FROM household_tasks WHERE id = $1')) {
      return { rows: state.task ? [state.task] : [], rowCount: state.task ? 1 : 0 };
    }
    if (has('UPDATE household_tasks')) {
      if (has("status = 'open'") && state.taskRaceLoser) return { rows: [], rowCount: 0 };
      return { rows: [{ ...state.task, status: 'done' }], rowCount: 1 };
    }
    if (has('INSERT INTO household_tasks')) {
      return {
        rows: [{
          id: TASK_ID, owner_id: params[0], created_by: params[1], kind: params[2],
          title: params[3], vehicle_id: params[4], due_date: params[5],
          recurrence_days: params[6], notes: params[7], status: 'open',
        }],
        rowCount: 1,
      };
    }
    if (has("FROM household_tasks WHERE owner_id = $1 AND status = 'open'")) {
      return { rows: state.triageRows, rowCount: state.triageRows.length };
    }
    if (has('FROM household_tasks')) return { rows: [], rowCount: 0 };
    if (has('SELECT * FROM household_documents WHERE id = $1')) {
      return { rows: state.doc ? [state.doc] : [], rowCount: state.doc ? 1 : 0 };
    }
    if (has('INSERT INTO household_documents')) {
      return {
        rows: [{
          id: DOC_ID, owner_id: params[0], created_by: params[1],
          booking_id: params[2], kind: params[3], title: params[4],
          body: params[5], shared_with_delegation_ids: JSON.parse(params[6] || '[]'),
          created_at: new Date(),
        }],
        rowCount: 1,
      };
    }
    if (has('FROM household_documents')) {
      return { rows: state.documentRows, rowCount: state.documentRows.length };
    }
    if (has('FROM household_contacts')) {
      return { rows: state.contactRows, rowCount: state.contactRows.length };
    }
    if (has('FROM household_templates')) return { rows: [], rowCount: 0 };
    if (has('FROM household_delegation_activity')) return { rows: [], rowCount: 0 };
    if (has('FROM booking_requests WHERE customer_id')) return { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 0 };
  });
}

async function call(fn, req) {
  const res = {
    statusCode: 200,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
  };
  await fn({ query: {}, params: {}, body: {}, ...req }, res);
  return res;
}

const notifiedUserIds = () => sendNotification.mock.calls.map((c) => String(c[0].userId));

beforeEach(() => {
  resetMocks();
  sendNotification.mockClear();
  state = {
    booking: bookingRow(),
    prep: prepRow(),
    updatedPrep: null,
    activeDelegation: delegationRow(['prepare', 'schedule']),
    delegationsById: {},
    audience: [],
    shareTargets: [],
    ownerCurrency: null,
    approvalRows: [],
    task: null,
    taskRaceLoser: false,
    triageRows: [],
    doc: null,
    documentRows: [],
    contactRows: [],
  };
  installRouter();
});

describe('G2R2-A2 prep and availability need prepare or schedule', () => {
  test('book-only delegate cannot read prep or availability, or write availability', async () => {
    state.activeDelegation = delegationRow(['book']);
    const prep = await call(ctrl.getPrep, { user: { id: DELEGATE }, params: { bookingId: BOOKING } });
    expect(prep.statusCode).toBe(403);
    expect(prep.payload.code).toBe('SCOPE_DENIED');
    const avail = await call(ctrl.getAvailability, { user: { id: DELEGATE }, params: { bookingId: BOOKING } });
    expect(avail.statusCode).toBe(403);
    const write = await call(ctrl.submitAvailability, {
      user: { id: DELEGATE }, params: { bookingId: BOOKING },
      body: { windows: [{ date: day(3), start: '09:00', end: '12:00' }] },
    });
    expect(write.statusCode).toBe(403);
  });

  test('prepare delegate and recipient keep prep access', async () => {
    const prep = await call(ctrl.getPrep, { user: { id: DELEGATE }, params: { bookingId: BOOKING } });
    expect(prep.statusCode).toBe(200);
    expect(prep.payload.prep.accessibilityNeeds).toBe('Step-free entry');
    state.activeDelegation = null;
    const recipient = await call(ctrl.getPrep, { user: { id: RECIPIENT }, params: { bookingId: BOOKING } });
    expect(recipient.statusCode).toBe(200);
    const recipientWrite = await call(ctrl.submitAvailability, {
      user: { id: RECIPIENT }, params: { bookingId: BOOKING },
      body: { windows: [{ date: day(3), start: '09:00', end: '12:00' }] },
    });
    expect(recipientWrite.statusCode).toBe(200);
  });
});

describe('G2R2-N2 spending approval currency is never hardcoded', () => {
  const request = (body) => call(ctrl.createSpendingApproval, {
    user: { id: DELEGATE },
    body: { ownerId: OWNER, amountCents: 5000, reason: 'Part', ...body },
  });

  test('defaults to the delegation threshold currency', async () => {
    state.activeDelegation = delegationRow(['book'], { spending_threshold_currency: 'EUR' });
    const res = await request({});
    expect(res.statusCode).toBe(201);
    expect(res.payload.approval.currency).toBe('EUR');
  });

  test('falls back to the owner preferred currency', async () => {
    state.activeDelegation = delegationRow(['book']);
    state.ownerCurrency = 'HTG';
    const res = await request({});
    expect(res.statusCode).toBe(201);
    expect(res.payload.approval.currency).toBe('HTG');
  });

  test('no resolvable currency is a validation error naming currency', async () => {
    state.activeDelegation = delegationRow(['book']);
    const res = await request({});
    expect(res.statusCode).toBe(400);
    expect(res.payload.fields.currency).toMatch(/currency/i);
    expect(calls.some((c) => c.sql.includes('INSERT INTO household_spending_approvals'))).toBe(false);
  });

  test('an explicit code must be three letters; lowercase normalizes', async () => {
    state.activeDelegation = delegationRow(['book']);
    const bad = await request({ currency: 'EURO' });
    expect(bad.statusCode).toBe(400);
    expect(bad.payload.fields.currency).toBeTruthy();
    const good = await request({ currency: 'usd' });
    expect(good.statusCode).toBe(201);
    expect(good.payload.approval.currency).toBe('USD');
  });
});

describe('G2R2-N3 and G2-B8 visit-action gates and owner notice', () => {
  test('book-only delegate cannot hand off prep or mark unavailable', async () => {
    state.activeDelegation = delegationRow(['book']);
    const handoff = await call(ctrl.handoffPrep, {
      user: { id: DELEGATE }, params: { bookingId: BOOKING },
      body: { toDelegateUserId: OTHER },
    });
    expect(handoff.statusCode).toBe(403);
    const unavailable = await call(ctrl.markUnavailable, {
      user: { id: DELEGATE }, params: { bookingId: BOOKING },
      body: { reason: 'At the hospital' },
    });
    expect(unavailable.statusCode).toBe(403);
  });

  test('recipient marking unavailable notifies owner and helper', async () => {
    state.activeDelegation = null;
    const res = await call(ctrl.markUnavailable, {
      user: { id: RECIPIENT }, params: { bookingId: BOOKING },
      body: { reason: 'At the hospital' },
    });
    expect(res.statusCode).toBe(200);
    expect(notifiedUserIds().sort()).toEqual([OWNER, HELPER].sort());
  });

  test('with no helper the owner is still notified', async () => {
    state.booking = bookingRow({ helper_id: null });
    state.activeDelegation = null;
    const res = await call(ctrl.markUnavailable, {
      user: { id: RECIPIENT }, params: { bookingId: BOOKING },
      body: { reason: 'At the hospital' },
    });
    expect(res.statusCode).toBe(200);
    expect(notifiedUserIds()).toEqual([OWNER]);
  });

  test('acknowledging a prep handoff re-checks live delegation', async () => {
    state.prep = prepRow({ assigned_delegate_user_id: DELEGATE, handoff_note: 'Finish the checklist' });
    state.activeDelegation = null;
    const revoked = await call(ctrl.acknowledgePrepHandoff, {
      user: { id: DELEGATE }, params: { bookingId: BOOKING },
    });
    expect(revoked.statusCode).toBe(403);
    expect(revoked.payload.code).toBe('DELEGATION_INACTIVE');
    state.activeDelegation = delegationRow(['prepare']);
    const live = await call(ctrl.acknowledgePrepHandoff, {
      user: { id: DELEGATE }, params: { bookingId: BOOKING },
    });
    expect(live.statusCode).toBe(200);
  });
});

describe('G2R2-N4 and G2-B7/N5 document audience rules', () => {
  test('recipient vault limits a site contact to visit summaries in SQL', async () => {
    await call(ctrl.listRecipientDocuments, { user: { id: RECIPIENT } });
    const query = calls.find((c) => c.sql.includes('JOIN booking_requests'));
    expect(query.sql).toMatch(/site_contact_user_id = \$1\s+AND d\.kind = 'visit_summary'/);
    expect(query.sql).toMatch(/recipient_user_id = \$1\s+AND d\.kind IN \('visit_summary', 'receipt', 'document'\)/);
  });

  test('create and forward share targets must hold view_records', async () => {
    state.shareTargets = [{ id: TARGET_ID, delegate_user_id: OTHER }];
    const created = await call(ctrl.createDocument, {
      user: { id: OWNER },
      body: { kind: 'document', title: 'Notes', sharedWithDelegationIds: [TARGET_ID] },
    });
    expect(created.statusCode).toBe(201);
    const createCheck = calls.find((c) => c.sql.includes('ANY($2::uuid[])'));
    expect(createCheck.sql).toContain(`scopes @> '["view_records"]'::jsonb`);

    calls = [];
    state.doc = {
      id: DOC_ID, owner_id: OWNER, created_by: OWNER, booking_id: null,
      kind: 'receipt', title: 'Receipt', body: 'Paid',
      shared_with_delegation_ids: [], forwarded_from: null,
    };
    const forwarded = await call(ctrl.forwardDocument, {
      user: { id: OWNER }, params: { id: DOC_ID },
      body: { toDelegationIds: [TARGET_ID] },
    });
    expect(forwarded.statusCode).toBe(200);
    const forwardCheck = calls.find((c) => c.sql.includes('ANY($2::uuid[])'));
    expect(forwardCheck.sql).toContain(`scopes @> '["view_records"]'::jsonb`);
  });
});

describe('G2-B9 task integrity', () => {
  const openTask = (extra = {}) => ({
    id: TASK_ID, owner_id: OWNER, created_by: OWNER, kind: 'household',
    title: 'Filter change', vehicle_id: null, due_date: day(1),
    recurrence_days: 30, notes: null, status: 'open', ...extra,
  });

  test('a concurrent complete that loses the status guard gets 409 and spawns nothing', async () => {
    state.task = openTask();
    state.taskRaceLoser = true;
    const res = await call(ctrl.completeTask, { user: { id: OWNER }, params: { id: TASK_ID } });
    expect(res.statusCode).toBe(409);
    expect(res.payload.code).toBe('ALREADY_DONE');
    const update = calls.find((c) => c.sql.includes('UPDATE household_tasks'));
    expect(update.sql).toContain("status = 'open'");
    expect(calls.some((c) => c.sql.includes('INSERT INTO household_tasks'))).toBe(false);
  });

  test('a recurring task without a due date spawns from the completion date', async () => {
    state.task = openTask({ due_date: null, recurrence_days: 7 });
    const res = await call(ctrl.completeTask, { user: { id: OWNER }, params: { id: TASK_ID } });
    expect(res.statusCode).toBe(200);
    expect(res.payload.nextTask).toBeTruthy();
    expect(String(res.payload.nextTask.dueDate)).toBe(day(7));
  });

  test('updateTask validates recurrence and due date instead of 500ing', async () => {
    state.task = openTask();
    const negative = await call(ctrl.updateTask, {
      user: { id: OWNER }, params: { id: TASK_ID }, body: { recurrenceDays: -5 },
    });
    expect(negative.statusCode).toBe(400);
    expect(negative.payload.fields.recurrenceDays).toBeTruthy();
    const impossible = await call(ctrl.updateTask, {
      user: { id: OWNER }, params: { id: TASK_ID }, body: { dueDate: '2026-02-30' },
    });
    expect(impossible.statusCode).toBe(400);
    expect(impossible.payload.fields.dueDate).toBeTruthy();
    const cleared = await call(ctrl.updateTask, {
      user: { id: OWNER }, params: { id: TASK_ID }, body: { dueDate: null, recurrenceDays: '' },
    });
    expect(cleared.statusCode).toBe(200);
    const update = calls.filter((c) => c.sql.includes('UPDATE household_tasks')).pop();
    expect(update.sql).toContain('due_date = $2');
    expect(update.params).toContain(null);
  });
});

describe('G2-B10 assignment and summary notifications', () => {
  test('handoffPrep notifies the assignee', async () => {
    state.activeDelegation = delegationRow(['prepare'], { delegate_user_id: OTHER });
    const res = await call(ctrl.handoffPrep, {
      user: { id: OWNER }, params: { bookingId: BOOKING },
      body: { toDelegateUserId: OTHER, note: 'Please finish' },
    });
    expect(res.statusCode).toBe(200);
    expect(notifiedUserIds()).toEqual([OTHER]);
  });

  test('reassignVisits notifies the new assignee once', async () => {
    state.activeDelegation = delegationRow(['prepare'], { delegate_user_id: OTHER });
    const res = await call(ctrl.reassignVisits, {
      user: { id: OWNER },
      body: { bookingIds: [BOOKING], toDelegateUserId: OTHER },
    });
    expect(res.statusCode).toBe(200);
    expect(notifiedUserIds()).toEqual([OTHER]);
  });

  test('updatePrep assignee change notifies the new assignee', async () => {
    state.activeDelegation = delegationRow(['prepare'], { delegate_user_id: OTHER });
    const res = await call(ctrl.updatePrep, {
      user: { id: OWNER }, params: { bookingId: BOOKING },
      body: { assignedDelegateUserId: OTHER },
    });
    expect(res.statusCode).toBe(200);
    expect(notifiedUserIds()).toEqual([OTHER]);
  });

  test('shareVisitSummary notifies the audience, deduped, never the actor', async () => {
    state.audience = [
      { id: TARGET_ID, delegate_user_id: OTHER },
      { id: DELEGATION_ID, delegate_user_id: OTHER },
      { id: DOC_ID, delegate_user_id: OWNER },
    ];
    const res = await call(ctrl.shareVisitSummary, {
      user: { id: OWNER }, params: { bookingId: BOOKING },
      body: { summary: 'Tap fixed.' },
    });
    expect(res.statusCode).toBe(201);
    expect(notifiedUserIds()).toEqual([OTHER]);
  });
});

describe('G2-B11 export sections', () => {
  test('owner export carries approvals with amounts, contacts, and templates', async () => {
    const res = await call(ctrl.historyExport, { user: { id: OWNER }, query: {} });
    expect(res.statusCode).toBe(200);
    expect(res.payload).toHaveProperty('approvals');
    expect(res.payload).toHaveProperty('contacts');
    expect(res.payload).toHaveProperty('templates');
    const approvals = calls.find((c) => c.sql.includes('FROM household_spending_approvals'));
    expect(approvals.sql).toContain('amount_cents');
    const contacts = calls.find((c) => c.sql.includes('FROM household_contacts'));
    expect(contacts.sql).not.toMatch(/phone|email/);
  });

  test('a calendar-only delegate exports only their own approvals, no amounts, no contacts or templates', async () => {
    state.activeDelegation = delegationRow(['view_calendar']);
    const res = await call(ctrl.historyExport, {
      user: { id: DELEGATE }, query: { ownerId: OWNER },
    });
    expect(res.statusCode).toBe(200);
    expect(res.payload).toHaveProperty('approvals');
    expect(res.payload).not.toHaveProperty('contacts');
    expect(res.payload).not.toHaveProperty('templates');
    const approvals = calls.find((c) => c.sql.includes('FROM household_spending_approvals'));
    expect(approvals.sql).toContain('requested_by = $2');
    expect(approvals.sql).not.toContain('amount_cents');
  });
});

describe('G2R-A4 prep fields can be cleared', () => {
  test('explicit empty clears accessibility; omitted arrival is untouched; null assignee clears', async () => {
    const res = await call(ctrl.updatePrep, {
      user: { id: OWNER }, params: { bookingId: BOOKING },
      body: { accessibilityNeeds: '', assignedDelegateUserId: null },
    });
    expect(res.statusCode).toBe(200);
    const update = calls.find((c) => c.sql.includes('UPDATE household_visit_preps'));
    expect(update.sql).toContain('accessibility_needs = $2');
    expect(update.sql).toContain('assigned_delegate_user_id = $3');
    expect(update.sql).not.toContain('arrival_instructions');
    expect(update.params.slice(1)).toEqual([null, null]);
  });

  test('explicit null clears arrival instructions (never the string "null")', async () => {
    await call(ctrl.updatePrep, {
      user: { id: OWNER }, params: { bookingId: BOOKING },
      body: { arrivalInstructions: null },
    });
    const update = calls.find((c) => c.sql.includes('UPDATE household_visit_preps'));
    expect(update.params).toContain(null);
    expect(update.params).not.toContain('null');
  });
});

describe('G2R-A5 and G2R-A7 reminders and calendar status', () => {
  test('visit reminder targets the booking delegate too', async () => {
    state.booking = bookingRow({ booked_by_user_id: OTHER });
    const res = await call(ctrl.remindVisit, {
      user: { id: OWNER }, params: { bookingId: BOOKING },
    });
    expect(res.statusCode).toBe(200);
    expect(notifiedUserIds().sort()).toEqual([RECIPIENT, OTHER].sort());
  });

  test('calendar excludes cancelled, declined, and expired visits', async () => {
    await call(ctrl.getCalendar, { user: { id: OWNER }, query: {} });
    const query = calls.find((c) => c.sql.includes('FROM booking_requests b'));
    expect(query.sql).toContain("b.status NOT IN ('cancelled', 'declined', 'expired')");
    expect(query.sql).toContain('LIMIT 200');
  });

  test('remind, prep update, and readiness refuse cancelled or past bookings', async () => {
    state.booking = bookingRow({ status: 'cancelled' });
    const remind = await call(ctrl.remindVisit, { user: { id: OWNER }, params: { bookingId: BOOKING } });
    expect(remind.statusCode).toBe(409);
    expect(remind.payload.code).toBe('BOOKING_NOT_ACTIONABLE');
    const readiness = await call(ctrl.confirmReadiness, { user: { id: OWNER }, params: { bookingId: BOOKING } });
    expect(readiness.statusCode).toBe(409);
    state.booking = bookingRow({ requested_date: day(-1) });
    const prep = await call(ctrl.updatePrep, {
      user: { id: OWNER }, params: { bookingId: BOOKING },
      body: { accessibilityNeeds: 'Late edit' },
    });
    expect(prep.statusCode).toBe(409);
  });
});

describe('G2R2-A1 coordinator assignment requires view_calendar and coordinate', () => {
  test('setCoordinator refuses with the missing scopes named', async () => {
    state.delegationsById[DELEGATION_ID] = delegationRow(['book', 'view_calendar']);
    const res = await call(ctrl.setCoordinator, {
      user: { id: OWNER }, params: { id: DELEGATION_ID },
      body: { isCoordinator: true },
    });
    expect(res.statusCode).toBe(422);
    expect(res.payload.code).toBe('COORDINATOR_SCOPES_MISSING');
    expect(res.payload.missingScopes).toEqual(['coordinate']);
    expect(calls.some((c) => c.sql.includes('is_coordinator = $2'))).toBe(false);
  });

  test('setCoordinator succeeds with both scopes; removal needs none', async () => {
    state.delegationsById[DELEGATION_ID] = delegationRow(['view_calendar', 'coordinate']);
    const res = await call(ctrl.setCoordinator, {
      user: { id: OWNER }, params: { id: DELEGATION_ID },
      body: { isCoordinator: true },
    });
    expect(res.statusCode).toBe(200);
    state.delegationsById[DELEGATION_ID] = delegationRow(['book']);
    const removal = await call(ctrl.setCoordinator, {
      user: { id: OWNER }, params: { id: DELEGATION_ID },
      body: { isCoordinator: false },
    });
    expect(removal.statusCode).toBe(200);
  });

  test('handoffDelegation and handoffCalendar refuse a target without the scopes', async () => {
    state.delegationsById[DELEGATION_ID] = delegationRow(['view_calendar', 'coordinate']);
    state.delegationsById[TARGET_ID] = delegationRow(['prepare'], {
      id: TARGET_ID, delegate_user_id: OTHER,
    });
    const handoff = await call(ctrl.handoffDelegation, {
      user: { id: OWNER }, params: { id: DELEGATION_ID },
      body: { toDelegationId: TARGET_ID, note: 'Yours' },
    });
    expect(handoff.statusCode).toBe(422);
    expect(handoff.payload.missingScopes).toEqual(['view_calendar', 'coordinate']);
    const calendar = await call(ctrl.handoffCalendar, {
      user: { id: OWNER },
      body: { fromDelegationId: DELEGATION_ID, toDelegationId: TARGET_ID },
    });
    expect(calendar.statusCode).toBe(422);
    expect(calendar.payload.code).toBe('COORDINATOR_SCOPES_MISSING');
  });

  test('setSubstituteCoordinator refuses without the scopes', async () => {
    state.delegationsById[DELEGATION_ID] = delegationRow(['coordinate']);
    const res = await call(ctrl.setSubstituteCoordinator, {
      user: { id: OWNER }, params: { id: DELEGATION_ID },
      body: { until: new Date(Date.now() + 86400000).toISOString() },
    });
    expect(res.statusCode).toBe(422);
    expect(res.payload.missingScopes).toEqual(['view_calendar']);
  });
});

describe('G2R-A6, G2R2-A3, G2R2-N6, G2R2-N9', () => {
  test('manage_addresses description promises read and use only, no edit', () => {
    const { SCOPE_DESCRIPTIONS } = require('../services/householdDelegationService');
    expect(SCOPE_DESCRIPTIONS.manage_addresses).toMatch(/Read and use/);
    expect(SCOPE_DESCRIPTIONS.manage_addresses).not.toMatch(/edit/i);
  });

  test('members read needs a picker-using scope for delegates', async () => {
    state.activeDelegation = delegationRow(['view_calendar']);
    const calendarOnly = await call(ctrl.listHouseholdMembers, {
      user: { id: DELEGATE }, query: { ownerId: OWNER },
    });
    expect(calendarOnly.statusCode).toBe(403);
    state.activeDelegation = delegationRow(['book']);
    const bookOnly = await call(ctrl.listHouseholdMembers, {
      user: { id: DELEGATE }, query: { ownerId: OWNER },
    });
    expect(bookOnly.statusCode).toBe(403);
    state.activeDelegation = delegationRow(['view_records']);
    const records = await call(ctrl.listHouseholdMembers, {
      user: { id: DELEGATE }, query: { ownerId: OWNER },
    });
    expect(records.statusCode).toBe(200);
  });

  test('missed follow-up refuses a future booking and accepts a past one', async () => {
    const future = await call(ctrl.missedFollowup, {
      user: { id: OWNER }, params: { bookingId: BOOKING },
      body: { action: 'note', note: 'Too early' },
    });
    expect(future.statusCode).toBe(409);
    expect(future.payload.code).toBe('BOOKING_NOT_ACTIONABLE');
    state.booking = bookingRow({ requested_date: day(-1) });
    const past = await call(ctrl.missedFollowup, {
      user: { id: OWNER }, params: { bookingId: BOOKING },
      body: { action: 'note', note: 'Nobody came' },
    });
    expect(past.statusCode).toBe(200);
  });

  test('disruption past-check uses the booking timezone when present', () => {
    const source = read('server/controllers/householdController.js');
    expect(source).toContain('todayInTimezone(booking.timezone)');
  });

  test('scope preview returns scope ids and keeps grants for older clients', async () => {
    state.delegationsById[DELEGATION_ID] = delegationRow(['book', 'prepare']);
    const res = await call(ctrl.getScopePreview, {
      user: { id: DELEGATE }, params: { id: DELEGATION_ID },
    });
    expect(res.statusCode).toBe(200);
    expect(res.payload.scopeIds).toEqual(['book', 'prepare']);
    expect(res.payload.scopes.map((s) => s.scope)).toEqual(['book', 'prepare']);
    expect(res.payload.scopes[0].grants).toBeTruthy();
  });
});

describe('G2R2-N8 bounded household reads', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `row-${i}` }));

  test('triage, contacts, approvals, and documents cap at 200 with a truncated flag', async () => {
    state.triageRows = many(201).map((row) => ({
      ...row, owner_id: OWNER, kind: 'household', title: 'Task',
      due_date: day(30), recurrence_days: null, status: 'open', notes: null,
    }));
    const triage = await call(ctrl.triageTasks, { user: { id: OWNER }, query: {} });
    expect(triage.payload.truncated).toBe(true);
    expect(triage.payload.counts.upcoming).toBe(200);

    state.contactRows = many(201);
    const contacts = await call(ctrl.listContacts, { user: { id: OWNER }, query: {} });
    expect(contacts.payload.contacts).toHaveLength(200);
    expect(contacts.payload.truncated).toBe(true);

    state.approvalRows = many(201);
    const approvals = await call(ctrl.listSpendingApprovals, { user: { id: OWNER }, query: {} });
    expect(approvals.payload.approvals).toHaveLength(200);
    expect(approvals.payload.truncated).toBe(true);

    state.documentRows = many(201).map((row) => ({
      ...row, owner_id: OWNER, created_by: OWNER, booking_id: null,
      kind: 'document', title: 'Doc', body: null, shared_with_delegation_ids: [],
    }));
    const documents = await call(ctrl.listDocuments, { user: { id: OWNER }, query: {} });
    expect(documents.payload.documents).toHaveLength(200);
    expect(documents.payload.truncated).toBe(true);

    for (const fragment of ['household_tasks', 'household_contacts',
      'household_spending_approvals', 'household_documents']) {
      const query = calls.find((c) => c.sql.includes(fragment) && c.sql.includes('LIMIT 201'));
      expect(query).toBeTruthy();
    }
  });
});

describe('sweep LOW planned-need expiry exception guard', () => {
  test('a throwing recordException does not abort the batch', async () => {
    const { sweepExpiredPlannedNeedJobs } = require('../jobs/plannedNeedJobExpiryJob');
    const jobs = [
      { id: 'job-1', title: 'Held', client_id: OWNER, planned_need_id: 'need-1', expires_at: new Date() },
      { id: 'job-2', title: 'Fine', client_id: OWNER, planned_need_id: 'need-2', expires_at: new Date() },
    ];
    const db = { query: async () => ({ rows: jobs, rowCount: jobs.length }) };
    const result = await sweepExpiredPlannedNeedJobs(db, {
      cancelJob: async ({ jobId }) => {
        if (jobId === 'job-1') {
          const err = new Error('live payment');
          err.code = 'pending_payments';
          throw err;
        }
        return { job: jobs[1] };
      },
      finalize: async () => {},
      notifyOwner: async () => {},
      recordException: async () => { throw new Error('exception store down'); },
    });
    expect(result.held).toBe(1);
    expect(result.expired).toBe(1);
    expect(result.exceptionErrors).toBe(1);
  });
});

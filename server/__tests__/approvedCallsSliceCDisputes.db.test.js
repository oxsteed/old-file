'use strict';

// Approved-calls batch, Slice C (Group 18 disputes + Q6/Q11;
// decisions D-1304..D-1314): real-database execution tests.
//
// Opt-in disposable database only: credit_statement_test_slice_c.
// Never runs against the shared credit_statement_test DB.
//
//   STATEMENT_TEST_DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test_slice_c
//     npx jest __tests__/approvedCallsSliceCDisputes.db.test.js --forceExit
//
// Controllers are invoked directly (mock req/res, pr804 pattern) so the
// test exercises the real handlers against the real schema, including
// the slice C migration (dispute_appeals, evidence visibility,
// support_callback_requests, escalation_history.execution_source,
// release_history.source, queue_closure_events, incident commander /
// verification columns). The sweeper runner and the release recorder
// are called as exported functions.

const TEST_DB_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';
// Opt-in only: when the shared credit_statement_test URL is in use (the
// full suite), this suite SKIPS instead of throwing or touching the
// shared DB. Run it standalone with STATEMENT_TEST_DATABASE_URL pointed
// at credit_statement_test_slice_c.
const useDb = TEST_DB_URL.includes('/credit_statement_test_slice_c');
if (useDb) {
  process.env.DATABASE_URL = TEST_DB_URL;
  process.env.ACCESS_TEST_DATABASE_URL = TEST_DB_URL;
}
const describeDb = useDb ? describe : describe.skip;

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

jest.setTimeout(120000);

const crypto = require('crypto');
const pool = require('../db');
const disputeAppealController = require('../controllers/disputeAppealController');
const disputeAdminController = require('../controllers/disputeAdminController');
const disputeController = require('../controllers/disputeController');
const supportCallbackController = require('../controllers/supportCallbackController');
const queueClosureController = require('../controllers/queueClosureController');
const queueClosure = require('../services/queueClosure');
const incidentStore = require('../services/incidentStore');
const { sweepEscalationPolicies, runEscalationPolicySweeperJob } = require('../jobs/escalationPolicySweeper');
const { recordCurrentReleaseIfNew } = require('../services/releaseHistoryRecorder');
const { getReleaseMetadata } = require('../utils/release');

const APPEAL_REASON = 'The decision overlooked the photos showing the repair was never done.';
const REOPEN_REASON = 'New photos from the helper show the work was in fact completed.';

function mockRes() {
  const res = { _status: 200, _body: null };
  res.status = (code) => { res._status = code; return res; };
  res.json = (body) => { res._body = body; return res; };
  return res;
}

async function call(handler, { user, params = {}, body = {}, query = {} }) {
  const req = {
    user, params, body, query,
    headers: {}, ip: '127.0.0.1',
    get: () => null,
  };
  const res = mockRes();
  let nextError = null;
  const next = (err) => { nextError = err; };
  await handler(req, res, next);
  return { res, nextError };
}

const suffix = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

// Naive TIMESTAMP columns (incident_log.created_at,
// escalation_history.created_at) are stored in the DB session timezone
// (America/New_York on this host) while node runs in UTC, so NOW() -
// interval reads back ~5h older than intended. Pass an explicit UTC
// wall-clock string instead: a bare timestamp literal is stored
// verbatim and reads back at the intended age.
const utcWall = (msAgo) => new Date(Date.now() - msAgo).toISOString().slice(0, 19).replace('T', ' ');

async function makeUser(role, firstName = 'SliceC') {
  const s = suffix();
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, password_hash, first_name, last_name, role, email_verified, is_active)
     VALUES ($1, 'x', $2, 'Tester', $3, TRUE, TRUE) RETURNING id`,
    [`slicec-${role}-${s}@example.invalid`, firstName, role],
  );
  return row;
}

let customerA;
let helperB;
let admin1;
let admin2;
let agentUserA;
let agentUserB;
let bizId;
let employerId;
let agentAId;
let agentBId;
let teamNoManagerId;
let policyId;
let job1;
let job2;
let paymentId;
let dAppeal;
let dAppealDeny;
let dReopen;
let dReopenNoReason;
let dReopenUnknown;
let dEvidence;
let eShared;
let eAdminOnlyA;
let eAdminOnlyB;
let eFinal;
let tMoney;
let tPlain;
let tUnassigned;
let tBlocked;
let iMoney;
let iPlain;
let cManual;
let cSanctions;
let convDue;
let convNotDue;
let convUnresolvable;

beforeAll(async () => {
  if (!useDb) return;
  customerA = await makeUser('customer', 'Carol');
  helperB = await makeUser('helper', 'Hank');
  admin1 = await makeUser('super_admin', 'Ada');
  admin2 = await makeUser('super_admin', 'Ben');
  agentUserA = await makeUser('customer', 'Amy');
  agentUserB = await makeUser('customer', 'Brian');

  const { rows: [biz] } = await pool.query(
    `INSERT INTO businesses (business_name, user_id, is_active) VALUES ($1, $2, TRUE) RETURNING id`,
    [`SliceC Biz ${suffix()}`, customerA.id],
  );
  bizId = biz.id;
  const { rows: [emp] } = await pool.query(
    `INSERT INTO support_employers (kind, business_id) VALUES ('business', $1) RETURNING id`,
    [bizId],
  );
  employerId = emp.id;
  const { rows: [aA] } = await pool.query(
    `INSERT INTO support_agents (business_id, employer_id, user_id, role) VALUES ($1, $2, $3, 'agent') RETURNING id`,
    [bizId, employerId, agentUserA.id],
  );
  agentAId = aA.id;
  const { rows: [aB] } = await pool.query(
    `INSERT INTO support_agents (business_id, employer_id, user_id, role) VALUES ($1, $2, $3, 'supervisor') RETURNING id`,
    [bizId, employerId, agentUserB.id],
  );
  agentBId = aB.id;
  const { rows: [team] } = await pool.query(
    `INSERT INTO support_teams (business_id, team_name, manager_id) VALUES ($1, $2, NULL) RETURNING id`,
    [bizId, `SliceC Team ${suffix()}`],
  );
  teamNoManagerId = team.id;

  const { rows: [job] } = await pool.query(
    `INSERT INTO jobs (client_id, assigned_helper_id, title, description, status)
     VALUES ($1, $2, $3, $4, 'completed') RETURNING id`,
    [customerA.id, helperB.id, `SliceC Job ${suffix()}`, 'Test job for slice C disputes.'],
  );
  job1 = job.id;
  const { rows: [jobB] } = await pool.query(
    `INSERT INTO jobs (client_id, assigned_helper_id, title, description, status)
     VALUES ($1, $2, $3, $4, 'completed') RETURNING id`,
    [customerA.id, helperB.id, `SliceC Job2 ${suffix()}`, 'Second test job with no payment.'],
  );
  job2 = jobB.id;

  const { rows: [payment] } = await pool.query(
    `INSERT INTO payments (job_id, payer_id, payee_id, amount, status, escrow_status, refund_amount, stripe_refund_id, refunded_at)
     VALUES ($1, $2, $3, 100.00, 'refunded', 'refunded', 25.00, 're_slicec_test', NOW()) RETURNING id`,
    [job1, customerA.id, helperB.id],
  );
  paymentId = payment.id;

  const mkDispute = async (job, resolution, resolvedBy) => {
    const { rows: [d] } = await pool.query(
      `INSERT INTO disputes (job_id, raised_by, against_user, opened_by, reason, description, status,
                             resolution, resolved_by, refund_amount, resolved_at)
       VALUES ($1, $2, $3, $2, 'work_not_completed', 'Work was not completed as agreed.', 'resolved',
               $4, $5, $6, NOW()) RETURNING id`,
      [job, customerA.id, helperB.id, resolution, resolvedBy, resolution === 'helper_wins' ? null : 25.00],
    );
    return d.id;
  };
  dAppeal = await mkDispute(job1, 'helper_wins', admin1.id);
  dAppealDeny = await mkDispute(job1, 'helper_wins', admin1.id);
  dReopen = await mkDispute(job1, 'refund_customer', admin1.id);
  await pool.query('UPDATE disputes SET payment_id = $1 WHERE id = $2', [paymentId, dReopen]);
  dReopenNoReason = await mkDispute(job1, 'helper_wins', admin1.id);
  dReopenUnknown = await mkDispute(job2, 'refund_customer', admin1.id);

  const { rows: [dEv] } = await pool.query(
    `INSERT INTO disputes (job_id, raised_by, against_user, opened_by, reason, description, status)
     VALUES ($1, $2, $3, $2, 'work_not_completed', 'Evidence visibility fixture.', 'open') RETURNING id`,
    [job1, customerA.id, helperB.id],
  );
  dEvidence = dEv.id;
  const mkEvidence = async (submitter, visibility, isFinal) => {
    const { rows: [e] } = await pool.query(
      `INSERT INTO dispute_evidence (dispute_id, submitted_by, submitter_role, type, content, visibility, is_final)
       VALUES ($1, $2, 'client', 'text', $3, $4, $5) RETURNING id`,
      [dEvidence, submitter, `Evidence from ${submitter === customerA.id ? 'A' : 'B'} (${visibility})`, visibility, isFinal],
    );
    return e.id;
  };
  eShared = await mkEvidence(customerA.id, 'shared', false);
  eAdminOnlyA = await mkEvidence(customerA.id, 'admin_only', false);
  eAdminOnlyB = await mkEvidence(helperB.id, 'admin_only', false);
  eFinal = await mkEvidence(customerA.id, 'admin_only', true);

  // Support tickets (Q11).
  const mkTicket = async (overrides = {}) => {
    const { rows: [t] } = await pool.query(
      `INSERT INTO support_tickets (user_id, name, email, subject, status, assigned_to, created_at, metadata)
       VALUES ($1, 'Carol Tester', 'carol@example.invalid', $2, $3, $4, $5, $6::jsonb) RETURNING id`,
      [
        customerA.id,
        overrides.subject || `SliceC ticket ${suffix()}`,
        overrides.status || 'open',
        overrides.assigned_to === undefined ? admin2.id : overrides.assigned_to,
        overrides.created_at || new Date(),
        JSON.stringify(overrides.metadata || {}),
      ],
    );
    return t.id;
  };
  tMoney = await mkTicket({ subject: 'Refund never arrived' });
  await pool.query('UPDATE disputes SET support_ticket_id = $1 WHERE id = $2', [tMoney, dReopen]);
  tPlain = await mkTicket({ subject: 'Old untouched ticket', created_at: new Date(Date.now() - 50 * 60 * 60 * 1000) });
  tUnassigned = await mkTicket({ subject: 'Unassigned ticket', assigned_to: null });
  // Blocked ticket: its linked dispute is still open, so the checklist
  // can never pass while the dispute disagrees, even with a closing note.
  tBlocked = await mkTicket({ subject: 'Linked dispute still open' });
  await pool.query('UPDATE disputes SET support_ticket_id = $1 WHERE id = $2', [tBlocked, dEvidence]);

  // Incidents (Q11).
  const { rows: [inc] } = await pool.query(
    `INSERT INTO incident_log (type, severity, message, details, acknowledged_by, commander_id, resolution_notes, created_at)
     VALUES ('payment_error', 'critical', 'Payouts delayed', $1::jsonb, $2, $2, 'Service restored and verified.', $3)
     RETURNING id`,
    [JSON.stringify({ money_at_risk: true, money_owed_cents: 5000, root_cause: 'Stripe webhook delay', money_accounted_for: true }), admin2.id, utcWall(2 * 60 * 60 * 1000)],
  );
  iMoney = inc.id;
  const { rows: [inc2] } = await pool.query(
    `INSERT INTO incident_log (type, severity, message, details, acknowledged_by, commander_id)
     VALUES ('high_error_rate', 'warning', 'Elevated 5xx on search', '{}'::jsonb, $1, $1) RETURNING id`,
    [admin2.id],
  );
  iPlain = inc2.id;

  // Compliance cases (Q11).
  const mkCase = async (caseType, evidence) => {
    const { rows: [c] } = await pool.query(
      `INSERT INTO oxsteed_credit_compliance_cases (case_type, subject_type, subject_id, severity, status, evidence, sla_due_at, assigned_to, dedupe_key)
       VALUES ($1, 'customer', $2, 'medium', 'open', $3::jsonb, NOW() + INTERVAL '2 days', $4, $5) RETURNING id`,
      [caseType, customerA.id, JSON.stringify(evidence), admin2.id, `slicec-${suffix()}`],
    );
    return c.id;
  };
  cManual = await mkCase('manual', { notification_reference: 'notif-slicec-1' });
  cSanctions = await mkCase('sanctions_hit', {});

  // Escalation sweeper fixtures (item 30).
  const { rows: [pol] } = await pool.query(
    `INSERT INTO escalation_policies (business_id, policy_name, max_escalation_steps, is_active)
     VALUES ($1, $2, 3, TRUE) RETURNING id`,
    [bizId, `SliceC Policy ${suffix()}`],
  );
  policyId = pol.id;
  await pool.query(
    `INSERT INTO escalation_steps (policy_id, step_number, escalate_to_agent_id, wait_minutes)
     VALUES ($1, 1, $2, 5), ($1, 2, $3, 5)`,
    [policyId, agentAId, agentBId],
  );
  await pool.query(
    `INSERT INTO escalation_steps (policy_id, step_number, escalate_to_team_id, wait_minutes)
     VALUES ($1, 3, $2, 60)`,
    [policyId, teamNoManagerId],
  );
  const mkConversation = async (stepNumber, createdAgoMinutes) => {
    const { rows: [conv] } = await pool.query(
      `INSERT INTO support_conversations (business_id, customer_id, agent_id, subject, status)
       VALUES ($1, $2, $3, 'Escalated billing question', 'escalated') RETURNING id`,
      [bizId, customerA.id, agentAId],
    );
    await pool.query(
      `INSERT INTO escalation_history (conversation_id, business_id, escalation_policy_id, from_agent_id, to_agent_id, escalation_step_number, escalation_reason, execution_source, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'Manual escalation', 'manual', $7)`,
      [conv.id, bizId, policyId, agentAId, agentAId, stepNumber, utcWall(createdAgoMinutes * 60 * 1000)],
    );
    return conv.id;
  };
  convDue = await mkConversation(1, 10);
  convNotDue = await mkConversation(1, 1);
  // Step 3 (wait 60) is due 70 minutes after step 2, but its team has
  // no manager, so the target is unresolvable and nothing is stamped.
  convUnresolvable = await mkConversation(2, 70);
});

afterAll(async () => {
  if (!useDb) return;
  const clean = async (sql, params) => { try { await pool.query(sql, params); } catch (_) {} };
  const disputeIds = [dAppeal, dAppealDeny, dReopen, dReopenNoReason, dReopenUnknown, dEvidence];
  await clean(`DELETE FROM queue_closure_events WHERE item_id = ANY($1::text[])`, [[String(tMoney), String(tPlain), String(tUnassigned), String(tBlocked), String(iMoney), String(iPlain), String(cManual), String(cSanctions)]]);
  await clean(`DELETE FROM dispute_appeals WHERE dispute_id = ANY($1::int[])`, [disputeIds]);
  await clean(`DELETE FROM dispute_evidence WHERE dispute_id = ANY($1::int[])`, [disputeIds]);
  await clean(`DELETE FROM disputes WHERE id = ANY($1::int[])`, [disputeIds]);
  await clean(`DELETE FROM payments WHERE id = $1`, [paymentId]);
  await clean(`DELETE FROM support_tickets WHERE id = ANY($1::uuid[])`, [[tMoney, tPlain, tUnassigned, tBlocked]]);
  await clean(`DELETE FROM incident_log WHERE id = ANY($1::bigint[])`, [[iMoney, iPlain]]);
  await clean(`DELETE FROM oxsteed_credit_compliance_cases WHERE id = ANY($1::uuid[])`, [[cManual, cSanctions]]);
  await clean(`DELETE FROM escalation_history WHERE conversation_id = ANY($1::uuid[])`, [[convDue, convNotDue, convUnresolvable]]);
  await clean(`DELETE FROM support_conversations WHERE id = ANY($1::uuid[])`, [[convDue, convNotDue, convUnresolvable]]);
  await clean(`DELETE FROM escalation_steps WHERE policy_id = $1`, [policyId]);
  await clean(`DELETE FROM escalation_policies WHERE id = $1`, [policyId]);
  await clean(`DELETE FROM support_teams WHERE id = $1`, [teamNoManagerId]);
  await clean(`DELETE FROM support_agents WHERE id = ANY($1::uuid[])`, [[agentAId, agentBId]]);
  await clean(`DELETE FROM support_employers WHERE id = $1`, [employerId]);
  await clean(`DELETE FROM businesses WHERE id = $1`, [bizId]);
  await clean(`DELETE FROM jobs WHERE id = ANY($1::uuid[])`, [[job1, job2]]);
  await clean(`DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, [[customerA.id, helperB.id, admin1.id, admin2.id, agentUserA.id, agentUserB.id]]);
  await clean(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[customerA.id, helperB.id, admin1.id, admin2.id, agentUserA.id, agentUserB.id]]);
  await pool.end();
});

// ── 27. Appeal / reopen ──────────────────────────────────────────

describeDb('item 27: dispute appeal and reopen', () => {
  test('a party appeals a resolved dispute; a second appeal is refused', async () => {
    const { res, nextError } = await call(disputeAppealController.submitAppeal, {
      user: { id: customerA.id, role: 'customer' },
      params: { disputeId: String(dAppeal) },
      body: { reason: APPEAL_REASON },
    });
    expect(nextError).toBeNull();
    expect(res._status).toBe(201);
    expect(res._body.disputeStatus).toBe('appeal_pending');
    const { rows } = await pool.query('SELECT status FROM disputes WHERE id = $1', [dAppeal]);
    expect(rows[0].status).toBe('appeal_pending');

    const second = await call(disputeAppealController.submitAppeal, {
      user: { id: customerA.id, role: 'customer' },
      params: { disputeId: String(dAppeal) },
      body: { reason: APPEAL_REASON },
    });
    expect(second.nextError).toMatchObject({ status: 409, code: 'appeal_already_pending' });
  });

  test('the resolving admin cannot decide the appeal; another admin approves it', async () => {
    const { rows: [appeal] } = await pool.query(
      'SELECT id FROM dispute_appeals WHERE dispute_id = $1 AND status = $2', [dAppeal, 'pending'],
    );
    const selfDecide = await call(disputeAppealController.decideAppeal, {
      user: { id: admin1.id, role: 'super_admin' },
      params: { appealId: appeal.id },
      body: { decision: 'approved', note: 'Trying to decide my own decision.' },
    });
    expect(selfDecide.res._status).toBe(409);
    expect(selfDecide.res._body.code).toBe('appeal_self_decision_forbidden');

    const other = await call(disputeAppealController.decideAppeal, {
      user: { id: admin2.id, role: 'super_admin' },
      params: { appealId: appeal.id },
      body: { decision: 'approved', note: 'Fresh look warranted.' },
    });
    expect(other.res._status).toBe(200);
    expect(other.res._body.dispute.status).toBe('under_review');
    const { rows } = await pool.query('SELECT status FROM disputes WHERE id = $1', [dAppeal]);
    expect(rows[0].status).toBe('under_review');
  });

  test('a denied appeal returns the dispute to resolved', async () => {
    const filed = await call(disputeAppealController.submitAppeal, {
      user: { id: customerA.id, role: 'customer' },
      params: { disputeId: String(dAppealDeny) },
      body: { reason: APPEAL_REASON },
    });
    expect(filed.res._status).toBe(201);
    const denied = await call(disputeAppealController.decideAppeal, {
      user: { id: admin2.id, role: 'super_admin' },
      params: { appealId: filed.res._body.appeal.id },
      body: { decision: 'denied', note: 'Original decision stands.' },
    });
    expect(denied.res._status).toBe(200);
    expect(denied.res._body.dispute.status).toBe('resolved');
  });

  test('reopen of a resolved refund dispute records the refund state and moves no money', async () => {
    const before = await pool.query('SELECT status, refund_amount, stripe_refund_id FROM payments WHERE id = $1', [paymentId]);
    const { res } = await call(disputeAdminController.reopenDispute, {
      user: { id: admin2.id, role: 'super_admin' },
      params: { disputeId: String(dReopen) },
      body: { reason: REOPEN_REASON },
    });
    expect(res._status).toBe(200);
    expect(res._body.dispute.status).toBe('open');
    const { rows } = await pool.query(
      'SELECT status, reopen_reason, reopened_by, refund_state, refund_state_confirmed_at FROM disputes WHERE id = $1',
      [dReopen],
    );
    expect(rows[0].status).toBe('open');
    expect(rows[0].reopen_reason).toBe(REOPEN_REASON);
    expect(String(rows[0].reopened_by)).toBe(String(admin2.id));
    const refundState = JSON.parse(rows[0].refund_state);
    expect(refundState.payment_id).toBe(paymentId);
    expect(refundState.payment_status).toBe('refunded');
    expect(refundState.refund_amount).toBe('25.00');
    expect(rows[0].refund_state_confirmed_at).not.toBeNull();
    // The payment row itself is untouched: reopen moves no money.
    const after = await pool.query('SELECT status, refund_amount, stripe_refund_id FROM payments WHERE id = $1', [paymentId]);
    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  test('reopen without a reason is refused', async () => {
    const { res } = await call(disputeAdminController.reopenDispute, {
      user: { id: admin2.id, role: 'super_admin' },
      params: { disputeId: String(dReopenNoReason) },
      body: { reason: '' },
    });
    expect(res._status).toBe(400);
    const { rows } = await pool.query('SELECT status FROM disputes WHERE id = $1', [dReopenNoReason]);
    expect(rows[0].status).toBe('resolved');
  });

  test('reopen fails closed when a refund resolution has no readable payment', async () => {
    const { res } = await call(disputeAdminController.reopenDispute, {
      user: { id: admin2.id, role: 'super_admin' },
      params: { disputeId: String(dReopenUnknown) },
      body: { reason: REOPEN_REASON },
    });
    expect(res._status).toBe(409);
    expect(res._body.code).toBe('dispute_refund_state_unknown');
  });
});

// ── 28. Evidence visibility ──────────────────────────────────────

describeDb('item 28: evidence visibility', () => {
  test('a counterparty sees shared plus own evidence only; an admin sees all', async () => {
    const asCounterparty = await call(disputeController.getDispute, {
      user: { id: helperB.id, role: 'helper' },
      params: { disputeId: String(dEvidence) },
    });
    expect(asCounterparty.nextError).toBeNull();
    expect(asCounterparty.res._body.evidence.map((e) => String(e.id)).sort()).toEqual(
      [String(eShared), String(eAdminOnlyB)].sort(),
    );

    const asSubmitter = await call(disputeController.getDispute, {
      user: { id: customerA.id, role: 'customer' },
      params: { disputeId: String(dEvidence) },
    });
    expect(asSubmitter.nextError).toBeNull();
    expect(asSubmitter.res._body.evidence.map((e) => String(e.id)).sort()).toEqual(
      [String(eShared), String(eAdminOnlyA), String(eFinal)].sort(),
    );

    const asAdmin = await call(disputeController.getDispute, {
      user: { id: admin1.id, role: 'super_admin' },
      params: { disputeId: String(dEvidence) },
    });
    expect(asAdmin.nextError).toBeNull();
    expect(asAdmin.res._body.evidence).toHaveLength(4);
  });

  test('a counterparty cannot share the other party evidence; the submitter can', async () => {
    const forbidden = await call(disputeController.setEvidenceVisibility, {
      user: { id: helperB.id, role: 'helper' },
      params: { disputeId: String(dEvidence), evidenceId: String(eAdminOnlyA) },
      body: { visibility: 'shared' },
    });
    expect(forbidden.nextError).toMatchObject({ status: 403 });

    const shared = await call(disputeController.setEvidenceVisibility, {
      user: { id: customerA.id, role: 'customer' },
      params: { disputeId: String(dEvidence), evidenceId: String(eAdminOnlyA) },
      body: { visibility: 'shared' },
    });
    expect(shared.nextError).toBeNull();
    expect(shared.res._body.evidence.visibility).toBe('shared');
    expect(shared.res._body.evidence.shared_by).toBeTruthy();

    const asCounterparty = await call(disputeController.getDispute, {
      user: { id: helperB.id, role: 'helper' },
      params: { disputeId: String(dEvidence) },
    });
    expect(asCounterparty.res._body.evidence.map((e) => String(e.id))).toContain(String(eAdminOnlyA));

    // Unshare again so later tests see the original state.
    await call(disputeController.setEvidenceVisibility, {
      user: { id: admin1.id, role: 'super_admin' },
      params: { disputeId: String(dEvidence), evidenceId: String(eAdminOnlyA) },
      body: { visibility: 'admin_only' },
    });
  });

  test('visibility-only change works on finalized evidence; content change is still blocked', async () => {
    const toggled = await call(disputeController.setEvidenceVisibility, {
      user: { id: admin1.id, role: 'super_admin' },
      params: { disputeId: String(dEvidence), evidenceId: String(eFinal) },
      body: { visibility: 'shared' },
    });
    expect(toggled.nextError).toBeNull();
    expect(toggled.res._body.evidence.visibility).toBe('shared');

    await expect(pool.query(
      'UPDATE dispute_evidence SET content = $1 WHERE id = $2', ['Tampered content', eFinal],
    )).rejects.toThrow(/immutable after finalization/i);
  });
});

// ── 29. Callback requests ────────────────────────────────────────

describeDb('item 29: callback requests', () => {
  let callbackId;

  test('a user requests a callback; an invalid timezone is refused', async () => {
    const bad = await call(supportCallbackController.requestCallback, {
      user: { id: customerA.id, role: 'customer' },
      body: { phone: '+1 555 010 0000', timezone: 'Not/AZone', requested_window: 'Tomorrow 9-11am' },
    });
    expect(bad.res._status).toBe(400);
    expect(bad.res._body.fields.timezone).toBeTruthy();

    const ok = await call(supportCallbackController.requestCallback, {
      user: { id: customerA.id, role: 'customer' },
      body: { phone: '+1 555 010 0000', timezone: 'America/New_York', requested_window: 'Tomorrow 9-11am' },
    });
    expect(ok.res._status).toBe(201);
    expect(ok.res._body.callback.channel).toBe('in_app');
    expect(ok.res._body.callback.status).toBe('pending');
    callbackId = ok.res._body.callback.id;
  });

  test('the agent queue lists the request and moves it pending to contacted to completed', async () => {
    const list = await call(supportCallbackController.listCallbacks, {
      user: { id: admin2.id, role: 'super_admin' },
      query: { status: 'pending' },
    });
    expect(list.res._status).toBe(200);
    expect(list.res._body.callbacks.map((c) => String(c.id))).toContain(String(callbackId));

    const contacted = await call(supportCallbackController.updateCallback, {
      user: { id: admin2.id, role: 'super_admin' },
      params: { id: String(callbackId) },
      body: { status: 'contacted' },
    });
    expect(contacted.res._status).toBe(200);
    expect(contacted.res._body.callback.status).toBe('contacted');
    expect(contacted.res._body.callback.contacted_at).not.toBeNull();

    const bad = await call(supportCallbackController.updateCallback, {
      user: { id: admin2.id, role: 'super_admin' },
      params: { id: String(callbackId) },
      body: { status: 'pending' },
    });
    expect(bad.res._status).toBe(409);

    const done = await call(supportCallbackController.updateCallback, {
      user: { id: admin2.id, role: 'super_admin' },
      params: { id: String(callbackId) },
      body: { status: 'completed' },
    });
    expect(done.res._status).toBe(200);
    expect(done.res._body.callback.completed_at).not.toBeNull();
  });
});

// ── 30. Escalation sweeper ───────────────────────────────────────

describeDb('item 30: escalation sweeper', () => {
  test('a due step executes, a not-due step is skipped, an unresolvable target is not stamped', async () => {
    const result = await runEscalationPolicySweeperJob(pool);
    expect(result.executed).toBe(1);
    expect(result.failed).toBe(0);

    const { rows: dueRows } = await pool.query(
      `SELECT escalation_step_number, execution_source, to_agent_id FROM escalation_history
        WHERE conversation_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [convDue],
    );
    expect(dueRows[0].escalation_step_number).toBe(2);
    expect(dueRows[0].execution_source).toBe('sweeper');
    expect(String(dueRows[0].to_agent_id)).toBe(String(agentBId));
    // The sweeper never reassigns: the conversation still points at agent A.
    const { rows: [conv] } = await pool.query(
      'SELECT agent_id FROM support_conversations WHERE id = $1', [convDue],
    );
    expect(String(conv.agent_id)).toBe(String(agentAId));
    // The step target was notified.
    const { rows: notifs } = await pool.query(
      `SELECT id FROM notifications WHERE user_id = $1 AND type = 'support_escalation_step_due'`,
      [agentUserB.id],
    );
    expect(notifs.length).toBeGreaterThan(0);

    // Not due: no step-2 row for the fresh escalation.
    const { rows: notDueRows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM escalation_history WHERE conversation_id = $1 AND escalation_step_number = 2',
      [convNotDue],
    );
    expect(notDueRows[0].n).toBe(0);
    // Unresolvable: no step-3 row was stamped.
    const { rows: unresRows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM escalation_history WHERE conversation_id = $1 AND escalation_step_number = 3',
      [convUnresolvable],
    );
    expect(unresRows[0].n).toBe(0);
  });

  test('a second sweep does not re-fire the executed step', async () => {
    const before = await pool.query(
      'SELECT COUNT(*)::int AS n FROM escalation_history WHERE conversation_id = $1 AND escalation_step_number = 2',
      [convDue],
    );
    await sweepEscalationPolicies(pool);
    const after = await pool.query(
      'SELECT COUNT(*)::int AS n FROM escalation_history WHERE conversation_id = $1 AND escalation_step_number = 2',
      [convDue],
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });
});

// ── 32. Q6 release auto-record ───────────────────────────────────

describeDb('item 32: automated release-history recording', () => {
  const TEST_SHA = 'a'.repeat(40);
  const OLD_ENV = { COMMIT_SHA: process.env.COMMIT_SHA, GIT_SHA: process.env.GIT_SHA, SOURCE_COMMIT: process.env.SOURCE_COMMIT };

  test('the running release is recorded once, then reported already recorded', async () => {
    process.env.COMMIT_SHA = TEST_SHA;
    delete process.env.GIT_SHA;
    delete process.env.SOURCE_COMMIT;
    expect(getReleaseMetadata().gitSha).toBe(TEST_SHA);

    const first = await recordCurrentReleaseIfNew(pool);
    expect(first.recorded).toBe(true);
    expect(first.release.source).toBe('auto');
    expect(first.release.commit_sha).toBe(TEST_SHA);

    const second = await recordCurrentReleaseIfNew(pool);
    expect(second).toEqual({ recorded: false, reason: 'already_recorded' });

    const { rows } = await pool.query(
      "SELECT COUNT(*)::int AS n FROM release_history WHERE commit_sha = $1 AND source = 'auto' AND status = 'deployed'",
      [TEST_SHA],
    );
    expect(rows[0].n).toBe(1);
    await pool.query('DELETE FROM release_history WHERE commit_sha = $1', [TEST_SHA]);
  });

  afterAll(() => {
    if (OLD_ENV.COMMIT_SHA === undefined) delete process.env.COMMIT_SHA;
    else process.env.COMMIT_SHA = OLD_ENV.COMMIT_SHA;
    if (OLD_ENV.GIT_SHA === undefined) delete process.env.GIT_SHA;
    else process.env.GIT_SHA = OLD_ENV.GIT_SHA;
    if (OLD_ENV.SOURCE_COMMIT === undefined) delete process.env.SOURCE_COMMIT;
    else process.env.SOURCE_COMMIT = OLD_ENV.SOURCE_COMMIT;
  });
});

// ── 33. Q11 closure model ────────────────────────────────────────

describeDb('item 33: Q11 closure model', () => {
  // The item-27 reopen test leaves dReopen open; the money-ticket close
  // test needs its linked dispute resolved again (linked_records_agree).
  beforeAll(async () => {
    await pool.query("UPDATE disputes SET status = 'resolved' WHERE id = $1", [dReopen]);
  });

  test('the overview shows owner, age, band, and an unassigned fallback with no owner', async () => {
    const items = await queueClosure.getQueueOverview(pool, 'support', {});
    const plain = items.find((i) => String(i.id) === String(tPlain));
    expect(plain).toBeTruthy();
    expect(plain.owner.id).toBe(String(admin2.id));
    expect(plain.band).toBe(3);
    expect(plain.overdue).toBe(true);
    expect(plain.ageMs).toBeGreaterThan(49 * 60 * 60 * 1000);

    const unassigned = items.find((i) => String(i.id) === String(tUnassigned));
    expect(unassigned.owner.unassigned).toBe(true);
    expect(unassigned.owner.name).toBe('Queue lead (unassigned)');
    expect(unassigned.overdue).toBe(true);

    const overdueOnly = await queueClosure.getQueueOverview(pool, 'support', { overdueOnly: true });
    expect(overdueOnly.map((i) => String(i.id))).toContain(String(tPlain));
  });

  test('an incident with money at risk sits at band 3 and needs a second person', async () => {
    const items = await queueClosure.getQueueOverview(pool, 'incident', {});
    const row = items.find((i) => String(i.id) === String(iMoney));
    expect(row).toBeTruthy();
    expect(row.band).toBe(3);
    expect(row.moneyInvolved).toBe(true);
    expect(row.checklist.total).toBe(4);
    const checklist = await queueClosure.getClosureChecklist(pool, 'incident', iMoney);
    expect(checklist.secondPersonRequired).toBe(true);
    expect(checklist.missing).toEqual(['second_person_verified']);
  });

  test('the support checklist names what is missing and blocks the close', async () => {
    const checklist = await queueClosure.getClosureChecklist(pool, 'support', tPlain);
    expect(checklist.canClose).toBe(false);
    expect(checklist.missing).toContain('request_resolved');
    expect(checklist.missing).toContain('closing_note');

    // A closing note alone cannot close a ticket whose linked dispute
    // still disagrees: the block names the missing condition.
    const blocked = await queueClosure.getClosureChecklist(pool, 'support', tBlocked, {
      closingNote: 'Looked into it and resolved the request.',
      rootCause: 'Dispute still open on the same job',
    });
    expect(blocked.missing).toEqual(['linked_records_agree']);
    await expect(queueClosure.closeQueueItem(pool, 'support', tBlocked, { id: admin1.id, role: 'super_admin' }, {
      closingNote: 'Looked into it and resolved the request.',
      rootCause: 'Dispute still open on the same job',
      req: null,
    })).rejects.toMatchObject({ code: 'queue_closure_blocked' });
  });

  test('a money-involved ticket cannot be closed by its owner; another admin closes it', async () => {
    const byOwner = queueClosure.closeQueueItem(pool, 'support', tMoney, { id: admin2.id, role: 'super_admin' }, {
      closingNote: 'Refund confirmed with the payment record, reference re_slicec_test.',
      rootCause: 'Helper did not show up for the job',
      moneyReference: 're_slicec_test',
      req: null,
    });
    await expect(byOwner).rejects.toMatchObject({ code: 'queue_closure_second_person_required' });

    const closed = await queueClosure.closeQueueItem(pool, 'support', tMoney, { id: admin1.id, role: 'super_admin' }, {
      closingNote: 'Refund confirmed with the payment record, reference re_slicec_test.',
      rootCause: 'Helper did not show up for the job',
      moneyReference: 're_slicec_test',
      req: null,
    });
    expect(closed.ticket.status).toBe('resolved');
    const { rows } = await pool.query(
      "SELECT event_type FROM queue_closure_events WHERE queue = 'support' AND item_id = $1 AND event_type = 'closed'",
      [String(tMoney)],
    );
    expect(rows.length).toBe(1);
  });

  test('reopen, reassign, and escalate keep a named owner and never leave the item ownerless', async () => {
    const reopened = await queueClosure.reopenQueueItem(pool, 'support', tMoney, { id: admin1.id, role: 'super_admin' }, {
      reason: 'The customer reports the refund has still not arrived.',
      req: null,
    });
    expect(reopened.status).toBe('open');

    const reassigned = await queueClosure.reassignQueueItem(pool, 'support', tMoney, { id: admin1.id, role: 'super_admin' }, {
      toOwnerId: admin1.id,
      reason: 'Taking over while Ben is out.',
    });
    expect(String(reassigned.toOwnerId)).toBe(String(admin1.id));
    const { rows: [ticket] } = await pool.query('SELECT assigned_to FROM support_tickets WHERE id = $1', [tMoney]);
    expect(String(ticket.assigned_to)).toBe(String(admin1.id));

    const escalated = await queueClosure.escalateQueueItem(pool, 'support', tMoney, { id: admin1.id, role: 'super_admin' }, {
      reason: 'Refund still missing after reopen.',
    });
    expect(escalated.band).toBeGreaterThanOrEqual(2);
    const { rows: [after] } = await pool.query('SELECT assigned_to FROM support_tickets WHERE id = $1', [tMoney]);
    expect(String(after.assigned_to)).toBe(String(admin1.id));
  });

  test('incident verification refuses the commander and accepts a second person, then closes', async () => {
    const byCommander = await incidentStore.verifyIncident(iMoney, admin2.id, { rootCause: 'Stripe webhook delay' });
    expect(byCommander).toBeNull();

    const verified = await incidentStore.verifyIncident(iMoney, admin1.id, { rootCause: 'Stripe webhook delay' });
    expect(verified).not.toBeNull();
    expect(String(verified.verified_by)).toBe(String(admin1.id));

    const byOwner = queueClosure.closeQueueItem(pool, 'incident', iMoney, { id: admin2.id, role: 'super_admin' }, {
      closingNote: 'Service restored, customers accounted for, root cause recorded.',
      req: null,
    });
    await expect(byOwner).rejects.toMatchObject({ code: 'queue_closure_second_person_required' });

    const closed = await queueClosure.closeQueueItem(pool, 'incident', iMoney, { id: admin1.id, role: 'super_admin' }, {
      closingNote: 'Service restored, customers accounted for, root cause recorded.',
      req: null,
    });
    expect(closed.incident.resolved_at).not.toBeNull();

    const reopened = await queueClosure.reopenQueueItem(pool, 'incident', iMoney, { id: admin1.id, role: 'super_admin' }, {
      reason: 'Error rate spiked again after the fix.',
      req: null,
    });
    expect(reopened.status).toBe('open');
    const { rows: [row] } = await pool.query('SELECT resolved_at, verified_by FROM incident_log WHERE id = $1', [iMoney]);
    expect(row.resolved_at).toBeNull();
    expect(row.verified_by).toBeNull();
  });

  test('a compliance close without step-up is refused; a non-super-admin close is refused', async () => {
    await expect(queueClosure.closeQueueItem(pool, 'compliance', cManual, { id: admin2.id, role: 'super_admin' }, {
      closingNote: 'Reviewed the manual report and recorded the decision.',
      req: null,
    })).rejects.toMatchObject({ code: 'queue_closure_stepup_required' });

    const { res } = await call(queueClosureController.closeItem, {
      user: { id: admin2.id, role: 'admin' },
      params: { queue: 'compliance', id: String(cManual) },
      body: { closingNote: 'Reviewed the manual report and recorded the decision.' },
    });
    expect(res._status).toBe(403);
    expect(res._body.code).toBe('queue_closure_super_admin_required');
  });

  test('a resolved compliance case is terminal and cannot be reopened', async () => {
    await expect(queueClosure.reopenQueueItem(pool, 'compliance', cManual, { id: admin2.id, role: 'super_admin' }, {
      reason: 'New information arrived about this case.',
      req: null,
    })).rejects.toMatchObject({ code: 'queue_item_terminal' });
  });

  test('a sanctions case needs a second person and a linked notification', async () => {
    const checklist = await queueClosure.getClosureChecklist(pool, 'compliance', cSanctions);
    expect(checklist.secondPersonRequired).toBe(true);
    expect(checklist.missing).toContain('customer_notified');
    expect(checklist.missing).toContain('decision_recorded');
  });
});

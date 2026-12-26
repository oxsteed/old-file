'use strict';

/**
 * Audit auto-fix 2026-12-14 admin slice B:
 * - ADMIN-NEW-1: pending external payout evidence is withdrawn inside
 *   the amount-adjustment transaction, and attestation re-checks the
 *   recorder against the current approver.
 * - ADMIN-NEW-2: support closure evidence cannot be overwritten by a
 *   status replay; same evidence is an idempotent no-op, gap-filling
 *   stamps write a ticket event and an admin audit row, different
 *   evidence on a resolved/closed ticket is refused.
 * - ADMIN-NEW-3: compliance transition assignedTo must be an eligible
 *   owner (active admin + global manage_financials, super-admin exempt
 *   from the grant), same semantics as queue reassign.
 * (ADMIN-B4 / D-2115 destination fail-closed is pinned in
 * deliveryDriverPayoutSeparation.test.js.)
 */

const { mockQuery, resetMocks } = require('./setup');

const mockHasGlobalGrant = jest.fn();
jest.mock('../middleware/adminAuth', () => ({
  ...jest.requireActual('../middleware/adminAuth'),
  hasGlobalGrant: (...args) => mockHasGlobalGrant(...args),
}));

const { adjustPayout } = require('../services/deliveryPayoutAdjustmentService');
const { attestExternalEvidence } = require('../services/deliveryDriverPayoutService');
const { transitionTicket } = require('../services/supportCaseLifecycleService');
const { transitionComplianceCase } = require('../services/complianceCaseService');

beforeEach(() => {
  resetMocks();
  mockHasGlobalGrant.mockReset();
  mockQuery.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
});

// ─── ADMIN-NEW-1 ──────────────────────────────────────────────────────

describe('ADMIN-NEW-1 payout adjustment withdraws pending evidence', () => {
  function adjustClient({ evidenceStatus = 'pending_attestation' } = {}) {
    const state = {
      payout: {
        id: 42, driver_user_id: 'driver-1', payout_cents: 2500,
        status: 'approved', approved_by_user_id: 'approver-1',
      },
      evidence: {
        id: 7, payout_id: 42, status: evidenceStatus,
        recorded_by_user_id: 'recorder-1', amount_cents: 2500,
      },
      queries: [],
    };
    const client = {
      state,
      query: async (sql, params) => {
        state.queries.push(sql);
        if (sql.includes('SELECT * FROM delivery_driver_payouts WHERE id = $1')) {
          return { rows: [state.payout] };
        }
        if (sql.includes('UPDATE delivery_driver_payout_external_evidence')) {
          if (state.evidence.status !== 'pending_attestation') return { rows: [] };
          state.evidence = {
            ...state.evidence, status: 'withdrawn', withdrawn_by_user_id: params[1],
          };
          return { rows: [state.evidence] };
        }
        if (sql.includes('INSERT INTO delivery_payout_adjustments')) {
          return { rows: [{ id: 3, payout_id: params[0], new_payout_cents: params[2] }] };
        }
        if (sql.includes('UPDATE delivery_driver_payouts')) {
          state.payout = {
            ...state.payout, payout_cents: params[1], status: 'accrued',
            approved_by_user_id: null,
          };
          return { rows: [state.payout] };
        }
        throw new Error(`Unexpected query: ${sql.slice(0, 120)}`);
      },
    };
    return client;
  }

  test('adjusting withdraws pending evidence and resets approval in one call', async () => {
    const client = adjustClient();
    const { payout, withdrawnEvidence } = await adjustPayout(
      client, 42, 'adjuster-1', 3000, 'correcting the delivery fee amount',
    );
    expect(payout.status).toBe('accrued');
    expect(payout.approved_by_user_id).toBeNull();
    expect(withdrawnEvidence.status).toBe('withdrawn');
    expect(withdrawnEvidence.withdrawn_by_user_id).toBe('adjuster-1');
    expect(client.state.evidence.status).toBe('withdrawn');
  });

  test('adjusting with no pending evidence still works and reports none withdrawn', async () => {
    const client = adjustClient({ evidenceStatus: 'withdrawn' });
    const { payout, withdrawnEvidence } = await adjustPayout(
      client, 42, 'adjuster-1', 3000, 'correcting the delivery fee amount',
    );
    expect(payout.payout_cents).toBe(3000);
    expect(withdrawnEvidence).toBeNull();
  });

  test('attestation refuses when the recorder is now the approver', async () => {
    // Legacy shape the old code allowed: evidence recorded while someone
    // else approved, then approval reset and the recorder re-approved.
    const payout = {
      id: 42, driver_user_id: 'driver-1', payout_cents: 2500,
      status: 'approved', approved_by_user_id: 'recorder-1',
    };
    const evidence = {
      id: 7, payout_id: 42, status: 'pending_attestation',
      recorded_by_user_id: 'recorder-1', amount_cents: 2500,
      reference: 'venmo-txn-12345',
    };
    const client = {
      query: async (sql) => {
        if (sql.includes('SELECT * FROM delivery_driver_payouts WHERE id = $1')) {
          return { rows: [payout] };
        }
        if (sql.includes('FROM delivery_driver_payout_external_evidence')) {
          return { rows: [evidence] };
        }
        throw new Error(`Unexpected query: ${sql.slice(0, 120)}`);
      },
    };
    await expect(attestExternalEvidence(client, 42, 'attestor-1'))
      .rejects.toMatchObject({ code: 'driver_payout_evidence_recorder_is_approver', statusCode: 403 });
    expect(payout.status).toBe('approved');
  });
});

// ─── ADMIN-NEW-2 ──────────────────────────────────────────────────────

describe('ADMIN-NEW-2 support closure evidence replay', () => {
  const actor = { id: 'admin-1', role: 'admin' };
  const evidence = {
    resolutionSummary: 'Fixed the thing properly',
    moneyReference: 'ref-1',
    rootCause: 'stale cache',
  };
  const recordedMetadata = {
    resolution_summary: 'Fixed the thing properly',
    money_reference: 'ref-1',
    root_cause: 'stale cache',
  };

  function mockTicket({ status = 'resolved', metadata = recordedMetadata } = {}) {
    const calls = [];
    mockQuery.mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      if (/SELECT t\.\*/.test(sql)) {
        return {
          rows: [{
            id: 't-1', user_id: 'u-1', status, metadata, preferred_language: 'en',
          }],
        };
      }
      if (/SET metadata = COALESCE/.test(sql)) {
        return {
          rows: [{
            id: 't-1',
            status,
            metadata: {
              ...metadata,
              resolution_summary: params[1] ?? metadata?.resolution_summary ?? null,
              money_reference: params[2] ?? metadata?.money_reference ?? null,
              root_cause: params[3] ?? metadata?.root_cause ?? null,
            },
          }],
        };
      }
      if (/INSERT INTO support_conversation_lifecycle_events/.test(sql)) return { rows: [{ id: 'evt-1' }] };
      return { rows: [] };
    });
    return calls;
  }

  const writes = (calls) => calls.filter(({ sql }) => /^(UPDATE|INSERT)/.test(sql.trim()));

  test('replay with identical evidence is an idempotent no-op', async () => {
    const calls = mockTicket();
    const result = await transitionTicket({
      ticketId: 't-1', actor, status: 'resolved', closureEvidence: evidence,
    });
    expect(result.replayed).toBe(true);
    expect(result.ticket.metadata).toEqual(recordedMetadata);
    expect(writes(calls)).toHaveLength(0);
  });

  test('replay with different evidence on a resolved ticket is refused, nothing written', async () => {
    const calls = mockTicket();
    await expect(transitionTicket({
      ticketId: 't-1',
      actor,
      status: 'resolved',
      closureEvidence: { ...evidence, rootCause: 'a different story' },
    })).rejects.toMatchObject({ code: 'ticket_closure_evidence_conflict', statusCode: 409 });
    expect(writes(calls)).toHaveLength(0);
  });

  test('different evidence on the resolved-to-closed leg is also refused', async () => {
    const calls = mockTicket();
    await expect(transitionTicket({
      ticketId: 't-1',
      actor,
      status: 'closed',
      closureEvidence: { ...evidence, resolutionSummary: 'rewritten summary' },
    })).rejects.toMatchObject({ code: 'ticket_closure_evidence_conflict', statusCode: 409 });
    expect(writes(calls)).toHaveLength(0);
  });

  test('gap-filling replay stamps with a ticket event and an admin audit row', async () => {
    const calls = mockTicket({ metadata: { resolution_summary: 'Fixed the thing properly' } });
    const result = await transitionTicket({
      ticketId: 't-1', actor, status: 'resolved', closureEvidence: evidence,
    });
    expect(result.replayed).toBe(true);
    expect(result.ticket.metadata.root_cause).toBe('stale cache');
    expect(result.ticket.metadata.money_reference).toBe('ref-1');
    const eventInsert = calls.find(({ sql }) => sql.includes('INSERT INTO support_conversation_lifecycle_events'));
    expect(eventInsert.sql).toContain('closure_evidence_stamped');
    const auditInsert = calls.find(({ sql }) => sql.includes('INSERT INTO admin_audit_log'));
    expect(auditInsert).toBeTruthy();
    expect(JSON.stringify(auditInsert.params)).toContain('support_ticket_closure_evidence_stamped');
  });

  test('replay with no evidence stays a plain no-op', async () => {
    const calls = mockTicket();
    const result = await transitionTicket({ ticketId: 't-1', actor, status: 'resolved' });
    expect(result.replayed).toBe(true);
    expect(writes(calls)).toHaveLength(0);
  });
});

// ─── ADMIN-NEW-3 ──────────────────────────────────────────────────────

describe('ADMIN-NEW-3 compliance transition assignee eligibility', () => {
  const caseRow = {
    id: 'case-1', case_type: 'sanctions_hit', subject_type: 'customer',
    subject_id: 'cust-1', severity: 'high', status: 'open',
    evidence: {}, sla_due_at: null, assigned_to: null,
    resolved_by: null, resolved_at: null, resolution_note: null,
    dedupe_key: 'k-1', created_at: null, updated_at: null,
  };

  function mockCase({ assignee = null } = {}) {
    const calls = [];
    mockQuery.mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('FROM oxsteed_credit_compliance_cases') && sql.includes('FOR UPDATE')) {
        return { rows: [caseRow] };
      }
      if (sql.includes('FROM users WHERE id = $1')) {
        return { rows: assignee ? [assignee] : [] };
      }
      if (sql.includes('UPDATE oxsteed_credit_compliance_cases')) {
        return { rows: [{ ...caseRow, status: params[1], assigned_to: params[2] }] };
      }
      return { rows: [] };
    });
    return calls;
  }

  const transition = (assignedTo) => transitionComplianceCase({
    caseId: 'case-1',
    toStatus: 'investigating',
    actorUserId: 'super-1',
    reason: 'taking this case into investigation',
    assignedTo,
  });

  test('assigning to a non-admin is refused and the case is untouched', async () => {
    const calls = mockCase({ assignee: { id: 'user-9', role: 'customer', is_active: true } });
    await expect(transition('user-9'))
      .rejects.toMatchObject({ code: 'credit_case_assignee_ineligible', statusCode: 400 });
    expect(calls.some(({ sql }) => sql.includes('UPDATE oxsteed_credit_compliance_cases'))).toBe(false);
    expect(mockHasGlobalGrant).not.toHaveBeenCalled();
  });

  test('assigning to an inactive admin is refused', async () => {
    mockCase({ assignee: { id: 'admin-9', role: 'admin', is_active: false } });
    await expect(transition('admin-9'))
      .rejects.toMatchObject({ code: 'credit_case_assignee_ineligible', statusCode: 400 });
  });

  test('assigning to an admin without the manage_financials grant is refused', async () => {
    mockCase({ assignee: { id: 'admin-9', role: 'admin', is_active: true } });
    mockHasGlobalGrant.mockResolvedValue(false);
    await expect(transition('admin-9'))
      .rejects.toMatchObject({ code: 'credit_case_assignee_ineligible', statusCode: 400 });
    expect(mockHasGlobalGrant).toHaveBeenCalledWith('admin-9', 'manage_financials');
  });

  test('assigning to an unknown user is a 404', async () => {
    mockCase({ assignee: null });
    await expect(transition('ghost-1'))
      .rejects.toMatchObject({ code: 'credit_case_assignee_not_found', statusCode: 404 });
  });

  test('assigning to an active admin with the grant succeeds', async () => {
    mockCase({ assignee: { id: 'admin-9', role: 'admin', is_active: true } });
    mockHasGlobalGrant.mockResolvedValue(true);
    const { case: updated } = await transition('admin-9');
    expect(updated.status).toBe('investigating');
    expect(updated.assignedTo).toBe('admin-9');
  });

  test('assigning to an active super-admin needs no grant check', async () => {
    mockCase({ assignee: { id: 'super-2', role: 'super_admin', is_active: true } });
    const { case: updated } = await transition('super-2');
    expect(updated.assignedTo).toBe('super-2');
    expect(mockHasGlobalGrant).not.toHaveBeenCalled();
  });

  test('a transition without assignedTo is unchanged', async () => {
    mockCase();
    const { case: updated } = await transition(null);
    expect(updated.status).toBe('investigating');
    expect(mockHasGlobalGrant).not.toHaveBeenCalled();
  });
});

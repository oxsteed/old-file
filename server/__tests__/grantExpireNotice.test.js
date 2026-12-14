'use strict';

// D-1434 (G17-B1): expiring a grant notifies the holder and unpublishes the
// holder's tool listings, mirroring revoke. Before this fix, expire skipped
// the notice enqueue entirely and left listings live.
//
// The accessService internals are stubbed so the test runs without the
// database: idempotent runs the work directly on a fake transaction client
// whose query stream is recorded, and enqueue is captured instead of
// writing the outbox. loadReviewer runs for real against the mocked pool.
const { resetMocks } = require('./setup');

const mockEnqueueCalls = [];
const mockClientCalls = [];
let mockFakeClient = null;
let mockGrantRow = null;

jest.mock('../services/access/accessService', () => {
  const actual = jest.requireActual('../services/access/accessService');
  return {
    ...actual,
    _internal: {
      ...actual._internal,
      idempotent: async (_actorId, _idemKey, _action, _target, _payload, work) => work(mockFakeClient),
      enqueue: async (_client, args) => { mockEnqueueCalls.push(args); },
      tx: async (work) => work(mockFakeClient),
    },
    bumpProjection: jest.fn().mockResolvedValue(undefined),
  };
});

mockFakeClient = {
  query: async (sql, params) => {
    mockClientCalls.push({ sql, params });
    // loadReviewer runs on the transaction client, not the pool.
    if (/SELECT id, role, is_active, deleted_at FROM users WHERE id/.test(sql)) {
      return { rows: [{ id: REVIEWER_ID, role: 'super_admin', is_active: true, deleted_at: null }] };
    }
    if (/SELECT \* FROM access_grants WHERE id/.test(sql)) return { rows: mockGrantRow ? [mockGrantRow] : [] };
    if (/UPDATE access_grants SET/.test(sql)) {
      return { rows: [{ ...mockGrantRow, status: 'expired', version: mockGrantRow.version + 1 }] };
    }
    if (/UPDATE tool_rentals SET is_available/.test(sql)) return { rows: [], rowCount: 2 };
    if (/INSERT INTO access_grant_changes/.test(sql)) return { rows: [{ id: 99 }] };
    return { rows: [], rowCount: 0 };
  },
};

const { changeGrant } = require('../services/access/reviewService');

const REVIEWER_ID = '99999999-9999-4999-8999-999999999999';
const HOLDER_ID = '11111111-1111-4111-8111-111111111111';
const REVIEWER = { id: REVIEWER_ID, role: 'super_admin' };

function toolGrant(overrides = {}) {
  return {
    id: 1, user_id: HOLDER_ID, capability: 'tool_owner.list_equipment',
    subject_type: null, subject_id: null, status: 'active', version: 3,
    provenance: 'reviewed', expires_at: new Date(Date.now() - 86400000).toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  mockEnqueueCalls.length = 0;
  mockClientCalls.length = 0;
});

describe('changeGrant expire (D-1434, G17-B1)', () => {
  test('expire notifies the holder and unpublishes tool listings', async () => {
    mockGrantRow = toolGrant();
    const result = await changeGrant(REVIEWER, '1', {
      action: 'expire', expectedVersion: 3, reasonCode: 'review_complete',
    });
    expect(result.status).toBe(200);
    expect(result.body.grant.status).toBe('expired');
    expect(mockEnqueueCalls).toHaveLength(1);
    expect(mockEnqueueCalls[0]).toEqual(expect.objectContaining({
      eventType: 'access_grant.expired', userId: HOLDER_ID, grantId: 1,
    }));
    const unpublish = mockClientCalls.find(({ sql }) => /UPDATE tool_rentals SET is_available/.test(sql));
    expect(unpublish).toBeTruthy();
    expect(unpublish.params).toEqual([HOLDER_ID]);
  });

  test('expire on a non-tool grant notifies but unpublishes nothing', async () => {
    mockGrantRow = toolGrant({ capability: 'helper.offer_services' });
    const result = await changeGrant(REVIEWER, '1', {
      action: 'expire', expectedVersion: 3, reasonCode: 'review_complete',
    });
    expect(result.status).toBe(200);
    expect(mockEnqueueCalls).toHaveLength(1);
    expect(mockEnqueueCalls[0].eventType).toBe('access_grant.expired');
    expect(mockClientCalls.some(({ sql }) => /UPDATE tool_rentals/.test(sql))).toBe(false);
  });

  test('expire on a live grant still 409s and notifies nobody', async () => {
    mockGrantRow = toolGrant({ expires_at: new Date(Date.now() + 86400000).toISOString() });
    await expect(changeGrant(REVIEWER, '1', {
      action: 'expire', expectedVersion: 3, reasonCode: 'review_complete',
    })).rejects.toMatchObject({ code: 'grant_not_expired' });
    expect(mockEnqueueCalls).toHaveLength(0);
    expect(mockClientCalls.some(({ sql }) => /UPDATE tool_rentals/.test(sql))).toBe(false);
  });

  test('revoke still notifies and unpublishes (regression guard)', async () => {
    mockGrantRow = toolGrant();
    const result = await changeGrant(REVIEWER, '1', {
      action: 'revoke', expectedVersion: 3, reasonCode: 'review_complete',
    });
    expect(result.status).toBe(200);
    expect(mockEnqueueCalls).toHaveLength(1);
    expect(mockEnqueueCalls[0].eventType).toBe('access_grant.revoked');
    expect(mockClientCalls.some(({ sql }) => /UPDATE tool_rentals SET is_available/.test(sql))).toBe(true);
  });
});

describe('changeGrant audience kind and suspension listings (G17-B4, G17-B2)', () => {
  const audienceKind = () => {
    const call = mockClientCalls.find(({ sql }) => /INSERT INTO investor_reporting_audience_events/.test(sql));
    return call ? call.params[2] : null;
  };

  test('expire of an investor.reporting grant records audience kind expired, never reinstated', async () => {
    mockGrantRow = toolGrant({ capability: 'investor.reporting' });
    const result = await changeGrant(REVIEWER, '1', {
      action: 'expire', expectedVersion: 3, reasonCode: 'review_complete',
    });
    expect(result.status).toBe(200);
    expect(audienceKind()).toBe('expired');
  });

  test('revoke, suspend and reinstate keep their truthful audience kinds', async () => {
    for (const [action, status, kind] of [
      ['revoke', 'active', 'removed'],
      ['suspend', 'active', 'suspended'],
      ['reinstate', 'suspended', 'reinstated'],
    ]) {
      mockClientCalls.length = 0;
      mockGrantRow = toolGrant({ capability: 'investor.reporting', status, expires_at: null });
      // eslint-disable-next-line no-await-in-loop
      const result = await changeGrant(REVIEWER, '1', {
        action, expectedVersion: 3, reasonCode: 'review_complete',
      });
      expect(result.status).toBe(200);
      expect(audienceKind()).toBe(kind);
    }
  });

  test('suspension does not unpublish tool listings and reinstatement does not re-publish them', async () => {
    // G17-B2: suspension hides listings through the browse/booking grant
    // checks (ownerGrantFilterSql requires an active grant) and
    // reinstatement restores visibility. Neither transition flips
    // is_available, so the follow-up hint must not claim a re-publish.
    mockGrantRow = toolGrant({ expires_at: null });
    await changeGrant(REVIEWER, '1', {
      action: 'suspend', expectedVersion: 3, reasonCode: 'policy_not_met',
    });
    expect(mockClientCalls.some(({ sql }) => /UPDATE tool_rentals/.test(sql))).toBe(false);
    mockClientCalls.length = 0;
    mockGrantRow = toolGrant({ status: 'suspended', expires_at: null });
    await changeGrant(REVIEWER, '1', {
      action: 'reinstate', expectedVersion: 3, reasonCode: 'review_complete',
    });
    expect(mockClientCalls.some(({ sql }) => /UPDATE tool_rentals/.test(sql))).toBe(false);
    // The reinstatement still opens its follow-up.
    expect(mockClientCalls.some(({ sql }) => /INSERT INTO access_grant_change_followups/.test(sql))).toBe(true);
  });
});

describe('changeGrant reinstate past expiry (D-2106, G17-B20)', () => {
  test('reinstate of a suspended grant past expires_at 409s, notifies nobody, updates nothing', async () => {
    mockGrantRow = toolGrant({ status: 'suspended' }); // expires_at is yesterday
    await expect(changeGrant(REVIEWER, '1', {
      action: 'reinstate', expectedVersion: 3, reasonCode: 'review_complete',
    })).rejects.toMatchObject({ status: 409, code: 'grant_expired' });
    expect(mockEnqueueCalls).toHaveLength(0);
    expect(mockClientCalls.some(({ sql }) => /UPDATE access_grants SET/.test(sql))).toBe(false);
  });

  test('reinstate before expiry still succeeds and notifies access restored', async () => {
    mockGrantRow = toolGrant({
      status: 'suspended',
      expires_at: new Date(Date.now() + 86400000).toISOString(),
    });
    const result = await changeGrant(REVIEWER, '1', {
      action: 'reinstate', expectedVersion: 3, reasonCode: 'review_complete',
    });
    expect(result.status).toBe(200);
    expect(mockEnqueueCalls).toHaveLength(1);
    expect(mockEnqueueCalls[0].eventType).toBe('access_grant.active');
  });
});

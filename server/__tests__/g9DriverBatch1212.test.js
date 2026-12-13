'use strict';

/**
 * Group 9 driver batch (2026-12-12 fix loop, D-2060 to D-2064) unit legs:
 * the support-case dispatcher claim/retry state machine, the
 * rejectImpersonated coverage on local delivery mutation routes, and
 * the delivery_stop_skipped notification catalog entry. DB legs live in
 * g9DriverBatch1212.db.test.js; evidence amount legs live in
 * driverPayoutExternalEvidence.test.js.
 */

const fs = require('fs');
const path = require('path');

const mockQuery = jest.fn();
const mockNotify = jest.fn();
jest.mock('../db', () => ({ query: (...args) => mockQuery(...args) }));
jest.mock('../services/businessOwner/common', () => ({
  notify: (...args) => mockNotify(...args),
}));

const {
  dispatchPendingCaseNotifications,
  MAX_ATTEMPTS,
} = require('../services/restaurantSupportNotificationDispatch');
const { DELIVERY_NOTIFICATION_EVENTS } = require('../utils/localDeliveryNotifications');

describe('D-2064 support dispatch claim and retry', () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockNotify.mockReset();
  });

  function claimOnce(event) {
    mockQuery.mockImplementation(async (sql, params) => {
      if (sql.includes("SET delivery_status = 'processing'")) {
        return { rows: [event] };
      }
      return { rows: [], params };
    });
  }

  test('a failed send unclaims to pending for retry, never straight to failed', async () => {
    claimOnce({
      id: 11, case_id: 3, recipient_user_id: 'user-1',
      recipient_type: 'customer', event_type: 'case_created', attempts: 1,
    });
    mockNotify.mockResolvedValue(false);
    const result = await dispatchPendingCaseNotifications();
    expect(result).toEqual({ claimed: 1, sent: 0, deadLettered: 0 });
    const unclaimCall = mockQuery.mock.calls.find(([sql]) => sql.includes('last_error = $3'));
    expect(unclaimCall).toBeDefined();
    expect(unclaimCall[1]).toEqual([11, 'pending', 'no_recipient_delivered']);
  });

  test('exhausting the attempt cap lands in failed with the error recorded', async () => {
    claimOnce({
      id: 12, case_id: 3, recipient_user_id: 'user-1',
      recipient_type: 'customer', event_type: 'case_created', attempts: MAX_ATTEMPTS,
    });
    mockNotify.mockRejectedValue(new Error('boom'));
    await dispatchPendingCaseNotifications();
    const unclaimCall = mockQuery.mock.calls.find(([sql]) => sql.includes('last_error = $3'));
    expect(unclaimCall[1]).toEqual([12, 'failed', 'dispatch_error']);
  });

  test('a delivered send marks sent and clears the claim', async () => {
    claimOnce({
      id: 13, case_id: 3, recipient_user_id: 'user-1',
      recipient_type: 'customer', event_type: 'case_created', attempts: 2,
    });
    mockNotify.mockResolvedValue(true);
    const result = await dispatchPendingCaseNotifications();
    expect(result).toEqual({ claimed: 1, sent: 1, deadLettered: 0 });
    const sentCall = mockQuery.mock.calls.find(([sql]) => sql.includes("delivery_status = 'sent'"));
    expect(sentCall).toBeDefined();
    expect(sentCall[0]).toContain("delivery_status = 'processing'");
  });

  test('the claim takes pending and stale processing rows only', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    await dispatchPendingCaseNotifications();
    // The cap dead-letters first; the claim is the second statement
    // and only takes rows still under the attempt cap.
    const deadLetterSql = mockQuery.mock.calls[0][0];
    expect(deadLetterSql).toContain("delivery_status = 'failed'");
    expect(deadLetterSql).toContain('attempts >=');
    const claimSql = mockQuery.mock.calls[1][0];
    expect(claimSql).toContain("delivery_status = 'pending'");
    expect(claimSql).toContain("delivery_status = 'processing'");
    expect(claimSql).toContain('attempts = e.attempts + 1');
    expect(claimSql).toContain('attempts <');
    expect(claimSql).not.toContain("'failed'");
  });
});

describe('finding 3 impersonation guards on local delivery mutations', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'routes', 'localDelivery.js'), 'utf8',
  );
  const mutating = [...source.matchAll(/router\.(post|patch|put|delete)\(([^;]+)\);/g)]
    .map((match) => match[2]);

  test('every mutating route carries rejectImpersonated', () => {
    expect(mutating.length).toBeGreaterThan(40);
    // The public estimate is unauthenticated by design (captcha gated);
    // every authenticated mutation must refuse impersonated sessions.
    const unguarded = mutating.filter(
      (route) => !route.includes('rejectImpersonated') && !route.includes("'/public/estimate'"),
    );
    expect(unguarded).toEqual([]);
  });
});

describe('D-2060 stop skipped notification catalog', () => {
  test('delivery_stop_skipped is a fan-out event', () => {
    expect(DELIVERY_NOTIFICATION_EVENTS).toContain('delivery_stop_skipped');
  });
});

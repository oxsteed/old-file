'use strict';

/**
 * D-2093: the navbar needs-attention aggregate. Counts come from a
 * fake db keyed by the source table each query reads, so the tests
 * pin shaping, destination choice, own-user scoping params, and
 * per-class fail-closed behavior without a live database. The SQL
 * predicates themselves mirror the owning surfaces (merchant order
 * list, booking manager gate, recipient respond gate); the
 * predicate pins below keep a future edit from quietly widening a
 * class to states the user cannot complete.
 */

const fs = require('fs');
const path = require('path');
const needsAttention = require('../services/needsAttention');

const USER_ID = '11111111-1111-4111-8111-111111111111';

// Fake db: answers each source query by the table it reads and
// records every call for scoping assertions.
function fakeDb({ food = 0, bookings = {}, payment = {}, confirmation = {}, fail = [] } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      const source = sql.includes('FROM food_orders')
        ? 'food'
        : sql.includes('ARRAY_AGG(br.business_id')
          ? 'bookings'
          : sql.includes('connect_accounts')
            ? 'payment'
            : 'confirmation';
      if (fail.includes(source)) throw new Error(`${source} unavailable`);
      if (source === 'food') return { rows: [{ count: food }] };
      if (source === 'bookings') {
        return {
          rows: [{
            count: bookings.count || 0,
            business_id: bookings.businessId ?? null,
            helper_count: bookings.helperCount || 0,
          }],
        };
      }
      if (source === 'payment') {
        return {
          rows: [{
            helper_count: payment.helperCount || 0,
            restaurant_count: payment.restaurantCount || 0,
          }],
        };
      }
      return {
        rows: [{
          counter_count: confirmation.counterCount || 0,
          recipient_count: confirmation.recipientCount || 0,
        }],
      };
    },
  };
}

describe('needs-attention aggregate (D-2093)', () => {
  test('all zero for a user with nothing waiting', async () => {
    const result = await needsAttention.getNeedsAttention(USER_ID, fakeDb());
    expect(result.ordersRequests.count).toBe(0);
    expect(result.payment.count).toBe(0);
    expect(result.confirmation.count).toBe(0);
  });

  test('no user id counts nothing and never queries', async () => {
    const db = fakeDb({ food: 5 });
    const result = await needsAttention.getNeedsAttention(null, db);
    expect(result.ordersRequests.count).toBe(0);
    expect(db.calls).toHaveLength(0);
  });

  test('every source query is scoped to the caller id only', async () => {
    const db = fakeDb();
    await needsAttention.getNeedsAttention(USER_ID, db);
    expect(db.calls).toHaveLength(4);
    for (const call of db.calls) {
      expect(call.params).toEqual([USER_ID]);
    }
  });

  test('food orders and booking requests sum into ordersRequests', async () => {
    const db = fakeDb({ food: 2, bookings: { count: 3, helperCount: 3 } });
    const result = await needsAttention.getNeedsAttention(USER_ID, db);
    expect(result.ordersRequests).toEqual({ count: 5, to: '/restaurants/merchant' });
  });

  test('helper bookings land on the booking-requests calendar', async () => {
    const db = fakeDb({ bookings: { count: 1, helperCount: 1 } });
    const result = await needsAttention.getNeedsAttention(USER_ID, db);
    expect(result.ordersRequests).toEqual({ count: 1, to: '/calendar?tab=bookingRequests' });
  });

  test('business bookings land on that business workspace calendar', async () => {
    const db = fakeDb({ bookings: { count: 2, businessId: 42, helperCount: 0 } });
    const result = await needsAttention.getNeedsAttention(USER_ID, db);
    expect(result.ordersRequests).toEqual({ count: 2, to: '/business/42/workspace/calendar' });
  });

  test('payment counts started-but-unfinished payout setup only', async () => {
    const helper = await needsAttention.getNeedsAttention(
      USER_ID, fakeDb({ payment: { helperCount: 1, restaurantCount: 2 } }),
    );
    expect(helper.payment).toEqual({ count: 3, to: '/helper/payouts' });
    const restaurant = await needsAttention.getNeedsAttention(
      USER_ID, fakeDb({ payment: { restaurantCount: 1 } }),
    );
    expect(restaurant.payment).toEqual({ count: 1, to: '/restaurants/merchant?tab=payouts' });
  });

  test('confirmation sums counter-proposed and recipient consent', async () => {
    const both = await needsAttention.getNeedsAttention(
      USER_ID, fakeDb({ confirmation: { counterCount: 1, recipientCount: 2 } }),
    );
    expect(both.confirmation).toEqual({ count: 3, to: '/my-jobs' });
    const recipientOnly = await needsAttention.getNeedsAttention(
      USER_ID, fakeDb({ confirmation: { recipientCount: 1 } }),
    );
    expect(recipientOnly.confirmation).toEqual({ count: 1, to: '/my-bookings' });
  });

  test('a failing source fails its class closed, others still report', async () => {
    const db = fakeDb({
      food: 4,
      bookings: { count: 1, helperCount: 1 },
      payment: { helperCount: 1 },
      confirmation: { counterCount: 1 },
      fail: ['bookings', 'payment'],
    });
    const result = await needsAttention.getNeedsAttention(USER_ID, db);
    // Food still counts; the failed booking source adds nothing.
    expect(result.ordersRequests.count).toBe(4);
    expect(result.payment.count).toBe(0);
    expect(result.confirmation.count).toBe(1);
  });

  test('malformed counts never surface as a takeover', () => {
    const shaped = needsAttention.shapeNeedsAttention({
      foodOrders: 'many',
      bookings: { count: -2 },
      payment: { helperCount: Number.NaN },
      confirmation: { counterCount: 1.5 },
    });
    expect(shaped.ordersRequests.count).toBe(0);
    expect(shaped.payment.count).toBe(0);
    expect(shaped.confirmation.count).toBe(0);
  });

  test('source predicates stay completable-only', async () => {
    const db = fakeDb();
    await needsAttention.getNeedsAttention(USER_ID, db);
    const bySource = Object.fromEntries(db.calls.map((call) => [
      call.sql.includes('FROM food_orders') ? 'food'
        : call.sql.includes('ARRAY_AGG') ? 'bookings'
          : call.sql.includes('connect_accounts') ? 'payment' : 'confirmation',
      call.sql,
    ]));
    // Food: awaiting merchant accept, unpaid pay-now hidden like the
    // merchant list, deleted businesses out.
    expect(bySource.food).toContain("fo.status = 'received'");
    expect(bySource.food).toContain("fo.payment_status = 'requires_payment'");
    expect(bySource.food).toContain('b.deleted_at IS NULL');
    expect(bySource.food).toContain('fo.scheduled_for');
    expect(bySource.food).toContain("'orders.view'");
    expect(bySource.food).toContain('restaurant_location_memberships');
    // Bookings: pending and unexpired, manager gate replicated
    // (owner, manager, dispatched member, bookings.manage).
    expect(bySource.bookings).toContain("br.status = 'pending'");
    expect(bySource.bookings).toContain('br.expires_at > NOW()');
    expect(bySource.bookings).toContain("bm.role = 'manager'");
    expect(bySource.bookings).toContain("'bookings.manage'");
    expect(bySource.bookings).not.toContain('counter_proposed');
    // Payment: only an existing incomplete Connect row counts; a
    // user with no row (Credit default) is never nagged.
    expect(bySource.payment).toContain('FROM connect_accounts');
    expect(bySource.payment).toContain('NOT (ca.charges_enabled AND ca.payouts_enabled AND ca.onboarding_complete)');
    expect(bySource.payment).toContain('FROM restaurant_connect_accounts');
    // Confirmation: counter-proposed for the booker, live recipient
    // consent with a usable invite link.
    expect(bySource.confirmation).toContain("br.status = 'counter_proposed'");
    expect(bySource.confirmation).toContain("br.recipient_consent_status = 'pending'");
    expect(bySource.confirmation).toContain('br.status_token_revoked_at IS NULL');
  });

  test('every destination resolves to a real client route', () => {
    const appJsx = fs.readFileSync(
      path.resolve(__dirname, '..', '..', 'client', 'src', 'App.jsx'), 'utf8',
    );
    const routes = [...appJsx.matchAll(/path="([^"]+)"/g)].map((m) => m[1]);
    const destinations = [
      needsAttention.DESTINATIONS.foodOrders,
      needsAttention.DESTINATIONS.helperBookings,
      needsAttention.DESTINATIONS.businessBookings(42),
      needsAttention.DESTINATIONS.helperPayouts,
      needsAttention.DESTINATIONS.restaurantPayouts,
      needsAttention.DESTINATIONS.counterProposed,
      needsAttention.DESTINATIONS.recipientConsent,
    ];
    for (const destination of destinations) {
      const pathname = destination.split('?')[0];
      const segments = pathname.split('/').filter(Boolean);
      const matched = routes.some((pattern) => {
        const patternSegments = pattern.split('/').filter(Boolean);
        return patternSegments.length === segments.length
          && patternSegments.every((seg, i) => seg.startsWith(':') || seg === segments[i]);
      });
      expect({ destination, matched }).toEqual({ destination, matched: true });
    }
  });

  test('route is authenticated and own-user only', () => {
    const routes = fs.readFileSync(
      path.join(__dirname, '..', 'routes', 'progressiveAccess.js'), 'utf8',
    );
    expect(routes).toContain("meRouter.get('/needs-attention', authenticate,");
    expect(routes).toContain('needsAttention.getNeedsAttention(req.user.id)');
  });
});

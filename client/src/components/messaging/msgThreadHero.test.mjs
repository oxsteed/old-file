import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HELPER_QUOTE_STEPS,
  deriveBusinessHero,
  deriveCustomerHero,
  deriveHelperHero,
  deriveHelperQuoteStep,
  deriveNoJobHero,
  hasJobContext,
  isBookingToday,
  latestQuote,
  relativeDayKey,
  formatOrderTotal,
  resolveBusinessStatusKey,
  resolveComposerJobActions,
  resolveFulfillmentKey,
  resolveOrderStatusKey,
  resolvePaymentStatusKey,
  resolveQuoteStatusKey,
  resolveThreadHeroPersona,
} from './msgThreadHero.js';

function money(overrides = {}) {
  return {
    job: null,
    booking: null,
    bookingStage: { stage: null, index: -1 },
    quotes: [],
    totals: { quotedCents: 0, acceptedCents: 0, paidCents: 0, openCents: 0 },
    isCustomer: true,
    isProvider: false,
    ...overrides,
  };
}

test('hero persona follows the thread role, business wins over role', () => {
  assert.equal(resolveThreadHeroPersona({ role: 'customer', isBusinessConversation: false }), 'customer');
  assert.equal(resolveThreadHeroPersona({ role: 'helper', isBusinessConversation: false }), 'helper');
  assert.equal(resolveThreadHeroPersona({ role: 'customer', isBusinessConversation: true }), 'business');
});

test('hasJobContext needs a job, booking, or quote', () => {
  assert.equal(hasJobContext(null), false);
  assert.equal(hasJobContext(money()), false);
  assert.equal(hasJobContext(money({ job: { title: 'Sink' } })), true);
  assert.equal(hasJobContext(money({ booking: { id: 'b1' } })), true);
  assert.equal(hasJobContext(money({ quotes: [{ id: 'q1', totalCents: 100 }] })), true);
});

test('latestQuote is the first quote (server orders newest first)', () => {
  assert.equal(latestQuote(money()), null);
  assert.equal(latestQuote(money({ quotes: [{ id: 'new' }, { id: 'old' }] })).id, 'new');
});

test('isBookingToday matches the local calendar day only', () => {
  const now = new Date(2026, 11, 8, 15, 0, 0);
  assert.equal(isBookingToday({ date: '2026-12-08' }, now), true);
  assert.equal(isBookingToday({ date: '2026-12-09' }, now), false);
  assert.equal(isBookingToday({ date: null }, now), false);
  assert.equal(isBookingToday({ date: 'not-a-date' }, now), false);
});

test('relativeDayKey is today, tomorrow, or a plain date', () => {
  const now = new Date(2026, 11, 8, 15, 0, 0);
  assert.equal(relativeDayKey('2026-12-08', now), 'today');
  assert.equal(relativeDayKey('2026-12-09', now), 'tomorrow');
  assert.equal(relativeDayKey('2026-12-14', now), 'date');
  assert.equal(relativeDayKey(null, now), 'date');
});

test('customer hero amount prefers the payable balance, never $0.00', () => {
  const withQuote = money({
    job: { title: 'Fix sink' },
    quotes: [{ id: 'q1', status: 'accepted', totalCents: 18500, amountPaidCents: 0 }],
    bookingStage: { stage: 'scheduled', index: 2 },
    booking: { id: 'b1', status: 'accepted', date: '2026-12-09', start: '10:00:00', end: '11:00:00', serviceLocation: '418 W 22nd St' },
  });
  const hero = deriveCustomerHero({ money: withQuote, headerPay: { amountCents: 18500 } });
  assert.equal(hero.amountCents, 18500);
  assert.equal(hero.amountState, 'unpaid');
  assert.equal(hero.canPay, true);
  assert.equal(hero.canReschedule, true);
  assert.deepEqual(hero.rescheduleBooking, {
    id: 'b1', requested_date: '2026-12-09', requested_start_time: '10:00:00', requested_end_time: '11:00:00',
  });
  assert.equal(hero.title, 'Fix sink');

  // A booking with no quote carries no amount, not zero.
  const noQuote = money({
    booking: { id: 'b1', status: 'pending', date: '2026-12-09', start: '10:00:00', end: null },
    bookingStage: { stage: null, index: -1 },
  });
  const heroNoQuote = deriveCustomerHero({ money: noQuote, headerPay: null });
  assert.equal(heroNoQuote.amountCents, null);
  assert.equal(heroNoQuote.amountState, 'none');
  assert.equal(heroNoQuote.canReschedule, false);

  assert.equal(deriveCustomerHero({ money: money(), headerPay: null }), null);
});

test('helper steps never fake Paid: payment evidence is required', () => {
  assert.deepEqual(
    deriveHelperQuoteStep({ money: money() }),
    { step: 'lead', index: 0 },
  );
  assert.deepEqual(
    deriveHelperQuoteStep({ money: money({ quotes: [{ status: 'sent', totalCents: 18500, amountPaidCents: 0 }] }) }),
    { step: 'quoted', index: 1 },
  );
  assert.deepEqual(
    deriveHelperQuoteStep({ money: money({ bookingStage: { stage: 'accepted' } }) }),
    { step: 'accepted', index: 2 },
  );
  // Completed but unpaid sits at Scheduled (waiting for payment).
  assert.deepEqual(
    deriveHelperQuoteStep({ money: money({ bookingStage: { stage: 'completed' } }) }),
    { step: 'scheduled', index: 3 },
  );
  // Paid by a paid payment request reaches Paid.
  assert.deepEqual(
    deriveHelperQuoteStep({ money: money({
      bookingStage: { stage: 'completed' },
      totals: { paidCents: 18500 },
      quotes: [{ status: 'accepted', totalCents: 18500, amountPaidCents: 18500 }],
    }) }),
    { step: 'paid', index: 4 },
  );
  assert.deepEqual(HELPER_QUOTE_STEPS, ['lead', 'quoted', 'accepted', 'scheduled', 'paid']);
});

test('helper hero carries the quote amount and today booking only when today', () => {
  // deriveHelperHero decides "today" from the real clock (isBookingToday
  // defaults now to new Date()), so the dates must be relative to today:
  // the hardcoded 2026-12-08 dates passed only while the real date was
  // Dec 8 and failed from Dec 9 UTC onward.
  const pad = (n) => String(n).padStart(2, '0');
  const dateString = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (d, n) => { const copy = new Date(d); copy.setDate(copy.getDate() + n); return copy; };
  const today = new Date();
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 15, 0, 0);
  const todayString = dateString(today);
  const tomorrowString = dateString(addDays(today, 1));
  const validUntilString = dateString(addDays(today, 2));
  const hero = deriveHelperHero({
    money: money({
      job: { title: 'Fix sink' },
      quotes: [{ id: 'q1', status: 'sent', totalCents: 18500, validUntil: validUntilString }],
      booking: { id: 'b1', status: 'accepted', date: todayString, start: '10:00:00', end: '11:00:00', serviceName: 'Fix sink' },
    }),
  });
  assert.equal(hero.amountCents, 18500);
  assert.equal(hero.validUntil, validUntilString);
  assert.equal(hero.canProposeTime, true);
  assert.equal(isBookingToday(hero.todayBooking, now), true);

  const notToday = deriveHelperHero({
    money: money({
      quotes: [{ id: 'q1', status: 'sent', totalCents: 18500 }],
      booking: { id: 'b1', status: 'accepted', date: tomorrowString, start: '10:00:00', end: null },
    }),
  });
  assert.equal(notToday.todayBooking, null);
  assert.equal(deriveHelperHero({ money: money() }), null);
});

test('business hero uses only real conversation fields', () => {
  assert.equal(deriveBusinessHero({}), null);
  assert.deepEqual(
    deriveBusinessHero({
      businessMeta: { customerName: 'June Marie', subject: 'Pickup order', status: 'active', conversationType: 'customer' },
      otherName: 'June Marie',
      jobTitle: 'Pickup order',
    }),
    {
      customer: 'June Marie', subject: 'Pickup order', status: 'active', type: 'customer',
      assignedName: null, orderRail: null,
    },
  );
  // A missing subject or status renders as null, never invented text.
  assert.deepEqual(
    deriveBusinessHero({ businessMeta: { customerName: 'June Marie', status: 'resolved', conversationType: 'team' } }),
    {
      customer: 'June Marie', subject: null, status: 'resolved', type: 'team',
      assignedName: null, orderRail: null,
    },
  );
});

test('business hero passes the server order rail and assignee name through untouched', () => {
  const orderRail = { state: 'multiple' };
  const hero = deriveBusinessHero({
    businessMeta: {
      customerName: 'June Marie', status: 'active', conversationType: 'customer',
      assignedName: 'Pat Owner', orderRail,
    },
  });
  assert.equal(hero.assignedName, 'Pat Owner');
  assert.equal(hero.orderRail, orderRail);
  assert.equal(resolveOrderStatusKey('preparing'), 'msgMoney.hero.orderRail.status.preparing');
  assert.equal(resolveOrderStatusKey('bogus'), null);
  assert.equal(resolveFulfillmentKey('dine_in'), 'msgMoney.hero.orderRail.fulfillment.dine_in');
  assert.equal(resolveFulfillmentKey('bogus'), null);
  assert.equal(resolvePaymentStatusKey('paid'), 'msgMoney.hero.orderRail.payment.paid');
  assert.equal(resolvePaymentStatusKey('bogus'), null);
  // Total carries the order currency; no total renders nothing, never $0.00.
  assert.match(formatOrderTotal(1250, 'HTG', 'en'), /HTG|12\.50/);
  assert.equal(formatOrderTotal(null, 'USD', 'en'), '');
});

test('no-job hero offers Send a quote to the provider side only', () => {
  assert.deepEqual(deriveNoJobHero({ persona: 'helper', canQuote: true }), { kind: 'noJob', canSendQuote: true });
  assert.deepEqual(deriveNoJobHero({ persona: 'helper', canQuote: false }), { kind: 'noJob', canSendQuote: false });
  assert.deepEqual(deriveNoJobHero({ persona: 'customer', canQuote: true }), { kind: 'noJob', canSendQuote: false });
});

test('composer job actions: customer first, helper work, business none', () => {
  assert.deepEqual(resolveComposerJobActions({ persona: 'customer', hasJob: false }), []);
  assert.deepEqual(
    resolveComposerJobActions({ persona: 'customer', hasJob: true, hasPay: true, canReschedule: true }),
    ['askUpdate', 'changeTime', 'sendPhoto', 'pay'],
  );
  assert.deepEqual(
    resolveComposerJobActions({ persona: 'customer', hasJob: true, hasPay: false, canReschedule: false }),
    ['askUpdate', 'sendPhoto'],
  );
  assert.deepEqual(
    resolveComposerJobActions({ persona: 'helper', hasJob: true, canQuote: true, canProposeTime: true }),
    ['sendQuote', 'proposeTime', 'onMyWay'],
  );
  assert.deepEqual(
    resolveComposerJobActions({ persona: 'helper', hasJob: true, canQuote: false, canProposeTime: false }),
    ['onMyWay'],
  );
  // Business order updates would assert unverifiable order state: none.
  assert.deepEqual(
    resolveComposerJobActions({ persona: 'business', hasJob: true }),
    [],
  );
});

test('status key resolvers return null for unknown statuses', () => {
  assert.equal(resolveQuoteStatusKey('approved'), 'helperProfile.messenger.quoteStatus.accepted');
  assert.equal(resolveQuoteStatusKey('sent'), 'helperProfile.messenger.quoteStatus.sent');
  assert.equal(resolveQuoteStatusKey('bogus'), null);
  assert.equal(resolveBusinessStatusKey('resolved'), 'msgMoney.hero.businessStatus.resolved');
  assert.equal(resolveBusinessStatusKey('archived'), 'msgMoney.hero.businessStatus.archived');
  assert.equal(resolveBusinessStatusKey('bogus'), null);
});

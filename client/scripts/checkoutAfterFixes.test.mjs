// D-2468..D-2470 checkout after-fixes contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const completeAddress = { street: '1200 Main Street', city: 'Springfield', state: 'OH', zip: '45501', country: 'US' };
const items = [{ id: 1, quantity: 1 }];

test('D-2468: blank address, error, and empty cart disable preparation and manual proof', async () => {
  const m = await import('../src/utils/checkoutSession.js');
  const blank = m.createCheckoutSession({ cartId: 'c1' });
  let state = m.deriveCheckoutState(blank, { items });
  assert.equal(state.canPrepare, false);
  assert.equal(state.primaryDisabled, true);
  assert.equal(state.blockedReason, 'addressRequired');
  assert.equal(state.canRecordManual, true, 'manual proof is secondary but available before card payment');

  state = m.deriveCheckoutState(blank, { items, error: '503' });
  assert.equal(state.phase, 'error');
  assert.equal(state.canPrepare, false);
  assert.equal(state.canRecordManual, false);

  state = m.deriveCheckoutState(blank, { items: [] });
  assert.equal(state.phase, 'empty');
  assert.equal(state.canPrepare, false);
  assert.equal(state.canRecordManual, false);
});

test('D-2468: intent snapshot hash invalidates on fulfillment, address, and bonus edits', async () => {
  const m = await import('../src/utils/checkoutSession.js');
  let session = m.createCheckoutSession({
    cartId: 'c1',
    address: completeAddress,
    bonus: { useBonus: true, appliedMinor: 500 },
  });
  assert.equal(m.deriveCheckoutState(session, { items }).canPrepare, true);
  session = m.attachCheckoutIntent(session, { orderId: 9, total: 10000, charge_total: 9500 }, {});
  let state = m.deriveCheckoutState(session, { items });
  assert.equal(state.phase, 'ready');
  assert.equal(state.canPay, true);
  assert.equal(state.canRecordManual, false, 'manual proof never competes with a live card intent');

  for (const patch of [
    { fulfillmentMethod: 'pickup' },
    { address: { ...completeAddress, city: 'Dayton' } },
    { bonus: { useBonus: false, appliedMinor: 0 } },
    { promoCode: 'SAVE10' },
  ]) {
    const edited = m.editCheckoutSession(session, patch);
    assert.equal(edited.intent, null, JSON.stringify(patch));
    assert.equal(m.deriveCheckoutState(edited, { items }).canPay, false);
  }
  const unchanged = m.editCheckoutSession(session, { address: completeAddress });
  assert.equal(unchanged.intent.orderId, 9, 'same snapshot keeps the intent');
  assert.notEqual(
    m.checkoutSnapshotHash({ cartId: 'c1', address: completeAddress }),
    m.checkoutSnapshotHash({ cartId: 'c1', address: { ...completeAddress, zip: '45502' } }),
  );
});

test('D-2469: page matches mockup truth surfaces and deletes competing paths', () => {
  const src = read('../src/pages/CheckoutPage.jsx');
  const app = read('../src/App.jsx');
  assert.match(src, /editCheckoutSession/, 'edits flow through the state machine');
  assert.doesNotMatch(src, /setIntent\(/, 'ad-hoc setIntent invalidation is deleted');
  assert.match(src, /checkout\.fees/, 'fees row is explicit');
  assert.match(src, /checkout\.promoNone/, 'promo none state is explicit');
  assert.match(src, /checkout\.creditNone/, 'Credit none state is explicit');
  assert.match(src, /checkout\.cashbackNone/, 'cashback none state is explicit');
  assert.match(src, /checkout\.secureStripe/, 'Stripe sits beside Pay');
  assert.match(src, /checkout\.refundNote/, 'refund truth sits beside Pay');
  assert.match(src, /legalLinksForSurface\('checkout'/, 'legal links come from the registry');
  assert.match(src, /<details className="ox-checkout__manual">/, 'manual proof is collapsed secondary');
  assert.match(src, /manualDisabled/, 'manual proof reason named');
  assert.match(src, /openManualProof/, 'manual proof quotes the promo before recording (D-2581)');
  assert.match(src, /ox-checkout__mobile-bar/, 'mobile sticky pay bar exists');
  assert.match(app, /PageShell hideFooter><CheckoutPage/, 'marketing footer is deleted on checkout');
  assert.match(src, /ox-checkout__footer/, 'minimal legal footer replaces it');
});

test('D-2470: credit-terms is a reserved alias to the canonical legal page', async () => {
  const legal = await import('../src/shared/legalLinks.js');
  assert.deepEqual(legal.RESERVED_ROUTE_ALIASES, [
    { alias: '/credit-terms', canonical: '/legal/credit-terms', key: 'creditTerms' },
  ]);
  assert.equal(legal.canonicalLegalPath('/credit-terms'), '/legal/credit-terms');
  assert.ok(legal.legalSitemapPaths().includes('/legal/credit-terms'));
  assert.ok(!legal.legalSitemapPaths().includes('/credit-terms'), 'alias never enters sitemap');
  assert.ok(legal.legalLocalizedPaths().includes('/legal/credit-terms'));
  assert.ok(legal.RESERVED_ROUTE_SLUGS.includes('credit-terms'));
  const app = read('../src/App.jsx');
  assert.match(app, /RESERVED_ROUTE_ALIASES\.map/, 'App routes aliases from the registry');
});

test('D-2469: server summary truth and promo fail-closed', () => {
  const server = read('../../server/controllers/cartCheckoutController.js');
  assert.match(server, /shippingIsEstimate/, 'session labels shipping estimate truth');
  assert.match(server, /promoApplied/, 'intent labels promo truth');
  assert.match(server, /fees: 0/, 'fees truth rides with amounts');
  assert.match(server, /discountCode: promoErr\.message/, 'invalid promo fails closed (D-2478 engine)');
  assert.match(server, /promoRedemption\.reservePromo/, 'promo reservation is ledgered');
  const page = read('../src/pages/CheckoutPage.jsx');
  assert.equal((page.match(/id="ox-checkout-promo"/g) || []).length, 1, 'exactly one promo entry (D-2479)');
  assert.match(server, /'cart_empty'/, 'empty cart is a distinct client state');
});

test('D-2469: checkout strings exist in five locales with no defaultValue masks', () => {
  const src = read('../src/pages/CheckoutPage.jsx');
  assert.doesNotMatch(src, /defaultValue/, 'no locale fallback masks on checkout');
  const keys = [...src.matchAll(/t\('checkout\.([A-Za-z0-9]+)'/g)].map((m) => m[1]);
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`../src/locales/${locale}.json`));
    for (const key of new Set(keys)) {
      assert.ok(catalog.checkout?.[key], `${locale} missing checkout.${key}`);
    }
    assert.ok(catalog.seoRoute?.legalCreditTerms?.title, `${locale} missing seoRoute.legalCreditTerms`);
  }
});

test('D-3160: partial pickup window never crashes and preserves fields', async () => {
  const m = await import('../src/utils/checkoutSession.js');
  const partials = [
    { start: '2026-12-24T10:00', end: '' },
    { start: '', end: '2026-12-24T12:00' },
    { start: 'not-a-date', end: '2026-12-24T12:00' },
    { start: '2026-12-24T12:00', end: '2026-12-24T10:00' },
    { start: '2026-12-24T10:00', end: '2026-12-24T10:00' },
  ];
  for (const pickupWindow of partials) {
    const inputs = { cartId: 'c1', fulfillmentMethod: 'pickup', pickupWindow };
    assert.deepEqual(m.pickupWindowPayload(inputs), {}, JSON.stringify(pickupWindow));
    const state = m.deriveCheckoutState(m.createCheckoutSession(inputs), { items });
    assert.equal(state.prerequisites.complete, false);
    assert.equal(state.prerequisites.reason, 'pickupWindowInvalid');
    assert.equal(state.canPrepare, false);
  }
  assert.deepEqual(m.pickupWindowPayload({ fulfillmentMethod: 'pickup', pickupWindow: { start: '', end: '' } }), {});
  const valid = m.pickupWindowPayload({
    fulfillmentMethod: 'pickup',
    pickupWindow: { start: '2026-12-24T10:00', end: '2026-12-24T12:00' },
  });
  assert.ok(valid.pickupWindowStart.endsWith('Z'));
  assert.ok(valid.pickupWindowEnd > valid.pickupWindowStart);

  let session = m.createCheckoutSession({
    cartId: 'c1', fulfillmentMethod: 'pickup',
    pickupWindow: { start: '2026-12-24T10:00', end: '' },
    address: completeAddress,
  });
  session = m.editCheckoutSession(session, { fulfillmentMethod: 'shipping' });
  assert.equal(session.inputs.pickupWindow.start, '2026-12-24T10:00', 'pickup survives toggle');
  session = m.editCheckoutSession(session, { fulfillmentMethod: 'pickup' });
  assert.equal(session.inputs.address.city, completeAddress.city, 'address survives toggle');
  assert.equal(session.inputs.pickupWindow.start, '2026-12-24T10:00');

  const page = read('../src/pages/CheckoutPage.jsx');
  assert.doesNotMatch(page, /new Date\(pickupWindow\.(start|end)\)\.toISOString\(\)/, 'no direct partial-window conversion');
  assert.equal((page.match(/pickupWindowPayload\(inputs\)/g) || []).length, 4, 'all payload sites use the safe serializer');
  assert.match(page, /ox-checkout-pickup-error/, 'inline recovery guidance is rendered');
});

test('D-3161: typing spaces in checkout text fields preserves them until submit', async () => {
  const m = await import('../src/utils/checkoutSession.js');
  let session = m.createCheckoutSession({ cartId: 'c1' });
  let typed = '';
  for (const ch of '1525 E Home Rd') {
    typed += ch;
    session = m.editCheckoutSession(session, { address: { ...session.inputs.address, street: typed } });
    assert.equal(session.inputs.address.street, typed);
  }
  assert.equal(session.inputs.address.street, '1525 E Home Rd');
  for (const field of ['city', 'state', 'zip']) {
    session = m.editCheckoutSession(session, { address: { ...session.inputs.address, [field]: 'New York ' } });
    assert.ok(session.inputs.address[field].endsWith(' '), field);
  }
  session = m.editCheckoutSession(session, { promoCode: 'save 10 ' });
  assert.equal(session.inputs.promoCode, 'SAVE 10 ');
  const payload = m.shippingAddressPayload({
    address: { street: ' 1525  E Home Rd ', city: ' Springfield ', state: ' oh ', zip: ' 45503 ', country: ' us ' },
  });
  assert.deepEqual(payload, { shippingAddress: { street: '1525 E Home Rd', unit: '', city: 'Springfield', state: 'OH', zip: '45503', country: 'US' } });
  assert.equal(
    m.checkoutSnapshotHash({ address: { ...completeAddress, street: '1200 Main Street ' } }),
    m.checkoutSnapshotHash({ address: completeAddress }),
    'trailing space alone does not invalidate intent',
  );
  const page = read('../src/pages/CheckoutPage.jsx');
  assert.match(page, /<AddressAutocomplete/, 'street uses shared address autocomplete');
  assert.match(page, /onSelect=\{\(place\)/, 'suggestion fills city state zip country');
});

test('D-3162 outside-payment modal: X, Esc, focus trap, sticky footer, viewport cap', () => {
  const modal = read('../src/components/DirectPaymentRecordModal.jsx');
  const shell = read('../src/components/AccessibleModal.jsx');
  const css = read('../src/components/AccessibleModal.css');
  assert.match(modal, /<AccessibleModal/);
  assert.match(modal, /className="ox-modal-footer"/);
  assert.match(modal, /className="ox-modal-scroll"/);
  assert.doesNotMatch(modal, /position: 'fixed'/, 'bespoke overlay deleted');
  assert.match(shell, /aria-modal="true"/);
  assert.match(shell, /aria-label=\{t\('common\.close'\)\}/);
  assert.match(shell, /event\.key === 'Escape'/);
  assert.match(shell, /event\.key !== 'Tab'/);
  assert.match(shell, /previouslyFocused/);
  assert.match(css, /max-height: calc\(100dvh - 2rem\)/);
  assert.match(css, /\.ox-modal-footer \{[^}]*flex: none/s);
  assert.match(css, /\.ox-modal-scroll \{[^}]*overflow-y: auto/s);
  assert.match(css, /width: 44px/);
});

test('D-3163 checkout layout: bounded summary column, nowrap prices, no launcher', async () => {
  const css = read('../src/pages/CheckoutPage.css');
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\) minmax\(0, 400px\)/);
  assert.match(css, /\.ox-checkout__summary \{[^}]*min-width: 0/s);
  assert.match(css, /\.ox-checkout__item-price \{[^}]*white-space: nowrap/s);
  assert.match(css, /box-sizing: border-box/);
  const { isSupportWidgetSuppressedPath } = await import('../src/components/supportWidgetState.js');
  assert.equal(isSupportWidgetSuppressedPath('/checkout/abc'), true);
  assert.equal(isSupportWidgetSuppressedPath('/products'), false);
});

test('D-3164 pickup location truth: known, unknown, multi-seller', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const { buildPickupLocations } = require('../../server/services/checkoutPickupLocations.js');
  const known = { source_business_id: 7, name: 'A', pickup_business_name: 'All Car', pickup_street: '1525 E Home Rd', unit: '', pickup_city: 'Springfield', pickup_state: 'OH', pickup_zip: '45503', pickup_country: 'US', pickup_phone: '555', pickup_hours: [] };
  assert.equal(buildPickupLocations([known]).pickupAvailable, true);
  assert.equal(buildPickupLocations([{ ...known, pickup_street: null }]).pickupAvailable, false);
  assert.equal(buildPickupLocations([{ source_business_id: null, name: 'X' }]).pickupAvailable, false);
  const multi = buildPickupLocations([known, { ...known, source_business_id: 8, name: 'B', pickup_business_name: 'To Pare Food' }]);
  assert.equal(multi.locations.length, 2);
  assert.equal(multi.pickupAvailable, true);
  assert.equal(buildPickupLocations([known, { source_business_id: 9, name: 'C' }]).pickupAvailable, false);
  const page = read('../src/pages/CheckoutPage.jsx');
  assert.match(page, /pickupUnavailable/);
  assert.match(page, /disabled=\{Boolean\(orderDetails\) && !pickupAvailable\}/);
  assert.match(page, /pickupLocationList\(false\)/);
  assert.match(page, /pickupLocationList\(true\)/);
  const ctrl = read('../../server/controllers/cartCheckoutController.js');
  assert.match(ctrl, /pickup_location_unknown/);
  assert.match(ctrl, /pickupLocations: pickup\.locations/);
});

test('D-3165 promo: exact percent, eligible-line base, Apply preview', async () => {
  const { createRequire } = await import('node:module');
  const { computeDiscount } = createRequire(import.meta.url)('../../server/services/promoRedemptionService.js');
  assert.equal(computeDiscount({ discount_type: 'percentage', discount_amount: '7.1' }, 10000), 710);
  assert.equal(computeDiscount({ discount_type: 'percentage', discount_amount: '12.5' }, 9999), 1249);
  const svc = read('../../server/services/promoRedemptionService.js');
  assert.match(svc, /eligibleGrossCents/);
  assert.doesNotMatch(svc, /Math\.round\(pct\)/);
  const page = read('../src/pages/CheckoutPage.jsx');
  assert.match(page, /applyPromo/);
  assert.match(page, /checkout\.promoApply/);
  assert.match(page, /promoPreview\.snapshotHash === session\.snapshotHash/);
});

test('D-3166 main Credit tender: partial/full, multi-seller allocations, restore', async () => {
  const { createRequire } = await import('node:module');
  const svc = createRequire(import.meta.url)('../../server/services/marketplaceCreditTender.js');
  assert.equal(svc.computeCreditTender({ availableMinor: 5000, totalMinor: 3000, useCredit: true }), 3000);
  assert.equal(svc.computeCreditTender({ availableMinor: 5000, totalMinor: 9000, requestedMinor: 2000, useCredit: true }), 2000);
  assert.equal(svc.computeCreditTender({ availableMinor: 5000, totalMinor: 9000, useCredit: false }), 0);
  assert.equal(svc.singleSellerBusinessId([{ source_business_id: 7 }, { source_business_id: 7 }]), 7);
  assert.equal(svc.singleSellerBusinessId([{ source_business_id: 7 }, { source_business_id: 8 }]), null);
  assert.equal(svc.singleSellerBusinessId([{ source_business_id: null }]), null);
  const ctrl = read('../../server/controllers/cartCheckoutController.js');
  assert.match(ctrl, /credit_paid_minor/);
  assert.match(ctrl, /restoreCreditTender/);
  assert.match(ctrl, /holdCreditAllocations/);
  assert.match(ctrl, /createSubordersInTransaction/);
  const page = read('../src/pages/CheckoutPage.jsx');
  assert.match(page, /creditTenderTitle/);
  assert.match(page, /useCredit: credit\.useCredit/);
});

test('D-3172 deep review: persistence, unavailable block, past pickup, honest wallets', async () => {
  const m = await import('../src/utils/checkoutSession.js');
  const session = m.createCheckoutSession({
    cartId: 'c9', address: completeAddress,
    bonus: { useBonus: false, appliedMinor: 0 },
    credit: { useCredit: true },
  });
  const restored = m.restoreCheckoutInputs(m.serializeCheckoutInputs(session), 'c9');
  assert.equal(restored.bonus.useBonus, false, 'bonus opt-out survives reload');
  assert.equal(restored.credit.useCredit, true);
  assert.equal(m.restoreCheckoutInputs(m.serializeCheckoutInputs(session), 'other'), null);
  const state = m.deriveCheckoutState(
    m.createCheckoutSession({ cartId: 'c9', address: completeAddress }),
    { items, unavailableCount: 1 });
  assert.equal(state.canPrepare, false);
  assert.equal(state.canRecordManual, false);
  const localDateTime = (ms) => {
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const past = m.checkoutPrerequisites({
    fulfillmentMethod: 'pickup',
    pickupWindow: {
      start: localDateTime(Date.now() - 7200e3),
      end: localDateTime(Date.now() - 3600e3),
    },
  });
  assert.equal(past.complete, false);
  const page = read('../src/pages/CheckoutPage.jsx');
  assert.doesNotMatch(page, /APPLE PAY|GOOGLE PAY/);
  assert.match(page, /payment-intent\/cancel/);
  assert.match(page, /cardPayConfirmRetryButton/);
  assert.match(page, /checkoutCart/);
  assert.doesNotMatch(page, /intent\?\.pickupCode/);
  const modal = read('../src/components/DirectPaymentRecordModal.jsx');
  assert.match(modal, /closeDisabled=\{loading \|\| uploadingProof\}/);
  assert.match(modal, /manualProofRequired/);
});

// D-3215 checkout live deviations.
test('promo apply in place, manual reason, totals truth, stripe theme', () => {
  const src = fs.readFileSync(new URL('../src/pages/CheckoutPage.jsx', import.meta.url), 'utf8');
  assert.match(src, /ox-checkout__promo-apply/);
  assert.doesNotMatch(src, /inputs\.promoCode\.trim\(\) && \(\s*<button[^>]*promoApply/s);
  assert.match(src, /disabled=\{manualBusy \|\| promoBusy \|\| paymentRecordOpen \|\| !derived\.canRecordManual \|\| !derived\.prerequisites\.complete\}/);
  assert.match(src, /checkout\.subtotalBeforeTaxShipping/);
  assert.doesNotMatch(src, /<span className="k">\{t\('checkout\.total'\)\}<\/span>/);
  const persona = fs.readFileSync(new URL('../src/components/PersonaActions.jsx', import.meta.url), 'utf8');
  assert.match(persona, /Money and auth routes own the primary action on desktop too/);
  assert.match(persona, /EXCLUDED_PREFIXES\.some/);
  assert.match(src, /totalsFinal \? t\('checkout\.totalDueToday'\) : t\('checkout\.subtotal'\)/);
  assert.doesNotMatch(src, /prefers-color-scheme: dark/);
});

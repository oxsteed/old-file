// D-2468: one checkout session state machine.
//
// The server session and PaymentIntent are the money authority. This module
// owns only client phase truth: whether prerequisites are complete, whether
// an intent still belongs to the exact inputs that created it, and whether
// card or manual payment may be offered. Every edit to fulfillment, address,
// pickup window, promo, or Bonus Credit choice changes the snapshot hash and
// invalidates any intent minted for earlier inputs. No handler clears an
// intent ad hoc; edits flow through `editCheckoutSession`.

function clean(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

// D-3161: editing state is raw. Trimming on each keystroke ate the
// trailing space in "1525 E Home Rd", yielding "1525EHomeRd".
// Canonicalization happens only for hash, prerequisites, and payloads.
function raw(value) {
  return String(value ?? '');
}

export function normalizeCheckoutInputs(inputs = {}) {
  const fulfillmentMethod = inputs.fulfillmentMethod === 'pickup' ? 'pickup' : 'shipping';
  const address = inputs.address || {};
  const pickupWindow = inputs.pickupWindow || {};
  const bonus = inputs.bonus || {};
  const credit = inputs.credit || {};
  return {
    cartId: clean(inputs.cartId),
    fulfillmentMethod,
    // D-3160: retain both fulfillment field sets while toggling order
    // type. Only the selected method is serialized or validated, so a
    // partial pickup window survives recovery instead of being erased.
    address: {
      street: raw(address.street),
      unit: raw(address.unit),
      city: raw(address.city),
      state: raw(address.state).toUpperCase(),
      zip: raw(address.zip),
      country: raw(address.country).toUpperCase() || 'US',
    },
    pickupWindow: {
      start: raw(pickupWindow.start),
      end: raw(pickupWindow.end),
    },
    promoCode: raw(inputs.promoCode).toUpperCase(),
    bonus: {
      useBonus: bonus.useBonus !== false,
      appliedMinor: Math.max(0, Math.floor(Number(bonus.appliedMinor) || 0)),
    },
    credit: { useCredit: credit.useCredit === true },
  };
}

// Deterministic non-cryptographic hash (FNV-1a over the canonical JSON).
// It is an invalidation token, not a security boundary: the server re-prices
// and re-verifies amount, currency, and ownership before marking paid.
function canonicalCheckoutInputs(inputs = {}) {
  const normalized = normalizeCheckoutInputs(inputs);
  return {
    ...normalized,
    address: { ...Object.fromEntries(Object.entries(normalized.address).map(([k, v]) => [k, clean(v)])), country: clean(normalized.address.country).slice(0, 2) },
    pickupWindow: { start: clean(normalized.pickupWindow.start), end: clean(normalized.pickupWindow.end) },
    promoCode: clean(normalized.promoCode),
  };
}

export function shippingAddressPayload(inputs = {}) {
  const { address } = canonicalCheckoutInputs(inputs);
  return { shippingAddress: { ...address, country: address.country.toUpperCase() } };
}

export function checkoutSnapshotHash(inputs = {}) {
  const canonical = JSON.stringify(canonicalCheckoutInputs(inputs));
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `chk_${hash.toString(16).padStart(8, '0')}`;
}

// D-3160: the only pickup-window serializer. Partial, malformed, or
// reversed windows serialize to nothing; converting an empty end with
// Date#toISOString throws RangeError and crashed checkout on entry.
export function pickupWindowPayload(inputs = {}) {
  const normalized = normalizeCheckoutInputs(inputs);
  if (normalized.fulfillmentMethod !== 'pickup') return {};
  const start = clean(normalized.pickupWindow.start);
  const end = clean(normalized.pickupWindow.end);
  if (!start && !end) return {};
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return {};
  return {
    pickupWindowStart: new Date(startMs).toISOString(),
    pickupWindowEnd: new Date(endMs).toISOString(),
  };
}

export function checkoutPrerequisites(inputs = {}) {
  const normalized = normalizeCheckoutInputs(inputs);
  if (normalized.fulfillmentMethod === 'pickup') {
    const start = clean(normalized.pickupWindow.start);
    const end = clean(normalized.pickupWindow.end);
    const startMs = new Date(start).getTime();
    const endMs = new Date(end).getTime();
    const valid = (!start && !end)
      || (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
        && endMs > Date.now());
    return {
      complete: valid,
      reason: valid ? null : 'pickupWindowInvalid',
      completedFields: valid ? 1 : 0,
      requiredFields: 1,
    };
  }
  const { street, city, state, zip, country } = canonicalCheckoutInputs(inputs).address;
  // Shipping is orderable to the US only today (server fails closed
  // elsewhere); prerequisites mirror that truth instead of letting
  // the buyer complete an address checkout will refuse.
  const checks = [
    street.length >= 3,
    city.length >= 2,
    /^\d{5}(-\d{4})?$/.test(zip),
    country === 'US',
    /^[A-Z]{2}$/.test(state),
  ];
  const completedFields = checks.filter(Boolean).length;
  return {
    complete: completedFields === checks.length,
    reason: completedFields === checks.length ? null : 'addressRequired',
    completedFields,
    requiredFields: checks.length,
  };
}

export const CHECKOUT_PHASES = Object.freeze({
  LOADING: 'loading',
  ERROR: 'error',
  EMPTY: 'empty',
  EDITING: 'editing',
  PREPARING: 'preparing',
  READY: 'ready',
  PAYING: 'paying',
  CONFIRMED: 'confirmed',
  PAID: 'paid',
});

export function createCheckoutSession(inputs = {}) {
  return {
    inputs: normalizeCheckoutInputs(inputs),
    snapshotHash: checkoutSnapshotHash(inputs),
    intent: null,
    intentSnapshotHash: null,
    stripePromise: null,
    phase: CHECKOUT_PHASES.EDITING,
    intentError: '',
    cardPaying: false,
    cardConfirmed: false,
    cardPaid: null,
    paymentRecorded: false,
  };
}

// The only edit path. A changed snapshot drops the intent, the Stripe
// element promise, and any card-confirmed flag; an unchanged snapshot (for
// example re-rendering the same Bonus Credit quote) keeps them.
export function editCheckoutSession(session, patch = {}) {
  const inputs = normalizeCheckoutInputs({ ...session.inputs, ...patch });
  const snapshotHash = checkoutSnapshotHash(inputs);
  if (snapshotHash === session.snapshotHash) {
    return { ...session, inputs };
  }
  return {
    ...session,
    inputs,
    snapshotHash,
    intent: null,
    intentSnapshotHash: null,
    stripePromise: null,
    intentError: '',
    cardPaying: false,
    cardConfirmed: false,
    phase: session.cardPaid ? CHECKOUT_PHASES.PAID : CHECKOUT_PHASES.EDITING,
  };
}

export function attachCheckoutIntent(session, intent, stripePromise = null) {
  if (!intent) return session;
  return {
    ...session,
    intent,
    intentSnapshotHash: session.snapshotHash,
    stripePromise,
    intentError: '',
    cardConfirmed: false,
    phase: (intent.paidByBonus || intent.paidInFull) ? CHECKOUT_PHASES.PAID : CHECKOUT_PHASES.READY,
    cardPaid: (intent.paidByBonus || intent.paidInFull)
      ? { orderId: intent.orderId, status: 'paid', paidByBonus: Boolean(intent.paidByBonus), paidInFull: Boolean(intent.paidInFull), pickupCode: intent.pickupCode || null }
      : session.cardPaid,
  };
}

export function intentMatchesSnapshot(session) {
  return Boolean(session?.intent)
    && session.intentSnapshotHash === session.snapshotHash
    && checkoutSnapshotHash(session.inputs) === session.snapshotHash;
}

// Reload persistence: inputs (including Bonus opt-out and Credit
// choice) survive a reload per cart; intents never persist.
export function serializeCheckoutInputs(session) {
  return JSON.stringify(normalizeCheckoutInputs(session?.inputs || {}));
}

export function restoreCheckoutInputs(json, cartId) {
  try {
    const parsed = JSON.parse(json || 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    if (cartId && String(parsed.cartId || '') !== String(cartId)) return null;
    return normalizeCheckoutInputs(parsed);
  } catch (_) { return null; }
}

export function deriveCheckoutState(session, context = {}) {
  const items = Array.isArray(context.items) ? context.items : [];
  const prerequisites = checkoutPrerequisites(session.inputs);
  const intentValid = intentMatchesSnapshot(session);
  let phase = session.phase;
  if (context.loading) phase = CHECKOUT_PHASES.LOADING;
  else if (context.error) phase = CHECKOUT_PHASES.ERROR;
  else if (session.cardPaid) phase = CHECKOUT_PHASES.PAID;
  else if (items.length === 0) phase = CHECKOUT_PHASES.EMPTY;
  else if (session.cardConfirmed) phase = CHECKOUT_PHASES.CONFIRMED;
  else if (session.cardPaying) phase = CHECKOUT_PHASES.PAYING;
  else if (context.intentLoading) phase = CHECKOUT_PHASES.PREPARING;
  else if (intentValid) phase = CHECKOUT_PHASES.READY;
  else phase = CHECKOUT_PHASES.EDITING;

  const blocked = context.loading || Boolean(context.error) || items.length === 0
    || (context.unavailableCount || 0) > 0
    || Boolean(session.cardPaid) || session.cardPaying || session.cardConfirmed
    || Boolean(context.intentLoading);
  const canPrepare = !blocked && prerequisites.complete && !intentValid;
  const canPay = !blocked && prerequisites.complete && intentValid;
  // Manual proof is a secondary record of an outside payment. It is never
  // offered beside a live card payment, an empty cart, an error, or a paid
  // order, where it would invite a duplicate payment.
  const canRecordManual = !context.loading && !context.error && items.length > 0
    && !(context.unavailableCount > 0)
    && !session.cardPaid && !session.cardPaying && !session.cardConfirmed
    && !context.intentLoading && !intentValid;
  return {
    phase,
    prerequisites,
    intentValid,
    canPrepare,
    canPay,
    canRecordManual,
    primaryDisabled: !(canPrepare || canPay),
    blockedReason: context.error
      ? 'sessionError'
      : items.length === 0
        ? 'emptyCart'
        : !prerequisites.complete
          ? prerequisites.reason
          : null,
  };
}

// Explicit cancel is the only non-edit path that drops an intent. It is
// refused once the card is confirmed, when the server confirm may still be
// in flight and cancelling back to preparation would invite a second pay.
export function cancelCheckoutIntent(session) {
  if (session.cardConfirmed || session.cardPaid) return session;
  return {
    ...session,
    intent: null,
    intentSnapshotHash: null,
    stripePromise: null,
    intentError: '',
    cardPaying: false,
    phase: CHECKOUT_PHASES.EDITING,
  };
}

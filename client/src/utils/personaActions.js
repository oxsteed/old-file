// Navbar persona action buttons (item 8/24, D-2092). Pure derivation
// from the access projection: two buttons maximum, projection-driven,
// never an invite-only or uncompletable action. Needs-attention
// takeover follows Emile's approved priority: (a) new food orders
// and booking requests, (b) payment or payout action, (c) booking
// confirmation due, (d) application needs information. Only the top
// state takes the primary slot, and only when it is completable
// right now (count above zero with a real destination).

export const PERSONA_PAIRS = Object.freeze({
  customer: Object.freeze([
    { id: 'findHelper', to: '/helpers', labelKey: 'nav.findAHelper', primary: true },
    { id: 'postJob', to: '/post-job', labelKey: 'nav.postJob', primary: false },
  ]),
  helper: Object.freeze([
    { id: 'findWork', to: '/jobs', labelKey: 'nav.findWork', primary: true },
    { id: 'myWork', to: '/helper-dashboard', labelKey: 'nav.myWork', primary: false },
  ]),
  business: Object.freeze([
    { id: 'workspace', to: '/business-hub', labelKey: 'nav.workspace', primary: true },
    { id: 'postJob', to: '/post-job', labelKey: 'nav.postJob', primary: false },
  ]),
  restaurant: Object.freeze([
    { id: 'foodOrders', to: '/restaurants/merchant', labelKey: 'nav.foodOrders', primary: true },
    { id: 'restaurantDashboard', to: '/restaurants/merchant', labelKey: 'nav.restaurantDashboard', primary: false },
  ]),
});

const TAKEOVER_ORDER = Object.freeze([
  { key: 'ordersRequests', labelKey: 'nav.respondToRequests' },
  { key: 'payment', labelKey: 'nav.paymentActionNeeded' },
  { key: 'confirmation', labelKey: 'nav.confirmBooking' },
  { key: 'application', labelKey: 'nav.applicationNeedsInfo' },
]);

function hasCapability(projection, capability) {
  const access = projection?.access;
  if (!access) return false;
  if ((access.personal || []).includes(capability)) return true;
  if (capability === 'business.own' || capability === 'restaurant.own') {
    return (access.organizations || []).some((scope) => scope && scope.role === 'owner');
  }
  return false;
}

function activationReady(projection, capability) {
  const state = projection?.access?.activation?.[capability];
  if (state == null) return true;
  if (state === false || state === 'pending' || state === 'incomplete' || state === 'needs_setup') return false;
  if (typeof state === 'object' && state.ready === false) return false;
  return true;
}

export function availablePersonas(projection) {
  const personas = ['customer'];
  if (hasCapability(projection, 'helper.offer_services') && activationReady(projection, 'helper.offer_services')) {
    personas.push('helper');
  }
  const organizations = projection?.access?.organizations || [];
  const locations = projection?.access?.locations || [];
  const ownsBusiness = organizations.some((scope) => scope && scope.role === 'owner')
    || (hasCapability(projection, 'business.own') && activationReady(projection, 'business.own'));
  const restaurant = (hasCapability(projection, 'restaurant.own') && activationReady(projection, 'restaurant.own'))
    || locations.length > 0;
  if (restaurant && ownsBusiness) personas.push('restaurant');
  else if (ownsBusiness) personas.push('business');
  return personas;
}

/**
 * Derive the two navbar actions.
 * @param {object} args
 * @param {object} args.projection access projection snapshot
 * @param {string|null} args.lastContext most recently used persona
 * @param {object} args.needsAttention counts by class, each
 *   { count, to } with a completable destination
 * @param {number} args.unreadMessages quiet badge for the secondary
 * @returns {{persona: string, primary: object, secondary: object,
 *   takeover: object|null}}
 */
export function derivePersonaActions({ projection, lastContext = null, needsAttention = {}, unreadMessages = 0 } = {}) {
  const personas = availablePersonas(projection);
  const persona = personas.includes(lastContext) ? lastContext : 'customer';
  const pair = PERSONA_PAIRS[persona];
  let primary = { ...pair[0] };
  const secondary = { ...pair[1], badge: unreadMessages > 0 ? unreadMessages : 0 };
  let takeover = null;
  for (const candidate of TAKEOVER_ORDER) {
    const state = needsAttention?.[candidate.key];
    const count = Number(state?.count || 0);
    if (count > 0 && typeof state?.to === 'string' && state.to.startsWith('/')) {
      takeover = { id: `attention-${candidate.key}`, to: state.to, labelKey: candidate.labelKey, primary: true, badge: count, attention: candidate.key };
      primary = takeover;
      break;
    }
  }
  return { persona, primary, secondary, takeover };
}

export function personaContextStorageKey(accountId) {
  return `oxs:nav:lastContext:${accountId || 'anon'}`;
}

export function readLastPersonaContext(storage, accountId) {
  try {
    const value = storage?.getItem?.(personaContextStorageKey(accountId));
    return Object.hasOwn(PERSONA_PAIRS, value) ? value : null;
  } catch {
    return null;
  }
}

export function writeLastPersonaContext(storage, accountId, persona) {
  try {
    if (Object.hasOwn(PERSONA_PAIRS, persona)) {
      storage?.setItem?.(personaContextStorageKey(accountId), persona);
    }
  } catch {
    // A full or unavailable store never blocks navigation.
  }
}

// Route prefixes that mean the user is working in a persona context;
// visiting one makes it the most recently used context.
export function personaContextForPath(pathname) {
  const path = String(pathname || '');
  if (path.startsWith('/helper-dashboard')) return 'helper';
  if (path.startsWith('/restaurants/merchant')) return 'restaurant';
  if (path.startsWith('/business-hub') || /^\/business\/[^/]+\/workspace/.test(path)) return 'business';
  return null;
}

'use strict';
// GENERATED from client/src/shared/notificationDestinations.js by server/scripts/generate-shared-cjs.cjs. Do not edit.
// D-2740 (2026-12-22): the single notification destination contract.
//
// A notification action_url is not just a path: OxSteed ships two
// documents. The consumer SPA (client/index.html, App.jsx) has no
// /admin/* routes; the admin SPA (client/admin.html, AdminApp) is a
// separate document the server serves only on a real document load
// (server/utils/adminSpaRoutes.js). A consumer-side navigate() to
// /admin/support therefore lands on the consumer catch-all 404 even
// though the route exists (live bug: "Support ticket SLA breached
// Ticket #1001" -> 404, unread stuck). Every notification click
// surface must classify through here: admin destinations open with a
// document navigation, consumer destinations with SPA navigation, and
// anything else is not followed at all.
//
// The server reads the generated CommonJS copy
// (server/validation/notificationDestinations.js) so send-time
// normalization, read-time repair of already-stored rows, and the
// client click agree on one rule. Regenerate after editing:
//   node server/scripts/generate-shared-cjs.cjs
//
// D-2741: destinations are normalized, never trusted raw. Absolute
// URLs on an OxSteed host (several emitters stored
// https://oxsteed.com/food/track/... as action_url, which the bell
// refused to follow) reduce to their in-app path. Known dead legacy
// paths rewrite to their living replacement so unread rows stored
// before a route moved still open somewhere real, with no backfill.
// External, protocol-relative, backslash, control-character, and
// /api/ destinations are rejected outright (open-redirect and
// wrong-person safety: a notification must never send its reader to
// a third party or an API endpoint).

const NOTIFICATION_DESTINATION_KINDS = ['consumer', 'admin'];

// Hosts whose absolute URLs are really in-app paths. Anything else
// absolute is external and is not followed from a notification.
const NOTIFICATION_OWN_HOSTS = [
  'oxsteed.com',
  'www.oxsteed.com',
  'app.oxsteed.com',
];

// Dead paths that were once emitted (dead-links audits 2026-11-25 and
// Dec 2) mapped to the living destination. Exact-path entries only;
// parameterized dead paths are handled in rewriteLegacyDestination.
const LEGACY_NOTIFICATION_DESTINATIONS = {
  '/admin/analytics': '/admin/analytics/query-builder',
  '/admin/careers': '/admin/super/careers',
  '/admin/careers/fairness': '/admin/super/careers',
  '/business': '/business-hub',
  '/car-care': '/dashboard',
  '/careers/me/profile': '/careers/me',
  '/dashboard/helper': '/helper-dashboard',
  '/growth': '/business-hub',
  '/maintenance-requests': '/business-hub',
  '/marketplace': '/products',
  '/my-enforcement-status': '/enforcement-policy',
  '/my-profile/reviews': '/dashboard',
  '/planned-needs': '/dashboard',
  '/property-approvals': '/business-hub',
  '/register': '/join',
  '/settings/payouts': '/helper/payouts',
  '/settings/security': '/settings?tab=security',
  '/signup': '/join',
  '/support/my-tickets': '/support/escalation',
  '/become-helper': '/join?mode=helper',
  '/business/launch': '/business-hub',
  '/helper/profile': '/helper/profile/edit',
  '/tool-owner': '/dashboard',
  '/tool-rentals/list': '/tool-rentals',
  '/upgrade': '/dashboard',
};

function splitPathSuffix(value) {
  const hashIndex = value.indexOf('#');
  const hash = hashIndex === -1 ? '' : value.slice(hashIndex);
  const beforeHash = hashIndex === -1 ? value : value.slice(0, hashIndex);
  const queryIndex = beforeHash.indexOf('?');
  const pathname = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);
  const query = queryIndex === -1 ? '' : beforeHash.slice(queryIndex);
  return { pathname, query, hash };
}

function rewriteLegacyDestination(pathname, query, hash) {
  const exact = LEGACY_NOTIFICATION_DESTINATIONS[pathname];
  if (exact) {
    // A rewrite that already carries a query wins over the stored
    // one; otherwise keep the stored query/hash (e.g. /join?next=).
    if (exact.includes('?') || exact.includes('#')) return exact;
    return `${exact}${query}${hash}`;
  }
  // Parameterized dead paths from the same audits. The id cannot be
  // honored on the living page, so land on its queue/list instead of
  // a 404 that also strands the unread count.
  if (/^\/admin\/reviews\/reports\/[^/]+$/.test(pathname)) return '/admin/moderation';
  if (/^\/admin\/consulting\/business-launch\/requests\/[^/]+$/.test(pathname)) return '/admin/consulting/business-launch';
  if (/^\/careers\/me\/onboarding\/[^/]+$/.test(pathname)) return '/careers/me';
  if (/^\/maintenance-requests\/[^/]+$/.test(pathname)) return '/business-hub';
  if (/^\/direct\/requests\/[^/]+$/.test(pathname)) return '/my-quotes';
  if (/^\/businesses\/[^/]+\/book$/.test(pathname)) {
    return `/book/business/${pathname.split('/')[2]}`;
  }
  if (/^\/businesses\/[^/]+\/calendar$/.test(pathname)) {
    return `/business/${pathname.split('/')[2]}/workspace/calendar`;
  }
  return null;
}

// Classify a stored/emitted destination. Returns
// { kind: 'consumer' | 'admin', path } or null when the destination
// must not be followed. `path` is always an in-app path.
function classifyNotificationDestination(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;
  // Control characters, whitespace inside, and backslashes are how
  // open-redirect payloads hide; a real destination has none.
  if (/[\s\\\u0000-\u001f\u007f]/.test(value)) return null;

  let path = value;
  if (/^https?:\/\//i.test(value)) {
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      return null;
    }
    if (!NOTIFICATION_OWN_HOSTS.includes(parsed.hostname.toLowerCase())) return null;
    path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } else if (!value.startsWith('/') || value.startsWith('//')) {
    return null;
  }

  const { pathname, query, hash } = splitPathSuffix(path);
  if (!pathname || pathname === '/api' || pathname.startsWith('/api/')) return null;
  // Encoded separators can smuggle a different route past a prefix
  // check (e.g. /%2e%2e/admin); destinations never need them.
  if (/%2f|%5c/i.test(pathname)) return null;

  const normalizedPathname = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const rewritten = rewriteLegacyDestination(normalizedPathname, query, hash);
  const finalPath = rewritten || `${normalizedPathname}${query}${hash}`;
  const finalPathname = splitPathSuffix(finalPath).pathname;
  const kind = finalPathname === '/admin' || finalPathname.startsWith('/admin/')
    ? 'admin'
    : 'consumer';
  return { kind, path: finalPath };
}

// The destination a notification row carries, wherever the emitter
// put it (column first, then the legacy data bag).
function notificationDestination(notification) {
  if (!notification || typeof notification !== 'object') return null;
  return classifyNotificationDestination(
    notification.action_url
      || notification.actionUrl
      || notification.data?.action_url
      || notification.data?.actionUrl
      || notification.link
      || null,
  );
}

// Open a destination the way its document requires. `navigate` is the
// consumer SPA router; `assign` is a document navigation (defaults to
// window.location.assign). Returns the classification, or null when
// nothing was followed.
function openNotificationDestination(raw, { navigate, assign } = {}) {
  const destination = classifyNotificationDestination(raw);
  if (!destination) return null;
  if (destination.kind === 'admin') {
    const go = assign || ((path) => window.location.assign(path));
    go(destination.path);
  } else if (typeof navigate === 'function') {
    navigate(destination.path);
  } else {
    return null;
  }
  return destination;
}

module.exports = { NOTIFICATION_DESTINATION_KINDS, NOTIFICATION_OWN_HOSTS, LEGACY_NOTIFICATION_DESTINATIONS, classifyNotificationDestination, notificationDestination, openNotificationDestination };

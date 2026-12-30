// server/utils/profileSlug.js
// Vanity profile slug validation, normalization, and suggestion helpers.
// Shared by the availability-check and claim endpoints for helper/business profiles.
//
// Rules:
//  - 3–64 chars, lowercase letters / digits / hyphens, may not start or end with a hyphen
//  - case-insensitive uniqueness is enforced by the CITEXT UNIQUE columns
//  - reserved words can never be claimed

'use strict';

const { RESERVED_ROUTE_SLUGS } = require('../validation/legalLinks');

const SLUG_RE = /^[a-z0-9]([a-z0-9-]{1,62}[a-z0-9])?$/;
const MIN_LEN = 3;
const MAX_LEN = 64;

// Words that must never become a profile slug (site routes, confusing names, abuse).
const RESERVED = new Set([
  'admin', 'administrator', 'api', 'app', 'assets', 'static',
  'help', 'support', 'contact', 'about', 'blog', 'press', 'careers',
  'login', 'logout', 'signin', 'signout', 'signup', 'register', 'auth',
  'settings', 'setting', 'account', 'profile', 'profiles', 'dashboard',
  'billing', 'payments', 'payment', 'checkout', 'pricing',
  'search', 'explore', 'discover', 'nearby',
  'helper', 'helpers', 'business', 'businesses', 'job', 'jobs',
  'delivery', 'book', 'booking', 'bookings', 'inbox', 'messages',
  'notifications', 'wallet', 'payout', 'payouts',
  'h', 'b', 't', 'p', 'me', 'me2', 'you', 'user', 'users',
  'www', 'mail', 'ftp', 'root', 'system', 'null', 'undefined',
  'test', 'demo', 'example', 'official', 'verified', 'staff', 'team',
  'new', 'edit', 'create', 'delete', 'update',
  // Root-slug readiness (item 17): every top-level route segment is reserved
  // so a future /:slug namespace can never collide with app routes.
  'join','learn','food','restaurant','restaurants','marketplace','credit','verify','invest','logistics','stations','pricing-plans','terms','privacy','legal','safety','trust','community','stories','press-kit','download','mobile','pro','plus','premium','elite','top','best','near','local','city','state','country','oxsteed','support-center','help-center','faq','faqs','how-it-works','for-helpers','for-businesses','become-helper','post-job','find-helper','find-helpers','gift','gifts','referral','referrals','affiliate','partner','partners','franchise','enterprise','status','health','ready','sitemap','robots','favicon','manifest','sw','offline','onboarding','verify-identity','helper-dashboard','business-dashboard','my-bookings','my-jobs','saved','favorites','reviews','review','quote','quotes','estimate','estimates','schedule','calendar','availability','services','service','categories','category','gallery','photos','media','video','videos','live','chat','call','calls','voice','ai','assistant','ox','h2','b2',
  // Root slug checkpoint (D-2361): every remaining static top-level App.jsx
  // segment. rootSlug.test.js parses App.jsx and fails if a new top-level
  // route segment is not reserved here, so /:slug can never shadow it.
  'practice','access','access-gate','accessibility','activity','agreements','bids','business-hub','business-launch-status','car-care','cart','clinic','confirm-email-change','consultant-availability','consultants','consulting','consulting-intake','cookie-policy','direct','disputes','do-not-sell','early-access','enforcement-policy','features','food-trucks','forgot-password','helper-earnings','hire','house','household','impersonate','internal','investments','investor','invoice','invoices','kits','lender','life-dashboard','local-economy','my-bids','my-properties','my-quotes','network','offers','orders','oxsteed-credit','parcels','pay','planned-needs','products','promote','qr-generator','qr-payments','quote-request','receipts','request-quote','reset-password','restaurant-credit','restaurant-settlement','saved-searches','security','shared-cart','statements','tax-reports','templates','tool-rentals','top-rated','upgrade','vehicles','verify-email','vortex',
  // System namespaces that are not App routes but must never be a profile.
  // D-2470: reserved legal aliases (for example credit-terms) can never
  // be claimed as a profile slug and shadow the canonical legal page.
  ...RESERVED_ROUTE_SLUGS,
  'icons','uploads','qr-codes','well-known','home','index','welcome','get-started','sign-in','sign-up','log-in','log-out','unsubscribe','webhook','webhooks','callback','oauth','sso','socket','healthz','readyz','metrics',
]);

// Change cooldown: a claimed slug can be changed again after this long.
const SLUG_CHANGE_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

function normalizeSlug(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_LEN);
}

function validateSlug(raw) {
  const slug = String(raw || '').trim().toLowerCase();
  if (!slug) return { ok: false, slug, reason: 'empty' };
  if (slug.length < MIN_LEN) return { ok: false, slug, reason: 'too_short' };
  if (slug.length > MAX_LEN) return { ok: false, slug, reason: 'too_long' };
  if (!SLUG_RE.test(slug)) return { ok: false, slug, reason: 'invalid_chars' };
  if (RESERVED.has(slug)) return { ok: false, slug, reason: 'reserved' };
  return { ok: true, slug };
}

// Build "mike-plumber", "mike-plumber-2", … suggestions when the wanted slug is taken.
// `taken` is a predicate/Set the caller wires to the DB so suggestions skip claimed slugs.
async function suggestSlugs(base, { count = 3, isTaken } = {}) {
  const suggestions = [];
  const tried = new Set([base]);
  const candidates = [];
  for (let i = 2; i < 200 && candidates.length < count * 4; i++) {
    candidates.push(`${base}-${i}`);
  }
  // Location-flavored fallbacks help humans pick something memorable.
  for (const suffix of ['hq', 'pro', 'co']) {
    candidates.push(`${base}-${suffix}`);
  }
  for (const candidate of candidates) {
    if (tried.has(candidate)) continue;
    tried.add(candidate);
    if (candidate.length > MAX_LEN) continue;
    if (RESERVED.has(candidate)) continue;
    // eslint-disable-next-line no-await-in-loop
    if (isTaken && (await isTaken(candidate))) continue;
    suggestions.push(candidate);
    if (suggestions.length >= count) break;
  }
  return suggestions;
}

// Canonical root path for a claimed slug (D-2361). Typed paths stay as
// forever-redirect aliases and as the disambiguation target when the same
// slug pre-exists on both a helper and a business (D-2363).
function rootSlugPath(slug) {
  return `/${encodeURIComponent(String(slug).toLowerCase())}`;
}

function typedProfilePath(type, slug, id) {
  if (slug) {
    return type === 'business'
      ? `/b/${encodeURIComponent(String(slug).toLowerCase())}`
      : `/helpers/${encodeURIComponent(String(slug).toLowerCase())}`;
  }
  return type === 'business' ? `/businesses/public/${id}` : `/helpers/${id}`;
}

module.exports = {
  rootSlugPath,
  typedProfilePath,
  SLUG_RE,
  MIN_LEN,
  MAX_LEN,
  RESERVED,
  SLUG_CHANGE_COOLDOWN_MS,
  normalizeSlug,
  validateSlug,
  suggestSlugs,
};

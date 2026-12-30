#!/usr/bin/env node
'use strict';

// scripts/generatePageVisibilityRoutes.mjs
//
// Generates server/pageVisibilityRoutes.json from the public <Route> entries
// in client/src/App.jsx (D-1759). The production image ships client/dist,
// not client/src, so the server cannot parse App.jsx at runtime; the
// registry is checked in and enforced by --check in CI (same pattern as the
// growth instrumentation registry check).
//
//   node scripts/generatePageVisibilityRoutes.mjs --write   (default)
//   node scripts/generatePageVisibilityRoutes.mjs --check
//
// Each entry is { path, section, title }: section is the first path segment
// with a curated display-name map, title is a curated map for well-known
// pages and a humanized path otherwise.
//
// Routes that can never be hidden (and never appear in the registry):
//   - platform admin (/admin*) — the admin SPA lives in AdminApp, not
//     App.jsx, but the guard stays so a future move cannot leak one in;
//   - auth/session flows: /login and any */login, /impersonate,
//     /register/:mode, /forgot-password, /reset-password/:token,
//     /confirm-email-change, /verify-email, /verify-identity, /settings/2fa;
//   - access/invite gates: /access*, /access-gate/*, /early-access/*,
//     /investor/invite, /lender/invite, /internal/*;
//   - system pages: /status and /practice/* (private sign-in, session/reset, inbox);
//   - single-use token/share entry links (emailed links, not browsable
//     pages): any route with a :token, :code, or :shareToken segment;
//   - the "*" catch-all.
// The server re-checks the same set in services/pageVisibility.js, so a
// hand-edited registry can never make one of these hideable either.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_PATH = path.join(repoRoot, 'client', 'src', 'App.jsx');
const OUT_PATH = path.join(repoRoot, 'server', 'pageVisibilityRoutes.json');

// First-segment display names, exported so the client slice can render the
// same section labels. Every section in the registry must have an entry
// here; generateRoutes() fails loudly on a missing one so a new section
// gets a deliberate display name instead of a silent humanized guess.
// Anything missing falls back to a humanized version of the segment itself.
export const SECTION_NAMES = {
  about: 'About',
  accessibility: 'Accessibility',
  activity: 'Activity',
  affiliate: 'Affiliate',
  agreements: 'Agreements',
  b: 'Business Page',
  bids: 'Bids',
  blog: 'Blog',
  book: 'Booking',
  bookings: 'Bookings',
  business: 'Business',
  'business-hub': 'Business Hub',
  'business-launch-status': 'Business Launch',
  businesses: 'Businesses',
  calendar: 'Calendar',
  'car-care': 'Car Care',
  careers: 'Careers',
  cart: 'Cart',
  checkout: 'Checkout',
  clinic: 'Clinic',
  community: 'Community',
  'consultant-availability': 'Consultant Availability',
  consultants: 'Consultants',
  consulting: 'Consulting',
  'consulting-intake': 'Consulting Intake',
  'cookie-policy': 'Cookie Policy',
  credit: 'Credit',
  dashboard: 'Dashboard',
  delivery: 'Delivery',
  direct: 'Direct',
  discover: 'Discover',
  disputes: 'Disputes',
  'do-not-sell': 'Do Not Sell',
  'enforcement-policy': 'Enforcement Policy',
  faqs: 'FAQs',
  features: 'Features',
  food: 'Food',
  'food-trucks': 'Food Trucks',
  franchise: 'Franchise',
  h: 'Helper Page',
  help: 'Help',
  'helper-clients': 'Helper Clients',
  helper: 'Helper',
  'helper-dashboard': 'Helper Dashboard',
  'helper-earnings': 'Helper Earnings',
  helpers: 'Helpers',
  hire: 'Hire',
  home: 'Home',
  house: 'House',
  household: 'Household',
  'how-it-works': 'How It Works',
  internal: 'Internal',
  invest: 'Invest',
  investments: 'Investments',
  investor: 'Investor',
  invoice: 'Invoice',
  invoices: 'Invoices',
  jobs: 'Jobs',
  join: 'Join',
  kits: 'Kits',
  learn: 'Learn',
  legal: 'Legal',
  lender: 'Lender',
  'life-dashboard': 'Life Dashboard',
  'local-economy': 'Local Economy',
  logistics: 'Logistics',
  marketplace: 'Marketplace',
  media: 'Media',
  messages: 'Messages',
  'my-bids': 'My Bids',
  'my-bookings': 'My Bookings',
  'my-jobs': 'My Jobs',
  'my-properties': 'My Properties',
  'my-quotes': 'My Quotes',
  network: 'Network',
  notifications: 'Notifications',
  offers: 'Offers',
  orders: 'Orders',
  parcels: 'Parcels',
  'oxsteed-credit': 'OxSteed Credit',
  'planned-needs': 'Planned Needs',
  'post-job': 'Post a Job',
  press: 'Press',
  pricing: 'Pricing',
  privacy: 'Privacy',
  pro: 'Pro',
  products: 'Products',
  profile: 'Profile',
  promote: 'Promote',
  'qr-generator': 'QR Generator',
  'qr-payments': 'QR Payments',
  'quote-request': 'Quote Request',
  receipts: 'Receipts',
  referrals: 'Referrals',
  'register': 'Register',
  'request-quote': 'Request a Quote',
  'restaurant-credit': 'Restaurant Credit',
  'restaurant-settlement': 'Restaurant Settlement',
  restaurants: 'Restaurants',
  safety: 'Safety',
  'saved-searches': 'Saved Searches',
  security: 'Security',
  settings: 'Settings',
  'shared-cart': 'Shared Cart',
  statements: 'Statements',
  'tax-reports': 'Tax Reports',
  support: 'Support',
  templates: 'Templates',
  terms: 'Terms',
  'tool-rentals': 'Tool Rentals',
  'top-rated': 'Top Rated',
  translator: 'Translator',
  trust: 'Trust',
  upgrade: 'Upgrade',
  vehicles: 'Vehicles',
  vortex: 'Vortex',
  verify: 'OxSteed Verify',
  wallet: 'Wallet',
};

// Well-known page titles. Everything else is humanized from its path.
const TITLE_NAMES = {
  '/': 'Home',
  '/about': 'About',
  '/accessibility': 'Accessibility',
  '/activity': 'Activity',
  '/affiliate': 'Affiliate',
  '/agreements/new': 'New Agreement',
  '/b/:businessId': 'Business Page',
  '/bids/:bidId': 'Bid Detail',
  '/book/:id': 'Book',
  '/book/business/:id': 'Book a Business',
  '/business-hub': 'Business Hub',
  '/business/:id': 'Business Profile',
  '/business/edit-profile': 'Edit Business Profile',
  '/business/statements': 'Business Statements',
  '/businesses/public/:businessId': 'Business Page',
  '/calendar': 'Calendar',
  '/careers': 'Careers',
  '/careers/:id': 'Career Opening',
  '/careers/employers': 'Career Employers',
  '/careers/interview-tips': 'Interview Tips',
  '/careers/me': 'My Career Applications',
  '/careers/salaries': 'Career Salaries',
  '/consulting': 'Consulting',
  '/consulting-intake': 'Consulting Intake',
  '/blog': 'Blog',
  '/community': 'Community',
  '/dashboard': 'Dashboard',
  '/delivery': 'Delivery',
  '/direct': 'Direct',
  '/discover': 'Discover',
  '/faqs': 'FAQs',
  '/food': 'Food',
  '/food-trucks': 'Food Trucks',
  '/helpers': 'Helpers',
  '/helpers/:id': 'Helper Profile',
  '/hire': 'Hire',
  '/how-it-works': 'How It Works',
  '/invest': 'Invest',
  '/jobs': 'Jobs',
  '/jobs/:id': 'Job Detail',
  '/jobs/public/:jobId': 'Public Job',
  '/learn': 'Learn',
  '/media': 'Media',
  '/messages': 'Messages',
  '/post-job': 'Post a Job',
  '/press': 'Press',
  '/privacy': 'Privacy',
  '/pro': 'OxSteed Pro',
  '/products': 'Products',
  '/profile/:id': 'Public Profile',
  '/restaurants': 'Restaurants',
  '/restaurants/r/:restaurantId': 'Restaurant',
  '/referrals': 'Referrals',
  '/safety': 'Safety Center',
  '/settings': 'Settings',
  '/support': 'Support',
  '/support/escalation': 'Support Escalation',
  '/support/report': 'Report an Issue',
  '/terms': 'Terms',
  '/top-rated': 'Top Rated Services',
  '/trust': 'Trust & Safety',
  '/wallet': 'Wallet',
};

function humanizeSegment(segment) {
  return segment
    .split('-')
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ');
}

function humanizeParam(param) {
  // businessId -> "Business Id", helperId -> "Helper Id".
  return param.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

function sectionFor(routePath) {
  if (routePath === '/') return 'home';
  const first = routePath.split('/').filter(Boolean)[0] || 'home';
  return first;
}

function sectionName(routePath) {
  const key = sectionFor(routePath);
  return SECTION_NAMES[key] || humanizeSegment(key);
}

export { sectionName };

function titleFor(routePath) {
  if (TITLE_NAMES[routePath]) return TITLE_NAMES[routePath];
  if (routePath === '/') return 'Home';
  const words = routePath
    .split('/')
    .filter(Boolean)
    .map((segment) => (segment.startsWith(':') ? humanizeParam(segment.slice(1)) : humanizeSegment(segment)));
  return words.join(' ') || 'Home';
}

function isExcluded(routePath) {
  if (routePath === '*') return true;
  // Root slug profile (D-2364): a '/:param' exact rule would match every
  // top-level page, so /:slug is never hideable here. Hiding a profile
  // stays on its typed routes and profile visibility controls.
  if (routePath === '/:slug') return true;
  if (routePath === '/admin' || routePath.startsWith('/admin/')) return true;
  if (routePath === '/internal' || routePath.startsWith('/internal/')) return true;
  if (routePath === '/status') return true;
  if (routePath === '/practice' || routePath.startsWith('/practice/')) return true;
  if (routePath === '/access' || routePath.startsWith('/access/') || routePath.startsWith('/access-gate/')) return true;
  if (routePath === '/early-access' || routePath.startsWith('/early-access/')) return true;
  if (routePath === '/login' || routePath.endsWith('/login')) return true;
  if (
    routePath === '/impersonate'
    || routePath === '/register/:mode'
    || routePath === '/forgot-password'
    || routePath.startsWith('/reset-password/')
    || routePath === '/confirm-email-change'
    || routePath === '/verify-email'
    || routePath === '/verify-identity'
    || routePath === '/settings/2fa'
  ) return true;
  if (routePath === '/investor/invite' || routePath === '/lender/invite') return true;
  // Single-use token/share entry links.
  if (routePath.split('/').some((seg) => seg === ':token' || seg === ':code' || seg === ':shareToken')) return true;
  return false;
}

export function generateRoutes() {
  const source = fs.readFileSync(APP_PATH, 'utf8');
  const found = new Set();
  for (const match of source.matchAll(/<Route\s+path="([^"]+)"/g)) {
    found.add(match[1]);
  }
  const entries = [...found]
    .filter((routePath) => !isExcluded(routePath))
    .sort()
    .map((routePath) => ({ path: routePath, section: sectionFor(routePath), title: titleFor(routePath) }));
  const unknownSections = [...new Set(entries.map((entry) => entry.section))]
    .filter((section) => !SECTION_NAMES[section]);
  if (unknownSections.length) {
    throw new Error(
      `No curated display name for section(s): ${unknownSections.join(', ')}. Add them to SECTION_NAMES in scripts/generatePageVisibilityRoutes.mjs.`,
    );
  }
  return { entries, total: found.size, excluded: found.size - entries.length };
}

function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log('Usage: node scripts/generatePageVisibilityRoutes.mjs [--write|--check]');
    process.exit(0);
  }
  const check = args.has('--check');
  if ([...args].some((arg) => arg !== '--write' && arg !== '--check')) {
    console.error(`Unknown argument: ${[...args].join(' ')}`);
    process.exit(2);
  }
  const { entries, total, excluded } = generateRoutes();
  const serialized = `${JSON.stringify(entries, null, 2)}\n`;
  if (check) {
    let current = null;
    try {
      current = fs.readFileSync(OUT_PATH, 'utf8');
    } catch {
      current = null;
    }
    if (current === serialized) {
      console.log(`Page visibility registry is up to date (${entries.length} routes from ${total} App.jsx routes, ${excluded} excluded).`);
      return;
    }
    const currentEntries = current ? JSON.parse(current) : [];
    const currentPaths = new Set(currentEntries.map((entry) => entry.path));
    const nextPaths = new Set(entries.map((entry) => entry.path));
    const missing = entries.filter((entry) => !currentPaths.has(entry.path)).map((entry) => entry.path);
    const extra = currentEntries.filter((entry) => !nextPaths.has(entry.path)).map((entry) => entry.path);
    const changed = entries.filter((entry) => {
      const old = currentEntries.find((item) => item.path === entry.path);
      return old && (old.section !== entry.section || old.title !== entry.title);
    }).map((entry) => entry.path);
    console.error('Page visibility registry is stale. Run: node scripts/generatePageVisibilityRoutes.mjs --write');
    if (missing.length) console.error(`  missing (${missing.length}): ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ', ...' : ''}`);
    if (extra.length) console.error(`  extra (${extra.length}): ${extra.slice(0, 10).join(', ')}${extra.length > 10 ? ', ...' : ''}`);
    if (changed.length) console.error(`  changed (${changed.length}): ${changed.slice(0, 10).join(', ')}${changed.length > 10 ? ', ...' : ''}`);
    process.exit(1);
  }
  fs.writeFileSync(OUT_PATH, serialized);
  console.log(`Wrote ${entries.length} routes to server/pageVisibilityRoutes.json (${total} App.jsx routes, ${excluded} excluded).`);
}

// Only run the CLI when executed directly; the client slice may import
// SECTION_NAMES / sectionName / generateRoutes without side effects.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}

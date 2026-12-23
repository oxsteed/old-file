/**
 * Item registry, fuzzy search, and recents for the global command palette
 * (Cmd+K / Ctrl+K). Client-only; the admin tab list is built from the admin
 * navigation contract so labels and grant gates stay in one place.
 */
import api from '../api/axios';
import { REGULAR_NAV, SUPER_NAV } from '../admin/layouts/AdminLayout';
import { isAdminNavItemVisible } from '../admin/layouts/adminNavUtils';
import { buildPaletteIndex } from '../utils/paletteIndex';

// Search, scoring, and recents live in the pure module so they are
// unit-testable with plain node --test; re-exported here so the lazy
// palette module keeps one API.
export { RECENT_STORAGE_KEY, fuzzyScore, searchItems, readRecentIds, pushRecentId, orderForEmptyQuery, mergeDiscoverResults } from '../utils/paletteSearch';

const MAX_DYNAMIC = 5;
const MAX_LIVE = 5;

/**
 * The client palette index. The assembly lives in the pure
 * `paletteIndex.js` so the Discover page builds the same index without
 * pulling in the admin layout; this is a thin wrapper for the lazy
 * palette module.
 */
export function buildClientItems(t, projection, options) {
  return buildPaletteIndex(t, projection, options);
}

/**
 * Admin tabs from the admin navigation contract, with the same grant gating
 * AdminLayout applies: super admins see everything; regular admins only see
 * entries backed by one of their scopes.
 */
export function buildAdminItems(t, { isSuper, scopes, hasOneTruthAccess = false }) {
  const items = [];
  const visible = (entry, superSection) => isAdminNavItemVisible(entry, {
    isSuper,
    scopes,
    hasOneTruthAccess,
    superSection,
  });
  const pushSection = (nav, superSection) => {
    for (const entry of nav) {
      if (!visible(entry, superSection)) continue;
      items.push({
        id: `admin:${entry.to}`,
        path: entry.to,
        label: t(entry.labelKey),
        keywords: entry.to,
        group: 'admin',
      });
    }
  };
  pushSection(REGULAR_NAV, false);
  pushSection(SUPER_NAV, true);
  return items;
}

function bookingLabel(booking, t) {
  const name = booking.service_name || booking.title || booking.helper_name
    || booking.business_name || `#${booking.id}`;
  return `${t('commandPalette.pages.bookings')}: ${name}`;
}

function conversationLabel(conversation, t) {
  const name = conversation.job_title || conversation.subject || conversation.title
    || `#${conversation.id}`;
  return `${t('nav.messages')}: ${name}`;
}

function orderLabel(order, t) {
  return `${t('commandPalette.pages.orders')}: #${order.id}`;
}

function deliveryLabel(order, t) {
  const name = order.restaurant_name || `#${order.id}`;
  return `${name} · #${order.id}`;
}

// Every live endpoint below is caller-scoped server-side (customer_id or
// the caller's own rows), so the palette never surfaces another user's
// orders, bookings, or conversations. D-3151: a failed section is named
// in failedSections and warns with retry in the dialog; it never reads
// as having no orders, bookings, conversations, or Discover results.
// Successful sections still render beside the warning.
async function settleSections(entries) {
  const results = await Promise.allSettled(entries.map(([, load]) => load()));
  const items = [];
  const failedSections = [];
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') items.push(...result.value);
    else failedSections.push(entries[index][0]);
  });
  return { items, failedSections };
}

async function loadBookings() {
  return api.get('/bookings', { params: { limit: 10 } })
    .then(({ data }) => (Array.isArray(data?.data) ? data.data : []));
}

async function loadConversations() {
  return api.get('/messages/conversations', { params: { limit: MAX_DYNAMIC } })
    .then(({ data }) => {
      const payload = data?.data ?? data;
      return Array.isArray(payload) ? payload : (payload?.conversations || []);
    });
}

/** Lazily fetch the user's most recent bookings and conversations. */
export async function fetchDynamicRecents(t) {
  return settleSections([
    ['bookings', () => loadBookings().then((list) => list.slice(0, MAX_DYNAMIC).map((booking) => ({
      id: `booking:${booking.id}`,
      path: '/my-bookings',
      label: bookingLabel(booking, t),
      keywords: 'booking appointment reservation',
      group: 'bookings',
    })))],
    ['conversations', () => loadConversations().then((list) => list.slice(0, MAX_DYNAMIC).map((conversation) => ({
      id: `conversation:${conversation.id}`,
      path: `/messages/${conversation.id}`,
      label: conversationLabel(conversation, t),
      keywords: 'message chat conversation',
      group: 'conversations',
    })))],
  ]);
}

// Open marketplace orders: pending, paid, processing. Completed, cancelled,
// and refunded orders are history, not live.
const OPEN_ORDER_STATUSES = new Set(['pending', 'paid', 'processing']);
// Active bookings: anything not terminally closed.
const ACTIVE_BOOKING_STATUSES = new Set(['pending', 'accepted', 'confirmed', 'in_progress']);

/**
 * Live items for the palette (palette item 3, D-723): the user's own open
 * orders, food deliveries in transit, active bookings, and conversations.
 * Ranked live-first by the pure ordering.
 */
export async function fetchLiveItems(t) {
  return settleSections([
    ['orders', () => api.get('/orders', { params: { limit: 10 } })
      .then(({ data }) => {
        const list = Array.isArray(data?.data) ? data.data : [];
        return list
          .filter((order) => OPEN_ORDER_STATUSES.has(order.status))
          .slice(0, MAX_LIVE)
          .map((order) => ({
            id: `order:${order.id}`,
            path: `/marketplace/orders/${order.id}`,
            label: orderLabel(order, t),
            keywords: 'order purchase',
            group: 'orders',
            livePick: true,
          }));
      })],
    ['deliveries', () => api.get('/food/my/orders', { params: { status: 'active', limit: MAX_LIVE } })
      .then(({ data }) => {
        const list = Array.isArray(data?.orders) ? data.orders : [];
        return list.slice(0, MAX_LIVE).map((order) => ({
          id: `delivery:${order.id}`,
          path: `/food/orders/${order.id}`,
          label: deliveryLabel(order, t),
          keywords: 'delivery food order tracking',
          group: 'deliveries',
          livePick: true,
        }));
      })],
    ['bookings', () => loadBookings().then((list) => list
      .filter((booking) => ACTIVE_BOOKING_STATUSES.has(booking.status))
      .slice(0, MAX_LIVE)
      .map((booking) => ({
        id: `booking:${booking.id}`,
        path: '/my-bookings',
        label: bookingLabel(booking, t),
        keywords: 'booking appointment reservation',
        group: 'bookings',
        livePick: true,
      })))],
    ['conversations', () => loadConversations().then((list) => list.slice(0, MAX_DYNAMIC).map((conversation) => ({
      id: `conversation:${conversation.id}`,
      path: `/messages/${conversation.id}`,
      label: conversationLabel(conversation, t),
      keywords: 'message chat conversation',
      group: 'conversations',
      livePick: true,
    })))],
  ]);
}

/**
 * Live Discover results for the palette (palette item 4, D-724): the same
 * `/discover` search the Discover page runs, capped at 5. Results carry
 * their own `url`, so the palette navigates straight to the result. Only
 * relative in-app URLs are kept; anything else is dropped. A failed
 * read is named in failedSections (D-3151), never as no results.
 * The caller ranks these after the user's own items (mergeDiscoverResults).
 */
export async function fetchDiscoverItems(t, query) {
  const q = String(query || '').trim();
  if (!q) return { items: [], failedSections: [] };
  return settleSections([['discover', () => api.get('/discover', { params: { q, limit: 5 } })
    .then(({ data }) => {
      const list = Array.isArray(data?.results) ? data.results : [];
      return list
        .filter((result) => result && typeof result.url === 'string' && result.url.startsWith('/'))
        .slice(0, 5)
        .map((result) => ({
          id: `discover:${result.type}:${result.id}`,
          path: result.url,
          label: result.title || result.url,
          keywords: `${result.subtitle || ''} ${result.type || ''}`,
          group: 'discover',
        }));
    })]]);
}

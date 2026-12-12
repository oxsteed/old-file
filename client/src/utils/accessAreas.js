// Access page helpers (pure, no React) so the grouping rules shown to people
// are testable on their own. The server decides the groups; this maps a
// server entry to what the card shows and re-checks the section at render.

/**
 * Sections for the Ready / Apply lists (D-2009). State drives the section:
 * an area whose status is ready (owned or granted, Open action) renders in
 * Ready to use even when its catalog group is apply. Every other state
 * keeps the server group, so in-progress areas (draft, needs_info,
 * in_review) stay where they were, and invited areas stay invited. The
 * server already groups this way; regrouping here keeps both /access and
 * /settings/access honest even against a stale payload.
 */
export function groupAccessAreas(data) {
  const invited = Array.isArray(data?.invited) ? data.invited : [];
  const rest = [
    ...(Array.isArray(data?.ready) ? data.ready : []),
    ...(Array.isArray(data?.apply) ? data.apply : []),
  ].filter(Boolean);
  const ready = [];
  const apply = [];
  for (const area of rest) {
    if (area.status === 'ready' || area.group === 'ready') ready.push({ ...area, group: 'ready' });
    else apply.push({ ...area, group: 'apply' });
  }
  return { invited, ready, apply };
}

// Only same-site paths are ever followed from the Access API.
export function safeAccessHref(href) {
  if (typeof href !== 'string') return null;
  if (!href.startsWith('/') || href.startsWith('//') || href.includes('\\')) return null;
  return href;
}

/**
 * The badge for one card, or null. "Ready to use" for public areas nobody
 * has started; "Ready" once an application was approved; "In review" while a
 * reviewer has it; "Not finished" / "Needs details" for an application the
 * person still has to finish.
 */
export function accessBadge(area) {
  if (!area) return null;
  switch (area.status) {
    case 'ready':
      return { tone: 'ok', key: 'access.badge.approved' };
    case 'in_review':
      return { tone: 'review', key: 'access.badge.inReview' };
    case 'needs_info':
      return { tone: 'review', key: 'access.badge.needsInfo' };
    case 'draft':
      return { tone: 'wait', key: 'access.badge.draft' };
    default:
      return area.group === 'ready' && area.action === 'open' ? { tone: 'ok', key: 'access.badge.ready' } : null;
  }
}

const ACTION_KEYS = Object.freeze({
  open: 'access.action.open',
  apply: 'access.action.apply',
  continue: 'access.action.continue',
  view: 'access.action.view',
  upgrade: 'access.action.upgrade',
  sign_in: 'access.action.signIn',
});

/** The button label key, or null when the card shows a note instead. */
export function accessActionKey(area) {
  if (!area) return null;
  if (area.status === 'in_review') return null;
  return ACTION_KEYS[area.action] || null;
}

const SECTOR_KEY = /^[a-z][a-z0-9_]{1,40}$/;

/** The invited area to welcome someone into after sign-up, if any. */
export function welcomeSector(areas, preferred) {
  const invited = Array.isArray(areas?.invited) ? areas.invited : [];
  if (!invited.length) return null;
  if (preferred && SECTOR_KEY.test(preferred) && invited.some((a) => a.sector === preferred)) return preferred;
  const fresh = invited.find((a) => a.justClaimed);
  return (fresh || invited[0]).sector;
}

export function isSectorKey(value) {
  return typeof value === 'string' && SECTOR_KEY.test(value);
}

// ── Settings Access consolidation ──────────────────────────────────────
// The /settings/applications redirect helper lives in
// settingsAccessRedirect.js: App.jsx imports it statically, and this
// module's models must stay in lazy chunks, out of the PWA startup bundle.

// D-1935: the account-menu badge counts real asks only (needs_information
// and invited). The Needs your attention group shows every in-progress item
// (drafts and in-review included, so middle states stay visible), but its
// count is the server badgeCount from the same /me/applications payload the
// menu reads: one source of truth, drafts never inflate it.
const ATTENTION_ORDER = Object.freeze({ needs_information: 0, invited: 1, draft: 2, submitted: 3, in_review: 4 });

export function needsAttentionModel(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const rows = items
    .filter((item) => item && (item.group === 'action' || item.group === 'in_review'))
    .slice()
    .sort((a, b) => (ATTENTION_ORDER[a.status] ?? 9) - (ATTENTION_ORDER[b.status] ?? 9));
  const derived = items.filter(
    (item) => item && item.needsAction && (item.status === 'needs_information' || item.status === 'invited'),
  ).length;
  const serverCount = Number(payload?.badgeCount);
  return {
    // The menu badge reads this same field; prefer it so the two surfaces
    // can never disagree, and fall back to the identical derivation.
    count: Number.isFinite(serverCount) ? serverCount : derived,
    derivedCount: derived,
    rows,
    countedIds: new Set(rows.filter((r) => r.needsAction && (r.status === 'needs_information' || r.status === 'invited')).map((r) => r.id)),
  };
}

// The real next step and its real date for an in-progress item. No date is
// invented: when the source has none, date is null and the card says the
// step without one.
export function attentionNextStep(item) {
  if (!item) return null;
  switch (item.status) {
    case 'draft':
      return { key: 'access.settings.nextStep.draft', date: item.createdAt || null };
    case 'needs_information':
      return { key: 'access.settings.nextStep.needsInfo', date: item.responseDueAt || item.updatedAt || null, due: Boolean(item.responseDueAt) };
    case 'invited':
      return { key: 'access.settings.nextStep.invited', date: item.createdAt || null };
    case 'submitted':
    case 'in_review':
      return { key: 'access.settings.nextStep.inReview', date: item.submittedAt || item.createdAt || null };
    default:
      return null;
  }
}

// Almost ready: a held capability whose activation is incomplete. Real data
// only (the access projection); an account with none gets no group at all.
export function almostReadyModel(access) {
  const held = Array.isArray(access?.personal) ? access.personal : [];
  const activation = access?.activation || {};
  return held
    .filter((capability) => activation[capability] && activation[capability].ready === false)
    .map((capability) => ({
      capability,
      missing: Array.isArray(activation[capability].missing) ? activation[capability].missing : [],
    }));
}

// Identity row: the account email and its honest verification state, never
// a persona label like "a customer".
export function identityModel(user) {
  if (!user?.id) return null;
  return {
    email: user.email || null,
    verified: String(user.didit_status || '').toLowerCase() === 'verified',
  };
}

// One Open row per owned business on the Ready business/restaurant cards
// (D-1933 ownership). Names come from the server; a nameless row is dropped
// rather than rendered blank.
export function businessOpenRows(area) {
  const businesses = Array.isArray(area?.businesses) ? area.businesses : [];
  return businesses
    .filter((b) => b && b.id != null && typeof b.name === 'string' && b.name.trim())
    .map((b) => ({ id: b.id, name: b.name, href: `/business/${encodeURIComponent(String(b.id))}/workspace` }));
}

// Approved date per sector from the applications payload, for the Ready
// cards' "approved on" line. Only real decision dates; absent stays absent.
export function approvedDateBySector(items) {
  const dates = {};
  for (const item of Array.isArray(items) ? items : []) {
    if (item?.status === 'approved' && item.sector && item.decidedAt && !dates[item.sector]) {
      dates[item.sector] = item.decidedAt;
    }
  }
  return dates;
}

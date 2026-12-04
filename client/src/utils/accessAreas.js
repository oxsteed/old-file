// Access page helpers (pure, no React) so the grouping rules shown to people
// are testable on their own. The server decides the groups; this only maps a
// server entry to what the card shows.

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

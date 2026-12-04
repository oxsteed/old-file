// Pure helpers for the sector screens of the Access control center
// (tested in client/scripts/accessControl.test.mjs).

export const LEVEL_ORDER = Object.freeze(['public', 'pro', 'invite_only', 'off']);
const RANK = { public: 0, pro: 1, invite_only: 2, off: 3 };

/** The stricter of two levels; unknown values count as off. */
export function stricterLevel(a, b) {
  const la = a in RANK ? a : 'off';
  const lb = b in RANK ? b : 'off';
  return RANK[la] >= RANK[lb] ? la : lb;
}

/** True when going from one level to another makes something more open. */
export function opensLevel(from, to) {
  return (RANK[to] ?? 3) < (RANK[from] ?? 3);
}

/**
 * Overview groups, in the order the mockup shows them:
 * starter (Public + in the starter set), public_other, pro, invite_only, off
 * (staff-only sectors last inside off).
 */
export function groupSectors(sectors = [], starterKeys = []) {
  const starter = new Set(starterKeys);
  const groups = { starter: [], public_other: [], pro: [], invite_only: [], off: [] };
  for (const s of [...sectors].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
    if (s.staffOnly) { groups.off.push(s); continue; }
    if (s.level === 'public') groups[starter.has(s.key) ? 'starter' : 'public_other'].push(s);
    else if (groups[s.level]) groups[s.level].push(s);
    else groups.off.push(s);
  }
  groups.off.sort((a, b) => Number(Boolean(a.staffOnly)) - Number(Boolean(b.staffOnly)));
  return Object.entries(groups).filter(([, items]) => items.length).map(([key, items]) => ({ key, items }));
}

export function filterSectors(sectors = [], { query = '', level = 'all', starter = 'all', licensed = 'all', starterKeys = [], label = (k) => k } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const inStarter = new Set(starterKeys);
  return sectors.filter((s) => {
    if (level !== 'all' && (s.staffOnly ? 'staff' : s.level) !== level) return false;
    if (starter === 'yes' && !inStarter.has(s.key)) return false;
    if (starter === 'no' && inStarter.has(s.key)) return false;
    if (licensed === 'yes' && !s.counts?.licensed) return false;
    if (licensed === 'no' && s.counts?.licensed) return false;
    if (!q) return true;
    return [s.key, label(s.key)].some((v) => String(v || '').toLowerCase().includes(q));
  });
}

/** Feature counts per effective level for the mini bar ({ public, pro, invite_only, off, locked }). */
export function levelCounts(features = []) {
  const out = { public: 0, pro: 0, invite_only: 0, off: 0, locked: 0 };
  for (const f of features) {
    out[f.effectiveLevel] = (out[f.effectiveLevel] || 0) + 1;
    if (f.requiresLicense && f.license?.status !== 'valid' && f.license?.status !== 'expiring_soon') out.locked += 1;
  }
  return out;
}

// ── Selection ────────────────────────────────────────────────────────────

export function toggleKey(selected, key) {
  const next = new Set(selected);
  if (next.has(key)) next.delete(key); else next.add(key);
  return next;
}

/** 'none' | 'some' | 'all' for a select-all checkbox over selectable keys. */
export function selectionState(selected, keys = []) {
  const n = keys.filter((k) => selected.has(k)).length;
  if (!n) return 'none';
  return n === keys.length ? 'all' : 'some';
}

/** Select-all toggles: some/none -> all; all -> none. */
export function toggleAll(selected, keys = []) {
  const state = selectionState(selected, keys);
  const next = new Set(selected);
  for (const k of keys) {
    if (state === 'all') next.delete(k); else next.add(k);
  }
  return next;
}

/** Keys that can be selected (staff-only sectors are locked). */
export function selectableSectorKeys(sectors = []) {
  return sectors.filter((s) => !s.staffOnly && !s.locked).map((s) => s.key);
}

// ── Bulk preview ─────────────────────────────────────────────────────────

/** Numbers for the confirm dialog from a server preview. */
export function bulkNumbers(preview) {
  const items = preview?.items || [];
  const changing = items.filter((i) => i.action === 'apply' || i.action === 'pending_second_approval');
  return {
    total: items.length,
    apply: items.filter((i) => i.action === 'apply').length,
    pending: items.filter((i) => i.action === 'pending_second_approval').length,
    skipped: items.filter((i) => i.action === 'skipped').length,
    heldBack: items.reduce((n, i) => n + (i.heldBack?.length || 0) + (i.action === 'held_back' ? 1 : 0), 0),
    featuresChanged: changing.reduce((n, i) => n + (i.impacts?.length || 0), 0),
    pendingKeys: items.filter((i) => i.action === 'pending_second_approval').map((i) => i.key),
    heldBackKeys: items.flatMap((i) => (i.action === 'held_back' ? [i.key] : (i.heldBack || []).map((h) => h.key))),
  };
}

// ── Starter set ──────────────────────────────────────────────────────────

/**
 * Split sectors for the starter screen: in the set, Public but not in the
 * set, and not eligible yet (not Public). Staff-only sectors never appear.
 */
export function starterBuckets(sectors = [], keys = []) {
  const set = new Set(keys);
  const visible = sectors.filter((s) => !s.staffOnly).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return {
    inSet: visible.filter((s) => set.has(s.key)),
    publicOther: visible.filter((s) => !set.has(s.key) && s.level === 'public'),
    notEligible: visible.filter((s) => s.level !== 'public'),
  };
}

export function sameKeys(a = [], b = []) {
  if (a.length !== b.length) return false;
  const sa = new Set(a);
  return b.every((k) => sa.has(k));
}

// ── Multi-sector invite composer ─────────────────────────────────────────

/** Sectors that can be shared by invite (not off, not staff). */
export function invitableSectors(sectors = []) {
  return sectors.filter((s) => !s.staffOnly && s.level !== 'off');
}

/**
 * What the selected people would get: open features per sector, and the
 * features left out (Off, or kept on their own lock).
 */
export function inviteSummary(sectors = [], selectedKeys = [], recipients = 0) {
  const chosen = sectors.filter((s) => selectedKeys.includes(s.key));
  let features = 0;
  const perSector = chosen.map((s) => {
    const included = (s.features || []).filter((f) => f.featureLevel !== 'off'
      && !(f.requiresLicense && f.license?.status !== 'valid' && f.license?.status !== 'expiring_soon'));
    const leftOut = (s.features || []).filter((f) => !included.includes(f));
    features += included.length;
    return { key: s.key, included: included.map((f) => f.key), leftOut: leftOut.map((f) => f.key) };
  });
  return { recipients, sectors: chosen.length, features, perSector };
}

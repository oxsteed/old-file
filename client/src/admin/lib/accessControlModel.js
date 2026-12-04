// Pure helpers for the Access control center admin page (tested in
// client/scripts/accessControlModel.test.mjs).

export const LEVELS = Object.freeze(['public', 'pro', 'invite_only', 'off']);
export const SECTOR_ORDER = Object.freeze(['lending', 'money', 'food', 'jobs', 'hiring', 'growth', 'platform']);
export const OPEN_LEVELS = new Set(['public', 'pro']);

/** A licensed feature cannot be opened to the public without a valid license. */
export function isOpenLevelLocked(feature, level) {
  return Boolean(feature?.requiresLicense && OPEN_LEVELS.has(level) && feature?.license?.status !== 'valid'
    && feature?.license?.status !== 'expiring_soon');
}

/** Opening a licensed feature needs a second admin. */
export function needsSecondAdmin(feature, level) {
  return Boolean(feature?.requiresLicense && OPEN_LEVELS.has(level));
}

export function filterFeatures(features = [], { query = '', level = 'all', sector = 'all', label = (k) => k } = {}) {
  const q = String(query || '').trim().toLowerCase();
  return features.filter((f) => {
    if (level !== 'all' && f.effectiveLevel !== level) return false;
    if (sector !== 'all' && f.sector !== sector) return false;
    if (!q) return true;
    return [f.key, label(f.key), f.sector].some((v) => String(v || '').toLowerCase().includes(q));
  });
}

export function groupBySector(features = []) {
  const groups = new Map();
  for (const f of features) {
    if (!groups.has(f.sector)) groups.set(f.sector, []);
    groups.get(f.sector).push(f);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => {
      const ia = SECTOR_ORDER.indexOf(a);
      const ib = SECTOR_ORDER.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    })
    .map(([sector, items]) => ({ sector, items }));
}

export function summaryTiles(summary = {}) {
  return [
    { key: 'public', value: summary.public || 0 },
    { key: 'pro', value: summary.pro || 0 },
    { key: 'invite_only', value: summary.invite_only || 0 },
    { key: 'off', value: summary.off || 0 },
  ];
}

/** True when the stored level differs from what people actually get. */
export function levelDiffers(feature) {
  return Boolean(feature && feature.level !== feature.effectiveLevel);
}

export function parseEmails(text) {
  return [...new Set(String(text || '').split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
}

export function validReason(reason) {
  return String(reason || '').trim().length >= 5;
}

export function formatDate(value, language) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleDateString(language || undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/** Preview link for a feature at an audience (first client route, else home). */
export function previewHref(feature, audience) {
  const route = (feature?.enforcement?.client || [])[0];
  const path = route && !route.includes(':') ? route : `/early-access/${encodeURIComponent(feature?.key || '')}`;
  return `${path}?previewAs=${encodeURIComponent(audience)}`;
}

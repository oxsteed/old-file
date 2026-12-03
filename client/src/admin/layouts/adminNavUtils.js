/**
 * Pure admin-navigation helpers. Kept free of React so node --test can
 * import them without a JSX loader.
 */

export const GROUP_ORDER = ['overview', 'people', 'work', 'support', 'trust', 'money', 'growth', 'operations', 'learn', 'platform'];

export function itemGrantList(item) {
  if (Array.isArray(item?.grants) && item.grants.length) return item.grants;
  if (item?.grant) return [item.grant];
  return [];
}

// Same grant rules the sidebar, workspace home, and admin command palette use.
export function isAdminNavItemVisible(item, { isSuper, scopes = [], hasOneTruthAccess = false, superSection = false } = {}) {
  if (item?.investigationGrant && !(isSuper || hasOneTruthAccess)) return false;
  if (isSuper) return true;
  const grants = itemGrantList(item);
  if (grants.length) return grants.some((grant) => scopes.includes(grant));
  return !superSection;
}

export function nextOpenGroups(current, group) {
  return { ...current, [group]: current[group] === false };
}

export function isNavGroupExpanded(openGroups, group, query) {
  return Boolean(query) || openGroups?.[group] !== false;
}

export function modifierHotkeyLabel(key = 'K', platform) {
  const source = platform ?? (typeof navigator !== 'undefined'
    ? `${navigator.platform || ''} ${navigator.userAgent || ''}`
    : '');
  return /Mac|iPhone|iPad|iPod/i.test(source) ? `⌘${key}` : `Ctrl+${key}`;
}

// Merges regular and super grouped sections into one section per group,
// in a fixed job-function order.
export function mergeNavGroups(regularGroups, superGroups) {
  const byGroup = new Map();
  for (const { group, items } of [...regularGroups, ...superGroups]) {
    if (!byGroup.has(group)) byGroup.set(group, []);
    byGroup.get(group).push(...items);
  }
  const rank = (g) => { const i = GROUP_ORDER.indexOf(g); return i === -1 ? GROUP_ORDER.length : i; };
  return [...byGroup.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([group, items]) => ({ group, items }));
}

// Only discard an entire English legacy branch when all shipped non-English
// catalogs provably resolve every path in that branch themselves. Conservatively
// retain branches with special lookup semantics, sensitive copy, or nonstrings.
const protectedKey = /legal|terms|privacy|clinic|admin|support|credit|payment|invoice|wallet|refund|quote|dispute|security|consent|verification|auth|kyc/i;
const specialKey = /[_.:]/; // i18next context/plural or flat/namespaced keys
const safeKey = key => !specialKey.test(key)
  && !['__proto__', 'constructor', 'prototype'].includes(key);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeString = value => typeof value === 'string' && value.trim().length > 0 && !value.includes('$t(');

export function branchCovered(english, candidate) {
  if (typeof english === 'string') return safeString(english) && safeString(candidate);
  if (!isObject(english) || !isObject(candidate)) return false;
  const keys = Object.keys(english);
  if (!keys.length || !Object.keys(candidate).every(safeKey)) return false;
  return keys.every(key => safeKey(key) && Object.hasOwn(candidate, key) && branchCovered(english[key], candidate[key]));
}

export function eligibleFallbackRoots(english) {
  return new Set(Object.keys(english).filter(key => safeKey(key) && !protectedKey.test(key) && branchCovered(english[key], english[key])));
}

export function constrainFallbackRoots(roots, english, candidate) {
  for (const key of roots) {
    if (!Object.hasOwn(candidate, key) || !branchCovered(english[key], candidate[key])) roots.delete(key);
  }
}

// Nesting can request a different language or namespace, even from a branch
// other than the one being elided. Until explicitly modelled, do not compact
// ANY English fallback when a catalog introduces nesting.
export function containsNestedLookup(value) {
  if (typeof value === 'string') return value.includes('$t(');
  return value !== null && typeof value === 'object' && Object.values(value).some(containsNestedLookup);
}

export function compactEnglishShard(shard, roots) {
  return Object.fromEntries(Object.entries(shard).filter(([key]) => !roots.has(key)));
}

// Lightweight bridge for deferred shell widgets. In isolated component
// fixtures i18n is injected rather than bootstrapped, so no extra load runs.
let partial = () => false;
let loadFull = () => Promise.resolve();
export function registerHomepageLocaleAccess(isPartial, ensureFull) {
  partial = isPartial;
  loadFull = ensureFull;
}
export function hasPartialHomepageLocales() { return partial(); }
export function ensureFullHomepageLocales() { return loadFull(); }

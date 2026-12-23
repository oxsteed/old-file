// Browser sessionStorage is optional. Privacy modes, embedded browsers, and
// storage policy failures can make the getter itself throw, so callers that
// use it for optional impersonation state must never block API connectivity.
export function readSessionStorage(key) {
  try {
    if (typeof globalThis === 'undefined' || !globalThis.sessionStorage) return null;
    return globalThis.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeSessionStorage(key, value) {
  try {
    if (typeof globalThis === 'undefined' || !globalThis.sessionStorage) return;
    globalThis.sessionStorage.setItem(key, value);
  } catch { /* optional storage */ }
}

export function removeSessionStorage(key) {
  try {
    if (typeof globalThis === 'undefined' || !globalThis.sessionStorage) return;
    globalThis.sessionStorage.removeItem(key);
  } catch { /* optional storage */ }
}

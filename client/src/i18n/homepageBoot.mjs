// An optimization only: never treat this test as authentication. The
// authoritative session probe still runs and a recovered user receives the
// full locale before any account-specific surface mounts.
export function isHomepageBootCandidate({ pathname, hostname, search, sessionHint, standalone }) {
  return pathname === '/' && String(hostname || '').toLowerCase() !== 'status.oxsteed.com'
    && !sessionHint && !standalone && !new URLSearchParams(search || '').has('previewAs');
}

export function browserHomepageBootCandidate() {
  if (typeof window === 'undefined') return false;
  try {
    return isHomepageBootCandidate({
      // Location fields are not enumerable in every browser.
      pathname: window.location.pathname,
      hostname: window.location.hostname,
      search: window.location.search,
      sessionHint: ['oxs:session-hint', 'user', 'accessToken', 'refreshToken', 'oxs:preview_as']
        .some(key => localStorage.getItem(key)),
      standalone: window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone || (typeof navigator !== 'undefined' && navigator.standalone),
    });
  } catch {
    // Storage or environment is restricted: preserve the ordinary bootstrap.
    return false;
  }
}

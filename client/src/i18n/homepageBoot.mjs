// An optimization only: never treat this test as authentication. The
// authoritative session probe still runs and a recovered user receives the
// full locale before any account-specific surface mounts.
export function isHomepageBootCandidate({ pathname, hostname, search, sessionHint, standalone }) {
  return hostname?.toLowerCase() !== 'status.oxsteed.com'
    && !sessionHint && !standalone && !new URLSearchParams(search || '').has('previewAs')
    && (pathname === '/' ? 'home' : (pathname === '/login' || pathname === '/join') && 'auth');
}

export function browserHomepageBootCandidate() {
  try {
    if (!document.documentElement.hasAttribute('data-oxs-shell')) return false;
    // Location fields are not enumerable in every browser.
    const { pathname, hostname, search } = window.location;
    return isHomepageBootCandidate({ pathname, hostname, search,
      sessionHint: ['oxs:session-hint', 'user', 'accessToken', 'refreshToken', 'oxs:preview_as']
        .some(key => localStorage.getItem(key)),
      standalone: window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone,
    });
  } catch {
    // Storage or environment is restricted: preserve the ordinary bootstrap.
    return false;
  }
}

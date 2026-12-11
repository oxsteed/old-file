// Settings Access absorbs Settings Applications. The old path stays as a
// redirect that preserves the deep-link query (?apply= / ?request=) and hash
// byte for byte, so emailed and bookmarked links land in the same state.
//
// This helper lives in its own module on purpose: App.jsx imports it
// statically, so anything sharing its module lands in the PWA startup
// bundle. The access-area models in accessAreas.js are only used by lazy
// pages and must stay out of startup (PWA startup budget, PR #947).
export function settingsAccessRedirectTarget(search, hash) {
  const query = typeof search === 'string' && search.startsWith('?') ? search : '';
  const fragment = typeof hash === 'string' && hash.startsWith('#') ? hash : '';
  return `/settings/access${query}${fragment}`;
}

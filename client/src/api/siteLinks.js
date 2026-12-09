import api from './axios';

// Public site links (social profiles + store badges), owned by slice E's
// store/admin control. Contract: GET /api/site-links returns 200
// { links: { facebook?, instagram?, linkedin?, x?, googlePlay?, appStore? } }
// with ONLY the keys whose URL is set present. The footer renders each
// icon/badge only when its key is present; until Emile fills a URL in,
// that icon/badge stays hidden (orderable-only: no dead links, and never a
// hardcoded placeholder URL). The App Store URL is prefilled by slice E's
// migration seed, so the iOS badge shows immediately; the other five start
// empty and hidden.
//
// The result is fetched once per page load and cached in module state. A
// missing or failing endpoint (slice E still landing) resolves to no links,
// so the footer renders without icons/badges instead of breaking.
const KNOWN_LINKS = ['facebook', 'instagram', 'linkedin', 'x', 'googlePlay', 'appStore'];

function cleanLinks(value) {
  const links = value && typeof value === 'object' && !Array.isArray(value) ? value.links : null;
  if (!links || typeof links !== 'object' || Array.isArray(links)) return {};
  const cleaned = {};
  for (const key of KNOWN_LINKS) {
    const url = typeof links[key] === 'string' ? links[key].trim() : '';
    if (url && /^https?:\/\//i.test(url)) cleaned[key] = url;
  }
  return cleaned;
}

let cachedPromise = null;

export function getSiteLinks() {
  if (!cachedPromise) {
    cachedPromise = api.get('/site-links')
      .then((response) => cleanLinks(response?.data))
      .catch(() => ({}));
  }
  return cachedPromise;
}

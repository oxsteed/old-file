// Canonical public profile URLs, vanity-slug aware (D-2361).
// A claimed slug canonicalizes to the root /:slug for helpers and businesses
// alike; typed paths (/helpers/:id, /businesses/public/:id) are the fallback
// when no slug is claimed and forever-redirect aliases otherwise.

export function helperProfilePath({ id, profileSlug, slug } = {}) {
  const resolved = profileSlug || slug;
  if (resolved) return `/${resolved}`;
  return `/helpers/${id}`;
}

export function businessProfilePath({ id, businessId, profileSlug, profile_slug, slug } = {}) {
  const resolved = profileSlug || profile_slug || slug;
  if (resolved) return `/${resolved}`;
  return `/businesses/public/${businessId ?? id}`;
}

export function helperProfileUrl(profile, origin) {
  const base = origin || (typeof window !== 'undefined' ? window.location.origin : '');
  return `${base}${helperProfilePath(profile)}`;
}

export function businessProfileUrl(profile, origin) {
  const base = origin || (typeof window !== 'undefined' ? window.location.origin : '');
  return `${base}${businessProfilePath(profile)}`;
}

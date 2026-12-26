// Exact public Discover and saved-alert contracts. Missing coordinates are
// not zero; a malformed coordinate pair never becomes an unscoped search.
export const DISCOVER_TYPES = ['helper', 'job', 'business', 'tool', 'product'];
export const DISCOVER_RADIUS_MIN = 5;
export const DISCOVER_RADIUS_MAX = 150;
export const DISCOVER_RADIUS_DEFAULT = 60;

export function normalizeDiscoverQuery(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, 200);
}

export function discoverRadius(value) {
  return Math.min(DISCOVER_RADIUS_MAX, Math.max(DISCOVER_RADIUS_MIN, parseInt(value || DISCOVER_RADIUS_DEFAULT, 10) || DISCOVER_RADIUS_DEFAULT));
}

export function discoverCoordinates(lat, lng) {
  const numeric = value => typeof value === 'number' || (typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()));
  if (!numeric(lat) || !numeric(lng)) return null;
  const searchLat = Number(lat);
  const searchLng = Number(lng);
  if (!Number.isFinite(searchLat) || !Number.isFinite(searchLng)
      || Math.abs(searchLat) > 90 || Math.abs(searchLng) > 180 || (searchLat === 0 && searchLng === 0)) return null;
  return { lat: searchLat, lng: searchLng };
}

export function readDiscoverScope(params) {
  const q = normalizeDiscoverQuery(params.get('q'));
  const lat = params.get('lat'), lng = params.get('lng');
  const coordinates = discoverCoordinates(lat,lng);
  const city = String(params.get('city') || '').trim().slice(0,120);
  const state = String(params.get('state') || '').trim().slice(0,120);
  const location = String(params.get('location') || '').trim().slice(0,120);
  const invalid = (lat != null || lng != null) && !coordinates
    || Boolean(city) !== Boolean(state);
  return {
    q, radius: discoverRadius(params.get('radius')),
    type: DISCOVER_TYPES.includes(params.get('type')) ? params.get('type') : null,
    coordinates, city, state, location, invalid,
  };
}

export function discoverScopeParams(scope) {
  const params = new URLSearchParams();
  if (scope.q) params.set('q', normalizeDiscoverQuery(scope.q));
  params.set('radius', String(discoverRadius(scope.radius)));
  if (DISCOVER_TYPES.includes(scope.type)) params.set('type', scope.type);
  if (scope.coordinates) {
    params.set('lat', String(scope.coordinates.lat));
    params.set('lng', String(scope.coordinates.lng));
  }
  if (scope.city && scope.state) {
    params.set('city', scope.city);
    params.set('state', scope.state);
  } else if (scope.location) params.set('location',scope.location);
  return params;
}

export function discoverApiParams(scope) {
  const params = Object.fromEntries(discoverScopeParams(scope));
  // Preserve the endpoint's numeric radius contract.
  return { ...params, radius:scope.radius };
}

export function discoverHref(scope) {
  return `/discover?${discoverScopeParams(scope).toString()}`;
}

export function savedDiscoverScope(alert) {
  const hasLocation = alert?.lat != null || alert?.lng != null;
  const coordinates = discoverCoordinates(alert?.lat,alert?.lng);
  const q = normalizeDiscoverQuery(alert?.query);
  if (!q || (hasLocation && !coordinates)) return null;
  // Alerts store only the keyword, radius and optional coordinate pair.
  // Never borrow the current URL's type, city or coordinates.
  return { q, coordinates, radius:discoverRadius(alert.radius_miles), type:null, city:'', state:'', location:'' };
}

export function safeDiscoverHref(value) {
  return typeof value === 'string' && /^\/(?!\/)/.test(value) && !/[\\\u0000-\u001f]/.test(value) ? value : null;
}

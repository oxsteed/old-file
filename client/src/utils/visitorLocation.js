import api from '../api/axios';
import { getSharedBrowserLocation } from './browserLocation';
import { expandRegionName } from './usStateNames';
import { displayPlaceName } from './placeName.js';

// Visitor location for the footer (D-1767): the visitor's own city/region,
// Springfield, Ohio as the fallback when nothing is known. No new vendor.
//
// Sources, in order, all already used by the app's nearby/jobs surfaces:
//   1. The signed-in user's stored profile city/state (auth payload carries
//      u.city / u.state; server/controllers/authController.js formatAuthUser,
//      server/middleware/auth.js authenticate select). No permission prompt.
//   2. The shared browser geolocation request (utils/browserLocation, the
//      same single cached request HomePage and useNearbyJobs share), reverse
//      geocoded through the existing public GET /api/geo/reverse
//      (api/geo.js reverseGeocode; server returns {city, state, display}
//      with state as the short code, e.g. "OH").
//   3. Fallback: Springfield, Ohio (brand home).
// A denied or unavailable browser location resolves silently to the next
// source; nothing here re-prompts or blocks rendering.

export const FALLBACK_LOCATION = Object.freeze({
  city: 'Springfield',
  state: 'OH',
  region: 'Ohio',
  source: 'fallback',
});

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}


function namedLocation(city, state, source) {
  const cleanCity = displayPlaceName(city);
  if (!cleanCity) return null;
  const cleanState = clean(state);
  // A two-letter state code displays uppercase in the neighbors line
  // ("Springfield, OH"); a spelled-out region gets place-name casing.
  const displayState = /^[a-z]{2}$/i.test(cleanState)
    ? cleanState.toUpperCase()
    : displayPlaceName(cleanState);
  return {
    city: cleanCity,
    state: displayState,
    region: expandRegionName(displayState),
    source,
  };
}

async function browserLocation() {
  try {
    const coords = await getSharedBrowserLocation();
    if (!coords || !Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return null;
    const { data } = await api.get('/geo/reverse', { params: { lat: coords.lat, lng: coords.lng } });
    // Guard the shape: a mocked or partial payload must never invent a city.
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    return namedLocation(data.city, data.state, 'browser');
  } catch {
    return null;
  }
}

export async function resolveVisitorLocation(user) {
  const fromProfile = namedLocation(user?.city, user?.state, 'profile');
  if (fromProfile) return fromProfile;
  return (await browserLocation()) || FALLBACK_LOCATION;
}

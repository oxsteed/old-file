'use strict';

/**
 * Slice C (msg 22/24/25/27): shape and bound of the `messages.metadata`
 * JSONB column. The client may send anything, so only the known keys
 * survive, with tight types and caps. Anything else is dropped, never
 * stored. Unknown kinds are dropped too, so a forged kind cannot make
 * the thread render a card the server never meant to support.
 */

const KNOWN_KINDS = new Set(['voice', 'location', 'gif']);
const MAX_MENTIONS = 20;
const MAX_LABEL_LENGTH = 200;

function clampNumber(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(Math.max(value, min), max);
}

function cleanMention(item) {
  if (!item || typeof item !== 'object') return null;
  const userId = typeof item.userId === 'string' ? item.userId.trim()
    : typeof item.user_id === 'string' ? item.user_id.trim() : '';
  const name = typeof item.name === 'string' ? item.name.trim() : '';
  if (!userId || !name) return null;
  return { userId: userId.slice(0, 120), name: name.slice(0, 120) };
}

function cleanLocation(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const latitude = clampNumber(value.latitude, -90, 90);
  const longitude = clampNumber(value.longitude, -180, 180);
  if (latitude == null || longitude == null) return null;
  const out = { latitude, longitude };
  if (typeof value.label === 'string' && value.label.trim()) {
    out.label = value.label.trim().slice(0, MAX_LABEL_LENGTH);
  }
  out.live = value.live === true;
  if (out.live && typeof value.liveUntil === 'string') {
    const liveUntil = new Date(value.liveUntil);
    if (!Number.isNaN(liveUntil.getTime())) out.liveUntil = liveUntil.toISOString();
  }
  if (out.live && typeof value.live_until === 'string' && !out.liveUntil) {
    const liveUntil = new Date(value.live_until);
    if (!Number.isNaN(liveUntil.getTime())) out.liveUntil = liveUntil.toISOString();
  }
  return out;
}

function sanitizeMessageMetadata(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  if (typeof value.kind === 'string' && KNOWN_KINDS.has(value.kind)) {
    out.kind = value.kind;
  }
  if (value.kind === 'voice') {
    const duration = clampNumber(value.durationSeconds, 0, 3600);
    if (duration != null) out.durationSeconds = Math.round(duration);
  }
  if (Array.isArray(value.mentions)) {
    const mentions = value.mentions.map(cleanMention).filter(Boolean).slice(0, MAX_MENTIONS);
    if (mentions.length) out.mentions = mentions;
  }
  if (value.kind === 'location') {
    const location = cleanLocation(value.location || value);
    if (location) out.location = location;
  }
  return out;
}

/**
 * A live location share is live only while its window is open. Read-time
 * expiry: no sweep has to flip the flag for the bubble to stop showing
 * "Live".
 */
function isLiveLocation(metadata, now = new Date()) {
  if (!metadata || metadata.kind !== 'location') return false;
  const location = metadata.location;
  if (!location || location.live !== true) return false;
  if (!location.liveUntil) return false;
  const until = new Date(location.liveUntil);
  if (Number.isNaN(until.getTime())) return false;
  return until.getTime() > new Date(now).getTime();
}

/** Public map link for a stored location (OpenStreetMap, no API key). */
function locationMapUrl(metadata) {
  const location = metadata?.location;
  if (!location || typeof location.latitude !== 'number' || typeof location.longitude !== 'number') {
    return null;
  }
  return `https://www.openstreetmap.org/?mlat=${location.latitude}&mlon=${location.longitude}#map=16/${location.latitude}/${location.longitude}`;
}

module.exports = {
  sanitizeMessageMetadata,
  isLiveLocation,
  locationMapUrl,
  MAX_MENTIONS,
};

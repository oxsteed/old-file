'use strict';

require('./setup');
const {
  sanitizeMessageMetadata,
  isLiveLocation,
  locationMapUrl,
} = require('../utils/messageMetadata');

describe('sanitizeMessageMetadata (slice C)', () => {
  test('drops everything except the known keys', () => {
    expect(sanitizeMessageMetadata(null)).toEqual({});
    expect(sanitizeMessageMetadata('nope')).toEqual({});
    expect(sanitizeMessageMetadata([])).toEqual({});
    expect(sanitizeMessageMetadata({ kind: 'explode', admin: true })).toEqual({});
  });

  test('keeps a voice kind with a bounded duration', () => {
    expect(sanitizeMessageMetadata({ kind: 'voice', durationSeconds: 42 })).toEqual({
      kind: 'voice',
      durationSeconds: 42,
    });
    expect(sanitizeMessageMetadata({ kind: 'voice', durationSeconds: 99999 })).toEqual({
      kind: 'voice',
      durationSeconds: 3600,
    });
    expect(sanitizeMessageMetadata({ kind: 'voice', durationSeconds: 'soon' })).toEqual({
      kind: 'voice',
    });
  });

  test('keeps a location with clamped coordinates and a live window', () => {
    expect(sanitizeMessageMetadata({
      kind: 'location',
      location: {
        latitude: 91, longitude: -181, label: '  Front gate  ', live: true,
        liveUntil: '2026-12-07T12:30:00.000Z',
      },
    })).toEqual({
      kind: 'location',
      location: {
        latitude: 90, longitude: -180, label: 'Front gate', live: true,
        liveUntil: '2026-12-07T12:30:00.000Z',
      },
    });
    expect(sanitizeMessageMetadata({ kind: 'location', location: { latitude: 'x' } })).toEqual({
      kind: 'location',
    });
  });

  test('keeps at most 20 mentions with user ids and names', () => {
    const mentions = Array.from({ length: 25 }, (_, i) => ({ userId: `u-${i}`, name: `User ${i}` }));
    const cleaned = sanitizeMessageMetadata({ mentions });
    expect(cleaned.mentions).toHaveLength(20);
    expect(cleaned.mentions[0]).toEqual({ userId: 'u-0', name: 'User 0' });
    expect(sanitizeMessageMetadata({ mentions: [{ userId: '', name: 'No id' }, { userId: 'u-1' }] }))
      .toEqual({});
    expect(sanitizeMessageMetadata({ mentions: [{ user_id: 'u-9', name: 'Snake' }] }))
      .toEqual({ mentions: [{ userId: 'u-9', name: 'Snake' }] });
  });
});

describe('isLiveLocation (slice C)', () => {
  const now = new Date('2026-12-07T12:00:00.000Z');
  const live = (liveUntil) => ({
    kind: 'location',
    location: { latitude: 1, longitude: 2, live: true, liveUntil },
  });

  test('live only while the window is open', () => {
    expect(isLiveLocation(live('2026-12-07T12:30:00.000Z'), now)).toBe(true);
    expect(isLiveLocation(live('2026-12-07T11:59:59.000Z'), now)).toBe(false);
    expect(isLiveLocation(live('not-a-date'), now)).toBe(false);
  });

  test('static and non-location metadata are never live', () => {
    expect(isLiveLocation({ kind: 'location', location: { latitude: 1, longitude: 2, live: false } }, now)).toBe(false);
    expect(isLiveLocation({ kind: 'voice', durationSeconds: 5 }, now)).toBe(false);
    expect(isLiveLocation(null, now)).toBe(false);
  });
});

describe('locationMapUrl (slice C)', () => {
  test('builds an OpenStreetMap link from stored coordinates', () => {
    expect(locationMapUrl({ location: { latitude: 40.7128, longitude: -74.006 } }))
      .toBe('https://www.openstreetmap.org/?mlat=40.7128&mlon=-74.006#map=16/40.7128/-74.006');
    expect(locationMapUrl({ location: { latitude: 'x', longitude: 1 } })).toBeNull();
    expect(locationMapUrl({})).toBeNull();
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { venueWallTime, venueWallToInstant } from './reservationVenueTime.js';

test('RS01 venue time is independent of browser or server zone', () => {
  const instant = venueWallToInstant('2030-01-09T19:00','America/Port-au-Prince');
  assert.equal(instant.toISOString(),'2030-01-10T00:00:00.000Z');
  assert.equal(venueWallTime(instant,'America/Port-au-Prince'),'2030-01-09T19:00');
  assert.equal(venueWallTime(instant,'America/Los_Angeles'),'2030-01-09T16:00');
});
test('RS01 skipped and ambiguous DST minutes are refused', () => {
  assert.equal(venueWallToInstant('2030-03-10T02:30','America/New_York'),null);
  assert.equal(venueWallToInstant('2030-11-03T01:30','America/New_York'),null);
  assert.equal(venueWallToInstant('2030-11-03T03:30','America/New_York').toISOString(),'2030-11-03T08:30:00.000Z');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {civilDate,civilBoundary,wallInstant,wallInput,dayKey} from './businessCalendarTime.mjs';
test('business civil day is independent of viewer timezone and month boundaries',()=>{
 const instant='2027-01-01T02:00:00.000Z';
 assert.equal(dayKey(civilDate(instant,'America/Port-au-Prince')),'2026-12-31');
 assert.equal(dayKey(civilDate(instant,'Asia/Tokyo')),'2027-01-01');
 assert.equal(civilBoundary(civilDate(instant,'America/Port-au-Prince'),'America/Port-au-Prince').toISOString(),'2026-12-31T05:00:00.000Z');
 assert.equal(wallInstant('2026-12-31T10:00','America/Port-au-Prince'),'2026-12-31T15:00:00.000Z');
});
test('DST missing and duplicated wall-time cannot silently schedule an appointment',()=>{
 assert.throws(()=>wallInstant('2026-03-08T02:30','America/New_York'));
 assert.throws(()=>wallInstant('2026-11-01T01:30','America/New_York'));
 assert.equal(wallInput(wallInstant('2026-03-08T03:30','America/New_York'),'America/New_York'),'2026-03-08T03:30');
});

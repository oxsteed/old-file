'use strict';
// Test-only native fixture capture: refuses until marker, database identity,
// PG16 and namespace checks pass. No external notification is sent.
const { readlinkSync } = require('node:fs');
const assert = require('node:assert/strict');
const { validateFixtureDsn, actualFixtureIdentity } = require('./verifyPracticeNativeFixture.cjs');
const { normalizeWorldId, withPracticeWorld } = require('../practice/worldScope');
async function main() {
  const [worldId, marker, label] = process.argv.slice(2);
  assert.ok(process.env.PRACTICE_NATIVE_DISPOSABLE === 'true' && process.env.PRACTICE_NO_EGRESS_NET &&
    readlinkSync('/proc/self/ns/net') === process.env.PRACTICE_NO_EGRESS_NET);
  assert.ok(/^fixture-[0-9a-f]{32}$/.test(marker) && marker === process.env.PRACTICE_NATIVE_MARKER);
  assert.ok(normalizeWorldId(worldId) && /^[AB]$/.test(label));
  assert.equal(process.env.OXSTEED_APP_MODE, 'practice');
  assert.equal(process.env.DATABASE_URL, validateFixtureDsn(process.env.PRACTICE_NATIVE_APP_URL, 'practice_fixture_app'));
  const { Client } = require('pg');
  const check = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 });
  await check.connect();
  try { await actualFixtureIdentity(check, 'practice_fixture_app', marker); }
  finally { await check.end(); }
  const { captureOutboundMessage } = require('../services/practiceInboxService');
  const pool = require('../db');
  try {
    const result = await withPracticeWorld(worldId, () => captureOutboundMessage({
      channel:'sms', to:'+15550100000', body: `Synthetic fixture ${marker} world ${label}`,
    }));
    assert.equal(result.captured, true);
    assert.ok(normalizeWorldId(result.id));
    console.log(JSON.stringify({ fixtureMessageId:result.id }));
  } finally { await pool.end(); }
}
if (require.main === module) main().catch(() => { console.error('Synthetic inbox fixture capture failed'); process.exitCode=1; });

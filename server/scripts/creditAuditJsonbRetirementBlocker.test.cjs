'use strict';
// Offline source evidence only: no application DB, provider, or production keys.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { insertComplianceAudit } = require('../services/creditCompliance/audit');
const source = (relative) => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');

test('actual Credit audit history cannot retire JSONB plaintext by rewriting or hashing a shadow', async () => {
  // PGlite has no network listener. A supplied module path is a dependency,
  // not a database endpoint. Missing module fails the proof rather than skips.
  const modulePath = process.env.CREDIT_AUDIT_RETIREMENT_PGLITE_MODULE;
  assert.ok(modulePath && path.isAbsolute(modulePath), 'explicit PGlite module required');
  const { PGlite } = require(modulePath);
  const { pgcrypto } = require(path.join(modulePath, 'dist/contrib/pgcrypto.cjs'));
  const pg = new PGlite({ extensions: { pgcrypto } });
  const ddl = source('migrations/421_oxsteed_credit_foundation.sql')
    .match(/CREATE TABLE IF NOT EXISTS oxsteed_credit_audit_events[\s\S]*?;/)[0];
  const currentMutationRules = source('migrations/624_ws5_audit_evidence_guards.sql')
    .match(/DROP RULE IF EXISTS oxsteed_credit_audit_no_(?:update|delete) ON oxsteed_credit_audit_events;/g);
  assert.equal(currentMutationRules.length, 2);
  const verificationSQL = source('jobs/oxsteedCreditIntegrity.js')
    .match(/`(SELECT COUNT\(\*\)::int AS invalid_count[\s\S]*?chain\.event_hash IS DISTINCT FROM chain\.expected_event_hash)`/)[1];
  const counts = async () => (await pg.query(verificationSQL)).rows[0].invalid_count;
  try {
    // Only fixture FK target stubs; the exact audit table and its hash/DDL
    // come from landed migrations. Never run a source migration elsewhere.
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY); CREATE TABLE oxsteed_credit_partners(id bigint PRIMARY KEY)');
    await pg.exec(ddl);
    await pg.exec('BEGIN');
    await pg.exec(source('migrations/467_oxsteed_credit_audit_hash_chain.sql'));
    await pg.exec('COMMIT');
    await pg.exec(currentMutationRules.join('\n'));
    const first = {
      actionType: 'credit.fixture.evidence', resourceType: 'fixture', resourceId: 'synthetic-1',
      beforeState: { customerName: 'Synthetic prior name' },
      afterState: { bankReference: 'SYNTHETIC REFERENCE', amountMinor: '9007199254740993' },
      metadata: { nested: { contactEmail: 'fixture@example.invalid' } },
    };
    await insertComplianceAudit(pg, first);
    await insertComplianceAudit(pg, { actionType: 'credit.fixture.next', resourceType: 'fixture', resourceId: 'synthetic-2' });
    assert.equal(await counts(), 0);
    const read = () => pg.query('SELECT id::text, event_hash, previous_event_hash, before_state, after_state, metadata FROM oxsteed_credit_audit_events ORDER BY created_at,id');
    const before = (await read()).rows;
    assert.equal(before.length, 2);
    assert.equal(before[1].previous_event_hash, before[0].event_hash);
    // Actual append-only trigger (after migration 624's removal of no-op rules)
    // rejects both erasure and field encryption, even for a synthetic owner.
    for (const sql of [
      "UPDATE oxsteed_credit_audit_events SET after_state=NULL WHERE id=1",
      "UPDATE oxsteed_credit_audit_events SET before_state='{}'::jsonb WHERE id=1",
      "UPDATE oxsteed_credit_audit_events SET metadata='{}'::jsonb WHERE id=1",
      "DELETE FROM oxsteed_credit_audit_events WHERE id=1",
    ]) await assert.rejects(pg.query(sql), { code: '55000' });
    assert.deepEqual((await read()).rows, before);
    // Use real authenticated AES-GCM under a disposable fixture key to make
    // a hypothetical replacement; never touch the canonical event.
    const key = crypto.randomBytes(32);
    const iv = crypto.randomBytes(12);
    const enc = crypto.createCipheriv('aes-256-gcm', key, iv);
    enc.setAAD(Buffer.from('fixture-only/audit/1/after_state'));
    const ciphertext = Buffer.concat([enc.update(JSON.stringify(first.afterState)), enc.final()]);
    const hypothetical = { version: 'fixture-only', iv: iv.toString('hex'), tag: enc.getAuthTag().toString('hex'), ciphertext: ciphertext.toString('hex') };
    const alternatives = [
      { after_state: hypothetical }, { after_state: null },
      { before_state: null }, { metadata: {} },
    ];
    for (const changed of alternatives) {
      const { rows: [proof] } = await pg.query(`
        SELECT a.event_hash AS anchored,
          compute_oxsteed_credit_audit_event_hash(a.previous_event_hash,
            jsonb_populate_record(a,$1::jsonb)) AS changed,
          compute_oxsteed_credit_audit_event_hash(a.previous_event_hash,a) AS original
        FROM oxsteed_credit_audit_events a WHERE a.id=1`, [JSON.stringify(changed)]);
      assert.equal(proof.anchored, proof.original);
      assert.notEqual(proof.anchored, proof.changed);
      assert.equal(before[1].previous_event_hash, proof.original);
      assert.notEqual(before[1].previous_event_hash, proof.changed);
    }
    // Prospective append is not retrospective retirement: new event may link
    // to the prior head with new bytes; no claim of new production protocol.
    await insertComplianceAudit(pg, {
      actionType: 'credit.fixture.opaque', resourceType: 'fixture', resourceId: 'synthetic-3',
      afterState: hypothetical,
    });
    const after = (await read()).rows;
    assert.deepEqual(after.slice(0, 2), before);
    assert.equal(after[2].previous_event_hash, before[1].event_hash);
    assert.equal(await counts(), 0);
    assert.equal(after[0].after_state.bankReference, 'SYNTHETIC REFERENCE');
  } finally {
    await pg.close();
  }
});

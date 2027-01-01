'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.NODE_ENV = 'test';
const stage = require('../security/customer360ProfileJsonbEncryption');
const inPlace = require('../security/customer360ProfileJsonbInPlace');
const { generateExplicitKeyring } = require('../utils/encryptionKeyring');
const key = 'b1'.repeat(32);
const env = { OXSTEED_KEK: key, ENCRYPTION_KEY: 'b2'.repeat(32),
  OXSTEED_DEK_KEYRING: JSON.stringify(generateExplicitKeyring({ newKekHex: key, oldEncryptionKeyHex: 'b2'.repeat(32) })) };
const a = '00000000-0000-4000-8000-000000000111', b = '00000000-0000-4000-8000-000000000222';
const load = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const service = load('services/customer360Summaries.js');
const insertSql = service.match(/`(INSERT INTO customer360_summaries AS s \(customer_id, model_version, summary,[\s\S]*?RETURNING \*, extract\(epoch FROM computed_at\)::text AS computed_epoch)`/)[1];
const profile = { sources: {}, events: { n: 0, lastAt: null }, health: {
  churnBand: 'low', paymentBand: 'medium', supportBand: 'high', computedAt: '2026-01-01T00:00:00.123456+00:00',
}, lifecycle: { stage: 'active', stageSince: '2026-01-01T00:00:00Z', transactions90d: 2,
  computedAt: '2026-01-01T00:00:00Z' }, anomalies: {}, queues: {} };
test('actual source-off hook never reads or writes', async () => {
  assert.equal(stage.STAGE_CUSTOMER360_PROFILE_JSONB, false);
  await stage.captureIfStaged({ query() { throw Error('unexpected database call'); } }, a);
  assert.match(service, /if \(profileJsonbStage.STAGE_CUSTOMER360_PROFILE_JSONB\) \{\s*if\(profileInPlace.WRITE_PROFILE_PATHS_ACTIVE\)throw new Error\("Conflicting customer profile protection stages"\);\s*await profileJsonbStage.captureIfStaged\(client, customerId\);\s*\}\s*row=await profileInPlace.writeIfStaged\(client,row,prepared\);\s*await client.query\("COMMIT"\)/);
  assert.equal(inPlace.WRITE_PROFILE_PATHS_ACTIVE,false);
  assert.equal(await inPlace.lockActorIfStaged({query(){throw Error('unexpected database call');}},a),null);
  assert.equal(await inPlace.prepareWriteIfStaged({query(){throw Error('unexpected database call');}},a,'c360-summary-v1',profile,'0'),null);
  const legacy={customer_id:a,summary:profile};
  assert.equal(await inPlace.writeIfStaged({query(){throw Error('unexpected database call');}},legacy),legacy);
});
test('actual compute upsert, exact private paths, invalidation, rollback, isolation and DSR cascade', async () => {
  const modulePath = process.env.C360_PROFILE_PGLITE_MODULE;
  assert.ok(modulePath && path.isAbsolute(modulePath));
  const { PGlite } = require(modulePath);
  const pg = new PGlite();
  const stageCapture = id => stage.testOnly.capture(pg, id, env);
  const write = (id, value, watermark='9007199254740993', version='c360-summary-v1') => pg.query(insertSql,
    [id, version, JSON.stringify(value), watermark, 10, [], '2025-01-01T00:00:00Z']);
  const get = async id => (await pg.query(`
    SELECT s.customer_id::text,s.model_version,s.event_watermark::text,extract(epoch FROM s.computed_at)::text AS computed_epoch,
       (s.summary->'health')::text AS health_text,(s.summary->'lifecycle')::text AS lifecycle_text,p.health_encrypted,p.lifecycle_encrypted
      FROM customer360_summaries s LEFT JOIN customer360_profile_jsonb_private p ON p.customer_id=s.customer_id
      WHERE s.customer_id=$1`, [id])).rows[0];
  const tx = async fn => { await pg.exec('BEGIN'); try { const r = await fn(); await pg.exec('COMMIT'); return r; }
    catch(e) { await pg.exec('ROLLBACK'); throw e; } };
  try {
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY)');
    await pg.exec(load('migrations/20261103121000_customer360_summaries.sql'));
    await pg.exec(load('staging/customer360-profile-jsonb/schema.sql'));
    await pg.query('INSERT INTO users VALUES($1),($2)',[a,b]);
    await tx(async () => { await write(a,profile); await stageCapture(a); });
    const original = await get(a);
    assert.equal(original.event_watermark,'9007199254740993');
    assert.equal(stage.testOnly.parity(original, original, env),true);
    assert.equal(JSON.parse(stage.testOnly.open(original, original, env).health_text).paymentBand,'medium');
    assert.equal(JSON.parse(stage.testOnly.open(original, original, env).lifecycle_text).transactions90d,2);
    assert.match(original.health_encrypted,/^v2\./);
    assert.notEqual(original.health_encrypted,original.lifecycle_encrypted);
    await tx(async () => { await write(b,{...profile,health:null,lifecycle:null}); await stageCapture(b); });
    const other = await get(b);
    assert.deepEqual(stage.testOnly.open(other,other,env),{health_text:'null',lifecycle_text:'null'});
    assert.throws(()=>stage.testOnly.open(other,original,env));
    assert.throws(()=>stage.testOnly.open(original,{...original,health_encrypted:original.lifecycle_encrypted},env));
    assert.throws(()=>stage.testOnly.open({...original,event_watermark:'9007199254740994'},original,env));
    assert.throws(()=>stage.testOnly.open({...original,computed_epoch:'0.000000'},original,env));
    assert.throws(()=>stage.testOnly.seal(original,{}));
    await pg.query("UPDATE customer360_summaries SET dirty_since=NOW(),claimed_until=NOW() WHERE customer_id=$1",[a]);
    assert.deepEqual(await get(a),original);
    // Old writer update invalidates; unreadable missing sidecar cannot fall
    // back to canonical data in the staged strict proof.
    await write(a,{...profile,health:{...profile.health,churnBand:'high'}});
    const invalidated=await get(a);
    assert.equal(invalidated.health_encrypted,null);
    assert.throws(()=>stage.testOnly.open(invalidated,invalidated,env));
    await tx(()=>stageCapture(a));
    const replacement=await get(a);
    assert.equal(JSON.parse(stage.testOnly.open(replacement,replacement,env).health_text).churnBand,'high');
    // Actual SQL upsert and trigger roll back together when path format fails.
    await assert.rejects(tx(async()=>{await write(a,{...profile,health:{...profile.health,notes:'forbidden extra'}});await stageCapture(a);}));
    assert.deepEqual(await get(a),replacement);
    for(const malformed of [
      {...profile,health:undefined}, {...profile,lifecycle:undefined},
      {...profile,health:{...profile.health,paymentBand:'unknown'}},
      {...profile,lifecycle:{...profile.lifecycle,transactions90d:-1}},
    ]) {
      await assert.rejects(tx(async()=>{await write(a,malformed);await stageCapture(a);}));
      assert.deepEqual(await get(a),replacement);
    }
    // Current model pending never claims source coverage.
    await assert.rejects(tx(async()=>{await write(a,{},'0','pending');await stageCapture(a);}));
    assert.deepEqual(await get(a),replacement);
    // Actual privacy service deletes canonical summary; FK cascade deletes
    // shadow while leaving unrelated customer unaffected.
    await pg.query('DELETE FROM customer360_summaries WHERE customer_id=$1',[a]);
    assert.equal((await pg.query('SELECT count(*)::int n FROM customer360_profile_jsonb_private WHERE customer_id=$1',[a])).rows[0].n,0);
    assert.deepEqual(await get(b),other);
  } finally { await pg.close(); }
});

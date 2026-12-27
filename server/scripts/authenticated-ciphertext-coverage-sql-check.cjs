'use strict';
/** Synthetic isolated embedded PostgreSQL fixture; never uses DATABASE_URL. */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { PGlite } = require(process.env.AUTHENTICATED_COVERAGE_PGLITE_MODULE || '@electric-sql/pglite');
const keyring = require('../utils/encryptionKeyring');
const { _test: { census }, runOwnerAuthenticatedCoverage } = require('../security/authenticatedCiphertextCoverage');
const { contextFor } = require('../security/encryptedColumns');
const single = { table: 'public.users', column: 'totp_secret', purpose: 'tokens', pkColumns: ['id'], bindingColumn: 'id' };
const composite = { table: 'public.career_calendar_connections', column: 'access_token_enc', purpose: 'tokens', pkColumns: ['user_id', 'provider'], bindingColumn: 'user_id' };
const kek = '11'.repeat(32), legacy = '22'.repeat(32);
const keys = keyring.generateExplicitKeyring({newKekHex:kek, oldEncryptionKeyHex:legacy});
const env = { OXSTEED_KEK: kek, ENCRYPTION_KEY: legacy, OXSTEED_DEK_KEYRING: JSON.stringify(keys) };
const ring = keyring.loadKeyring(env);
const encrypt = (entry, row, value='private-fixture') => keyring._internals.encryptWithKeyring(ring, value, contextFor(entry, row));
function legacyV1() {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(legacy,'hex'), iv);
  const ct = Buffer.concat([cipher.update('legacy-fixture'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ct].map(x=>x.toString('hex')).join(':');
}
(async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE users(id BIGINT PRIMARY KEY,totp_secret TEXT);
      CREATE TABLE career_calendar_connections(user_id BIGINT, provider TEXT, access_token_enc TEXT, PRIMARY KEY(user_id,provider));`);
    const retiredRing = { ...ring, activeByPurpose: new Map(ring.activeByPurpose) };
    retiredRing.activeByPurpose.set('tokens', ring.keys.get('tokens-bootstrap-1'));
    const retired = keyring._internals.encryptWithKeyring(retiredRing, 'retired-fixture', contextFor(single, {id:'4'}));
    const active = encrypt(single, {id:'2'});
    const valid = encrypt(single, {id:'3'});
    const parts = valid.split('.');
    const truncated = [...parts.slice(0,4), Buffer.from(parts[4],'base64url').subarray(0,12).toString('base64url')].join('.');
    const wrongPurpose = keyring._internals.encryptWithKeyring(ring, 'wrong-purpose-fixture',{...contextFor(single,{id:'10'}),purpose:'identity'});
    const rows = [
      ['-5', encrypt(single,{id:'-5'})], ['0', null], ['1',''], ['2', active],
      ['3', 'v2.'+parts[1]+'.broken'], ['4',retired], ['5',legacyV1()],
      ['6', active], ['7',truncated], ['8',parts.map((x,i)=>i===1?'tokens-unknown-9':x).join('.')],
      ['9','plaintext-fixture'], ['10',wrongPurpose], ['11','x'.repeat(1000)],
      ['9007199254740993',encrypt(single,{id:'9007199254740993'})],
    ];
    for (const row of rows) await db.query('INSERT INTO users VALUES ($1,$2)',row);
    for (const [id,provider] of [['2','a'],['2','b'],['10','a'],['9007199254740993','z']]) {
      await db.query('INSERT INTO career_calendar_connections VALUES ($1,$2,$3)',[id,provider,encrypt(composite,{user_id:id})]);
    }
    const commands = [];
    const client = { query: async (sql, params) => {
      commands.push(sql);
      return db.query(sql,params);
    }};
    const report = await census(client,{env,columns:[single,composite],limits:{batchSize:2,maxValueBytes:500}});
    assert.equal(report.complete,true); assert.equal(report.nonNullCurrentAuthenticated,false);
    assert.deepEqual(report.totals,{
      scanned:18,nullCells:1,emptyCells:1,oversizedCells:1,malformed:2,unknownFormat:1,
      unknownKey:1,wrongPurpose:1,missingBinding:0,authenticationFailed:1,
      legacyUnreadable:0,legacyAuthenticated:1,retiredAuthenticated:1,currentAuthenticated:7,
    });
    assert.equal(report.columns[1].currentAuthenticated,4);
    assert.equal(report.columns[0].schemaAllowsNull,true);
    assert.equal(commands[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    assert.equal(commands.at(-1),'COMMIT');
    assert.ok(commands.some(x=>x.includes('(t."user_id", t."provider") > ($2, $3)')));
    assert.ok(!commands.some(x=>/\b(?:INSERT|UPDATE|DELETE|ALTER)\b/.test(x)));
    assert.ok(!/private-fixture|plaintext-fixture|9007199254740993|retired-fixture/.test(JSON.stringify(report)));
    const cutoff = await census(client,{env,columns:[single,composite],limits:{batchSize:2,maxRowsPerColumn:2,maxCells:3,maxValueBytes:500}});
    assert.equal(cutoff.complete,false);assert.equal(cutoff.totals.scanned,3);
    assert.equal(cutoff.nonNullCurrentAuthenticated,false);
    const noLegacy = await census(client,{env:{...env,ENCRYPTION_KEY:undefined},columns:[single],limits:{maxValueBytes:500}});
    assert.equal(noLegacy.totals.legacyUnreadable,1);assert.equal(noLegacy.totals.legacyAuthenticated,0);
    // Real SQL rejection for schema mismatch, transaction rollback afterwards.
    await assert.rejects(census(client,{env,columns:[{...composite,pkColumns:['provider','user_id']}]}),/no usable proof/);
    assert.equal(commands.at(-1),'ROLLBACK');
    // Actual PostgreSQL enforces read-only mode, not only query string intent.
    const attemptedWriteClient = {query:async(sql,params)=>{
      const result=await db.query(sql,params);
      if(sql.startsWith('BEGIN')) {
        try {await db.query("INSERT INTO users VALUES (100,'synthetic')");}
        catch(err) {assert.match(err.message,/read-only/i); await db.query('ROLLBACK'); throw Error('read-only verified');}
        throw Error('write unexpectedly accepted');
      }
      return result;
    }};
    await assert.rejects(census(attemptedWriteClient,{env,columns:[single]}),/no usable proof/);
    assert.equal((await db.query('SELECT COUNT(*)::int AS count FROM users WHERE id=100')).rows[0].count,0);
    await db.query('DELETE FROM users');
    await db.query('INSERT INTO users VALUES ($1,$2)', ['-5',encrypt(single,{id:'-5'})]);
    const clean = await census(client,{env,columns:[single,composite],limits:{batchSize:1,maxRowsPerColumn:4,maxCells:5}});
    assert.equal(clean.complete,true); assert.equal(clean.totals.scanned,5);
    assert.equal(clean.nonNullCurrentAuthenticated,true);
    assert.equal(clean.allStorageProtected,false);
    await assert.rejects(runOwnerAuthenticatedCoverage({pool:{connect:()=>{throw Error('must not connect');}}}),/not enabled/);
    console.log('PASS: actual PostgreSQL single/composite keyset, bigint, authenticated generation/errors, legacy, bounds, rollback, hard-off gate');
  } finally { await db.close(); }
})().catch(err=>{console.error(err.message);process.exitCode=1;});

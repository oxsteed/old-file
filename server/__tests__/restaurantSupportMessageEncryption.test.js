'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { generateExplicitKeyring } = require('../utils/encryptionKeyring');
const support = require('../security/restaurantSupportMessageEncryption');
const kek = '1'.repeat(64);
const entries = generateExplicitKeyring({ newKekHex: kek, version: 'fixturemsg' });
const env = { OXSTEED_KEK: kek, OXSTEED_DEK_KEYRING: JSON.stringify(entries) };
const actor = '00000000-0000-4000-8000-000000000111';
const other = '00000000-0000-4000-8000-000000000222';
const token = '00000000-0000-4000-8000-000000000333';
const row = { id: '5', case_id: '7', sender_user_id: actor, sender_type: 'restaurant',
  message: 'Synthetic message — العربية 🧪', translated_message: '', internal_note: true,
  language: 'en', client_message_id: token, created_at: new Date('2026-12-24T00:00:00Z') };

test('both source gates hard-off, explicit messaging keyring, row/case/visibility/translation AAD, strict v2 and no fallback', async () => {
  expect(support.STAGE_RESTAURANT_SUPPORT_MESSAGES).toBe(false);
  expect(support.READ_RESTAURANT_SUPPORT_MESSAGES).toBe(false);
  await expect(support.ownerBatch({})).rejects.toThrow('Message unavailable');
  const sealed = { ...row, ...support.sealRow(row, env) };
  expect(sealed.message_encrypted).toMatch(/^v2\.messaging-/);
  expect(sealed.translated_message_present).toBe(true);
  expect(support.decryptRow(sealed, env)).toEqual({ message: row.message, translated_message: '' });
  const dto = support.presentRow(sealed, true, env);
  expect(dto).toEqual(row);
  expect(support.presentRow(sealed, false, env)).toEqual(row);
  const nullTranslation = { ...row, translated_message: null, message: '' };
  const nullSealed = { ...nullTranslation, ...support.sealRow(nullTranslation, env) };
  expect(support.decryptRow(nullSealed, env)).toEqual({ message: '', translated_message: null });
  expect(nullSealed.translated_message_encrypted).toBeNull();
  for (const changed of [{ id: '6' }, { case_id: '8' }, { sender_type: 'customer' },
    { internal_note: false }, { language: 'fr' }, { client_message_id: null },
    { translated_message_present: false, translated_message_encrypted: null }]) {
    expect(() => support.decryptRow({ ...sealed, ...changed }, env)).toThrow();
  }
  // Retention FK SET NULL does not reconstruct old actor data or break decrypt.
  expect(support.presentRow({ ...sealed, sender_user_id: null }, true, env).sender_user_id).toBeNull();
  expect(() => support.decryptRow({ ...sealed, message_encrypted: null }, env)).toThrow();
  expect(() => support.decryptRow(sealed, { OXSTEED_KEK: kek })).toThrow(); // no bootstrap
  expect(() => support.sealRow(row, { ...env, ENCRYPTION_KEY: kek })).toThrow(); // no reused KEK
  const wrongEnv = { OXSTEED_KEK: kek, OXSTEED_DEK_KEYRING: JSON.stringify(generateExplicitKeyring({ newKekHex: kek, version: 'fixturemsg' })) };
  expect(() => support.decryptRow(sealed, wrongEnv)).toThrow();
  const parts = sealed.message_encrypted.split('.');
  const tag = Buffer.from(parts[4], 'base64url');
  tag[0] ^= 1;
  for (const bad of [tag.toString('base64url'), tag.subarray(0, 4).toString('base64url')]) {
    expect(() => support.decryptRow({ ...sealed, message_encrypted: [...parts.slice(0,4), bad].join('.') }, env)).toThrow();
  }
  expect(() => support.sealRow({ ...row, message: 'x'.repeat(support.MAX_BODY_BYTES + 1) }, env)).toThrow();
  expect(support.projection(true).split(', ')).not.toContain('message');
  expect(support.projection(true).split(', ')).not.toContain('translated_message');
});

test('production source inventory keeps one direct message-body writer and no edits outside encryption helper', () => {
  const root = path.join(__dirname, '..');
  const paths = [];
  function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules','__tests__','runtime','dist','migrations','.git'].includes(e.name) || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && /\.(js|cjs|mjs|ts)$/.test(e.name)) {
        const source = fs.readFileSync(p, 'utf8');
        if (/\b(?:INSERT\s+INTO|UPDATE)\s+restaurant_support_case_messages\b/i.test(source)) paths.push(path.relative(root, p));
      }
    }
  }
  walk(root);
  // Count the one exact native disposable fixture explicitly rather than excluding scripts.
  // Every other direct writer remains an inventory failure.
  expect(paths.sort()).toEqual(['scripts/atomic-message-shadow.native.test.cjs','security/restaurantSupportMessageEncryption.js']);
  const fixture = fs.readFileSync(path.join(root, 'scripts/atomic-message-shadow.native.test.cjs'), 'utf8');
  expect(fixture).toContain('atomic_message_shadow_fixture');
  expect(fixture).toContain('runAtomicMessageShadowFixture');
  expect(fixture).toContain('atomic_message_owner_refused');
});

const modulePath = process.env.PGLITE_MODULE;
(modulePath ? test : test.skip)('actual PostgreSQL original schema + additive migration, exact replay and corruption rollback, owner backfill/verification', async () => {
  const { PGlite } = require(modulePath);
  const db = new PGlite();
  const run = (fn) => db.transaction(fn);
  const fixture = { caseId: '7', senderUserId: actor, senderType: 'customer', message: 'Original fixture',
    language: 'en', internalNote: false, clientMessageId: token };
  const opts = { stage: true, read: true, env };
  try {
    await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY); INSERT INTO users VALUES ('${actor}'),('${other}');
      CREATE TABLE restaurant_support_cases(id bigint PRIMARY KEY); INSERT INTO restaurant_support_cases VALUES (7),(8);
      CREATE TABLE security_audit_log(id bigserial PRIMARY KEY,user_id uuid,action text,resource_type text,resource_id text,details jsonb,status text);`);
    const schema = fs.readFileSync(path.join(__dirname, '../migrations/320_restaurant_support_cases.sql'), 'utf8');
    const original = schema.match(/CREATE TABLE IF NOT EXISTS restaurant_support_case_messages \([\s\S]*?\n\);/)[0];
    await db.exec(original);
    const idem = fs.readFileSync(path.join(__dirname, '../migrations/542_communication_idempotency.sql'), 'utf8');
    await db.exec(idem.slice(idem.indexOf('ALTER TABLE restaurant_support_case_messages')));
    await db.exec(fs.readFileSync(path.join(__dirname, '../migrations/20261227025504_restaurant_support_message_encryption.sql'), 'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname, '../migrations/20261227025504_restaurant_support_message_encryption.sql'), 'utf8'));
    const inserted = await run(client => support.insertCaseMessage(client, fixture, opts));
    expect(inserted.replayed).toBe(false);
    expect(inserted.row.message).toBe(fixture.message);
    expect(inserted.row.message_encrypted).toBeUndefined();
    const { rows: [persisted] } = await db.query('SELECT * FROM restaurant_support_case_messages WHERE id=$1', [inserted.row.id]);
    expect(persisted.message).toBe(fixture.message);
    expect(persisted.message_encrypted).toMatch(/^v2\.messaging-/);
    expect(persisted.translated_message_present).toBe(false);
    await expect(run(client => support.insertCaseMessage(client, fixture, opts))).resolves.toMatchObject({ replayed: true, row: { id: inserted.row.id } });
    // Demonstrate pre-fix SQL returned another actor's row. Exact new
    // scoped replay denies it and changed content/language/visibility.
    const old = await db.query('SELECT * FROM restaurant_support_case_messages WHERE case_id=$1 AND client_message_id=$2', [7, token]);
    expect(old.rows[0].sender_user_id).toBe(actor);
    for (const change of [{ senderUserId: other }, { senderType: 'restaurant' }, { internalNote: true },
      { language: 'fr' }, { message: 'Changed retry' }]) {
      await expect(run(client => support.insertCaseMessage(client, { ...fixture, ...change }, opts)))
        .rejects.toMatchObject({ code: 'message_retry_conflict' });
    }
    expect((await db.query('SELECT count(*)::int AS n FROM restaurant_support_case_messages')).rows[0].n).toBe(1);
    // Separate case with same client key remains legitimate, no cross-case conflation.
    const independent = await run(client => support.insertCaseMessage(client, { ...fixture, caseId: '8', senderUserId: other }, opts));
    expect(independent.row.id).not.toBe(inserted.row.id);
    // Existing translated content stays exactly null/non-null/empty, no reconstruction.
    const { rows: [legacy] } = await db.query(
      `INSERT INTO restaurant_support_case_messages(case_id,sender_user_id,sender_type,message,translated_message,internal_note,language)
       VALUES(7,$1,'restaurant','Legacy fixture','',true,'en') RETURNING *`, [actor]);
    const tx = (database, action) => database.transaction(action);
    const batch = await support.runBatch({ db, transaction: tx, env, limit: 2 });
    expect(batch.staged).toBe(1);
    expect((await support.runBatch({ db, transaction: tx, env })).scanned).toBe(0);
    const { rows: [encryptedLegacy] } = await db.query('SELECT * FROM restaurant_support_case_messages WHERE id=$1',[legacy.id]);
    expect(support.decryptRow(encryptedLegacy, env)).toEqual({ message: 'Legacy fixture', translated_message: '' });
    const verify = await support.runBatch({ db, transaction: tx, env, verify: true });
    expect(verify.verified).toBe(3);
    expect(verify.missing).toBe(0);
    // Actual strict projection contains ciphertext but never raw plaintext.
    const strict = await db.query(`SELECT ${support.projection(true)} FROM restaurant_support_case_messages WHERE id=$1`, [legacy.id]);
    expect(strict.rows[0].message).toBeUndefined();
    expect(support.presentRow(strict.rows[0], true, env).message).toBe('Legacy fixture');
    const rotatedEnv = { OXSTEED_KEK: kek, OXSTEED_DEK_KEYRING: JSON.stringify([
      ...entries.map(entry => ({ ...entry, status: 'retired' })),
      ...generateExplicitKeyring({newKekHex:kek,version:'fixturemsg2'}),
    ]) };
    expect((await support.runBatch({ db, transaction: tx, env: rotatedEnv, verify: true })).activeKeyMismatch).toBe(3);
    expect((await support.runBatch({ db, transaction: tx, env: rotatedEnv, rotate: true })).rotated).toBe(3);
    expect((await support.runBatch({ db, transaction: tx, env: rotatedEnv, verify: true })).verified).toBe(3);
    expect((await support.runBatch({ db, transaction: tx, env: rotatedEnv, rotate: true })).skipped).toBe(3);
    const afterRotate = (await db.query('SELECT * FROM restaurant_support_case_messages WHERE id=$1',[legacy.id])).rows[0];
    expect(afterRotate.message).toBe('Legacy fixture');
    expect(support.decryptRow(afterRotate, rotatedEnv)).toEqual({message:'Legacy fixture',translated_message:''});
    // Corruption fails closed (strict has no plaintext fallback) and evidence reports failure.
    await db.query("UPDATE restaurant_support_case_messages SET message_encrypted='corrupt' WHERE id=$1",[legacy.id]);
    const damaged = (await db.query(`SELECT ${support.projection(true)} FROM restaurant_support_case_messages WHERE id=$1`,[legacy.id])).rows[0];
    expect(() => support.presentRow(damaged, true, rotatedEnv)).toThrow();
    expect((await support.runBatch({ db, transaction: tx, env: rotatedEnv, verify: true })).failed).toBe(1);
    // Missing key during stage rolls back original insertion transaction.
    const prior = (await db.query('SELECT count(*)::int AS n FROM restaurant_support_case_messages')).rows[0].n;
    await expect(run(client => support.insertCaseMessage(client, { ...fixture, clientMessageId: null },
      { stage: true, read: false, env: { OXSTEED_KEK: kek } }))).rejects.toThrow();
    expect((await db.query('SELECT count(*)::int AS n FROM restaurant_support_case_messages')).rows[0].n).toBe(prior);
    // Privileged retry audits exact own body-only release; missing audit
    // dependency prevents release and never inserts duplicate side effects.
    const merchantFixture = { ...fixture, clientMessageId:'00000000-0000-4000-8000-000000000444',
      senderUserId:other, senderType:'restaurant', internalNote:true, message:'merchant internal fixture' };
    await run(client => support.insertCaseMessage(client, merchantFixture, {stage:true,read:true,env:rotatedEnv}));
    const merchantRetry = await run(client => support.insertCaseMessage(client, merchantFixture, {stage:true,read:true,env:rotatedEnv}));
    expect(merchantRetry.replayed).toBe(true);
    const audited = (await db.query('SELECT * FROM security_audit_log')).rows[0];
    expect(audited.user_id).toBe(other);
    expect(audited.details).toEqual({view:'restaurant',reason:'idempotent_replay',messageCount:1,internalCount:1});
    expect(JSON.stringify(audited)).not.toContain('merchant internal fixture');
    await db.exec('DROP TABLE security_audit_log');
    await expect(run(client => support.insertCaseMessage(client, merchantFixture, {stage:true,read:true,env:rotatedEnv})))
      .rejects.toMatchObject({code:'support_message_audit_unavailable'});
    expect((await db.query('SELECT count(*)::int n FROM restaurant_support_case_messages')).rows[0].n).toBe(prior+1);

  } finally { await db.close(); }
}, 30000);

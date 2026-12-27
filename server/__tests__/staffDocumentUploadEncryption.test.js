'use strict';

const { Readable } = require('node:stream');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const encryption = require('../security/staffDocumentUploadEncryption');
const { generateExplicitKeyring } = require('../utils/encryptionKeyring');

const kek = '1'.repeat(64);
const env = { OXSTEED_KEK: kek, OXSTEED_DEK_KEYRING: JSON.stringify(generateExplicitKeyring({ newKekHex: kek, version: 'fixtureupload' })) };
const user = '00000000-0000-4000-8000-000000000111';
const key = 'private/encrypted-staff-documents/' + 'a'.repeat(64) + '.enc';
const bytes = Buffer.from([0, 255, 10, 128, 42, 0, 1]);
const row = { id: '5', restaurant_id: '21', user_id: user, size_bytes: String(bytes.length),
  content_type: 'application/pdf', storage_key: `restaurants/21/staff-documents/${user}/${'a'.repeat(32)}.pdf` };

function provider({ failPut = false, corrupt = false } = {}) {
  const objects = new Map([[row.storage_key, bytes]]);
  return { objects, uploadFile: jest.fn(async (k, value) => {
    if (failPut) throw new Error('synthetic failure');
    objects.set(k, corrupt ? Buffer.from('corrupt') : Buffer.from(value));
    return k;
  }), getObjectStream: jest.fn(async k => objects.has(k) ? Readable.from([objects.get(k)]) : null) };
}

test('source gates stay hard OFF; exact binary v2 encryption, purpose and full AAD/tag fail closed', async () => {
  expect(encryption.STAGE_STAFF_DOCUMENT_ENCRYPTION).toBe(false);
  expect(encryption.READ_STAFF_DOCUMENT_ENCRYPTION).toBe(false);
  await expect(encryption.backfillBatch({})).rejects.toThrow('stage_disabled');
  const sealed = encryption.seal(bytes, row, key, env);
  expect(sealed.toString()).toMatch(/^v2\.uploads-/);
  expect(encryption.open(sealed, row, key, env)).toEqual(bytes);
  expect(encryption.seal(bytes, row, key, env)).not.toEqual(sealed); // random IV
  for (const changed of [{ id: '6' }, { restaurant_id: '22' }, { size_bytes: '8' },
    { content_type: 'image/jpeg' }, { user_id: '00000000-0000-4000-8000-000000000222' }]) {
    expect(() => encryption.open(sealed, { ...row, ...changed }, key, env)).toThrow();
  }
  expect(() => encryption.open(sealed, row, key.replace('a'.repeat(64), 'b'.repeat(64)), env)).toThrow();
  expect(() => encryption.open(sealed, row, key, { OXSTEED_KEK: '2'.repeat(64) })).toThrow();
  const wrongKek = '2'.repeat(64);
  const wrongEnv = { OXSTEED_KEK: wrongKek, OXSTEED_DEK_KEYRING: JSON.stringify(generateExplicitKeyring({ newKekHex: wrongKek, version: 'fixtureupload' })) };
  expect(() => encryption.open(sealed, row, key, wrongEnv)).toThrow();
  const parts = sealed.toString().split('.');
  const tag = Buffer.from(parts[4], 'base64url');
  tag[0] ^= 1;
  for (const altered of [tag.toString('base64url'), Buffer.from(parts[4], 'base64url').subarray(0, 4).toString('base64url')]) {
    expect(() => encryption.open(Buffer.from([...parts.slice(0, 4), altered].join('.')), row, key, env)).toThrow();
  }
  expect(() => encryption.open(Buffer.from(sealed.toString().replace(/^v2/, 'v1')), row, key, env)).toThrow();
});

test('actual 10 MiB binary boundary fits bounded v2 envelope and rejects 1 byte over or exact size mismatch', () => {
  const large = crypto.randomBytes(encryption.MAX_DOCUMENT_BYTES);
  const atLimit = { ...row, size_bytes: String(large.length) };
  const sealed = encryption.seal(large, atLimit, key, env);
  expect(sealed.length).toBeLessThanOrEqual(encryption.MAX_ENVELOPE_BYTES);
  expect(encryption.open(sealed, atLimit, key, env).equals(large)).toBe(true);
  // Same actual decoded bytes if a permissive base64 parser accepts alternate
  // spellings: the canonical roundtrip must still reject noncanonical input.
  const pieces = sealed.toString().split('.');
  for (const altered of [pieces[3] + '=', pieces[3].slice(0, 20) + ' ' + pieces[3].slice(20)]) {
    expect(() => encryption.open(Buffer.from([...pieces.slice(0,3), altered, pieces[4]].join('.')), atLimit, key, env)).toThrow();
  }
  const short = encryption.seal(bytes, row, key, env).toString().split('.');
  expect(() => encryption.open(Buffer.from([short[0],short[1],short[2] + '=',short[3],short[4]].join('.')), row,key,env)).toThrow();

  expect(() => encryption.seal(Buffer.alloc(large.length + 1), { ...row, size_bytes: large.length + 1 }, key, env)).toThrow();
  expect(() => encryption.seal(bytes, { ...row, size_bytes: bytes.length - 1 }, key, env)).toThrow();
});

test('durable compensation precedes put, authenticated roundtrip precedes CAS, no metadata on queue or put/verify failure', async () => {
  for (const failure of ['queue', 'lock', 'put', 'verify', 'cas', 'none']) {
    const storage = provider({ failPut: failure === 'put', corrupt: failure === 'verify' });
    const queue = jest.fn(async () => failure !== 'queue');
    const client = { query: jest.fn(async (sql, params) => {
      if (sql.startsWith('SET LOCAL')) return {};
      if(sql.includes('SELECT id FROM storage_deletion_queue')){
        expect(sql).toContain('FOR UPDATE');
        expect(sql).toContain('not_before > clock_timestamp()');
        return {rows:failure==='lock'?[]:[{id:1}]};
      }
      expect(sql).toContain('encrypted_storage_key IS NULL');
      expect(params.slice(2)).toEqual([encryption.FORMAT, row.restaurant_id, row.storage_key]);
      return { rows: failure === 'cas' ? [] : [{ ...row, encrypted_storage_key: params[1], encrypted_payload_format: params[2] }] };
    }) };
    const attempt = encryption.stageShadow({ row, bytes, client, storage, queue, env });
    if (failure === 'none') {
      const staged = await attempt;
      expect(await encryption.readShadow({ row: staged, storage, env })).toEqual(bytes);
      expect(storage.objects.get(staged.encrypted_storage_key).includes(bytes)).toBe(false);
      expect(staged.storage_key).toBe(row.storage_key);
    } else await expect(attempt).rejects.toThrow();
    expect(queue).toHaveBeenCalledTimes(1);
    if (['queue','lock'].includes(failure)) expect(storage.uploadFile).not.toHaveBeenCalled();
    else {
      expect(queue.mock.invocationCallOrder[0]).toBeLessThan(storage.uploadFile.mock.invocationCallOrder[0]);
      expect(queue.mock.calls[0][0]).toBe(storage.uploadFile.mock.calls[0][0]);
      const lock=client.query.mock.calls.findIndex(([sql])=>sql.includes('SELECT id FROM storage_deletion_queue'));
      expect(client.query.mock.invocationCallOrder[lock]).toBeLessThan(storage.uploadFile.mock.invocationCallOrder[0]);
    }
    if (['queue','lock','put','verify'].includes(failure)) expect(client.query.mock.calls.some(([sql])=>sql.includes('UPDATE restaurant_staff_documents'))).toBe(false);
    // Even ambiguous CAS failure leaves a tracked shadow, not a direct delete.
    expect(storage.objects.has(row.storage_key)).toBe(true);
  }
});

test('bounded reads and two-slot aggregate cap held through consumer delivery', async () => {
  const encryptedRow = { ...row, encrypted_storage_key: key, encrypted_payload_format: encryption.FORMAT };
  const envelope = encryption.seal(bytes, row, key, env);
  const storage = { getObjectStream: jest.fn(async () => Readable.from([envelope])) };
  const oversizeStream = Readable.from([Buffer.alloc(encryption.MAX_ENVELOPE_BYTES + 1)]);
  await expect(encryption.readShadow({ row: encryptedRow, storage: { getObjectStream: async () => oversizeStream }, env })).rejects.toThrow();
  expect(oversizeStream.destroyed).toBe(true);
  let release;
  const delivery = new Promise(r => { release = r; });
  const first = encryption.readShadow({ row: encryptedRow, storage, env }, async () => delivery);
  const second = encryption.readShadow({ row: encryptedRow, storage, env }, async () => delivery);
  await expect(encryption.readShadow({ row: encryptedRow, storage, env })).rejects.toThrow('encryption_busy');
  release();
  await Promise.all([first, second]);
  await expect(encryption.readShadow({ row: encryptedRow, storage, env })).resolves.toEqual(bytes);
});

const modulePath = process.env.PGLITE_MODULE;
(modulePath ? test : test.skip)('actual PostgreSQL WASM migration, bounded backfill idempotence, unique shadows with no null metadata loophole', async () => {
  const { PGlite } = require(modulePath);
  const db = new PGlite();
  const values = new Map();
  try {
    await db.exec(`CREATE TABLE restaurant_staff_documents(id bigint PRIMARY KEY, restaurant_id bigint NOT NULL,
      user_id uuid, size_bytes bigint, content_type text, storage_key text NOT NULL, deleted_at timestamptz);`);
    const migration = fs.readFileSync(path.join(__dirname, '../migrations/20261227022100_staff_document_upload_encryption.sql'), 'utf8');
    await db.exec(migration);
    await db.exec(migration); // additive migration can safely be rehearsed twice
    await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/779_storage_deletion_queue.sql'),'utf8'));
    for (const id of [5, 6, 7, 8]) await db.query(
      'INSERT INTO restaurant_staff_documents(id,restaurant_id,user_id,size_bytes,content_type,storage_key,deleted_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [id, row.restaurant_id, id === 8 ? null : user, row.size_bytes, row.content_type, row.storage_key, id === 7 ? new Date().toISOString() : null]);
    await expect(db.query('UPDATE restaurant_staff_documents SET encrypted_storage_key=$1, encrypted_at=NOW() WHERE id=5', [key])).rejects.toThrow();
    const storage = provider();
    // PGlite has one transaction connection. Mirror the durable queue
    // adapter into the disposable transaction for exact lock SQL. Independent
    // durability/concurrency is covered by controller mock and real PG suite.
    let activeClient;
    const queue = async (k,reason) => { values.set(k, true);await activeClient.query(
      "INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,$2,NOW()+INTERVAL '24 hours')",[k,reason]);return true; };
    const tx = (database, action) => database.transaction(async client=>{activeClient=client;return action(client);});
    const first = await encryption.backfillBatchInternal({ db, transaction: tx, storage, queue, env, limit: 1 });
    expect(first).toEqual({ scanned: 1, staged: 1, skipped: 0, failed: 0, nextAfterId: '5' });
    const second = await encryption.backfillBatchInternal({ db, transaction: tx, storage, queue, env, afterId: '5' });
    expect(second.staged).toBe(2);
    expect((await encryption.backfillBatchInternal({ db, transaction: tx, storage, queue, env })).scanned).toBe(0);
    const { rows } = await db.query('SELECT * FROM restaurant_staff_documents ORDER BY id');
    expect(rows[0].encrypted_storage_key).not.toBe(rows[1].encrypted_storage_key);
    expect(values.has(rows[0].encrypted_storage_key)).toBe(true);
    expect(rows[2].encrypted_storage_key).toBeNull();
    expect(rows[3].encrypted_storage_key).toBeTruthy();
    const verified = await encryption.verifyBatchInternal({ db, transaction: tx, storage, env });
    expect(verified).toEqual({ scanned: 3, verified: 3, missing: 0, failed: 0, skipped: 0, nextAfterId: '8' });
    storage.objects.set(rows[0].encrypted_storage_key, Buffer.from('tamper'));
    expect((await encryption.verifyBatchInternal({db, transaction: tx, storage, env})).failed).toBe(1);
    await expect(db.query('UPDATE restaurant_staff_documents SET encrypted_storage_key=$1 WHERE id=6', [rows[0].encrypted_storage_key])).rejects.toThrow();
  } finally { await db.close(); }
}, 30000);

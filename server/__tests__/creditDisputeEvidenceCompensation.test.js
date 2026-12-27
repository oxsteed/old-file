'use strict';

const fs = require('fs');
const path = require('path');

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../utils/transaction', () => ({
  ...jest.requireActual('../utils/transaction'),
  withTransaction: jest.fn(),
}));
jest.mock('../services/fileScanService', () => ({ assertBufferScanClean: jest.fn(async () => {}) }));
jest.mock('../utils/storage', () => ({
  generateKey: jest.fn(),
  uploadFile: jest.fn(),
  deleteFile: jest.fn(),
  normalizeStorageKey: key => key,
}));
const db = require('../db');
const { withTransaction } = require('../utils/transaction');
const storage = require('../utils/storage');
const { submitDisputeEvidence } = require('../services/oxsteedCreditDisputeEvidenceService');
const { processStorageDeletionQueue } = require('../services/storageCleanupService');
const customerId = '00000000-0000-4000-8000-000000000001';
const disputeId = '00000000-0000-4000-8000-000000000002';
const evidenceId = '00000000-0000-4000-8000-000000000003';
const objectKey = 'credit-dispute-evidence/' + 'a'.repeat(32) + '.jpg';
const winnerKey = 'credit-dispute-evidence/' + 'b'.repeat(32) + '.jpg';
const buffer = Buffer.from('synthetic evidence bytes');
const input = { customerId, disputeId, idempotencyKey: 'synthetic-retry', file: { buffer, originalname: 'fixture.jpg', mimetype: 'image/jpeg' } };

beforeEach(() => {
  jest.clearAllMocks();
  withTransaction.mockImplementation(async (pool, operation) => operation(pool));
  process.env.SIGNED_URL_SECRET = 'synthetic-evidence-signature';
  storage.generateKey.mockReturnValue(objectKey);
  storage.uploadFile.mockImplementation(async key => key);
});

function fixture({ queueFails = false, putFails = false, winner = false, mintFails = false, dbFails = false, expiredReservation = false, closedAfterPut = false } = {}) {
  const queued = new Map(), persisted = new Map();
  let row = null;
  const evidence = key => ({ id: evidenceId, dispute_id: disputeId, customer_id: customerId, kind: 'file',
    note: null, storage_key: key, original_filename: 'fixture.jpg', content_type: 'image/jpeg', size_bytes: buffer.length });
  storage.uploadFile.mockImplementation(async key => {
    expect(queued.has(key)).toBe(true);
    if (putFails) throw new Error('synthetic put failure');
    persisted.set(key, buffer);
    return key;
  });
  storage.deleteFile.mockImplementation(async key => persisted.delete(key));
  db.query.mockImplementation(async (sql, args) => {
    if (sql.includes('SELECT id, customer_id, status FROM oxsteed_credit_disputes')) return { rows: [{ id: disputeId, customer_id: customerId, status: closedAfterPut && sql.includes('FOR SHARE') ? 'closed' : 'open' }] };
    if (sql.includes('SELECT id FROM storage_deletion_queue')) {
      expect(sql).toContain('FOR UPDATE');
      expect(sql).toContain('reason=$2');
      expect(args[1]).toBe('credit-dispute-evidence-upload');
      return { rows: !expiredReservation && queued.has(args[0]) ? [{id:1}] : [] };
    }
    if (sql.includes('SELECT id, storage_key, reason FROM storage_deletion_queue')) {
      expect(sql).toContain('FOR UPDATE');
      return { rows: queued.has(args[1]) ? [queued.get(args[1])] : [] };
    }
    if (sql.includes('WHERE dispute_id = $1 AND idempotency_key = $2')) return { rows: row ? [row] : [] };
    if (sql.includes('INSERT INTO storage_deletion_queue')) {
      if (queueFails) throw new Error('synthetic queue failure');
      queued.set(args[0], { id: 1, storage_key: args[0], attempts: 0, reason: args[1] });
      return { rows: [] };
    }
    if (sql.includes('INSERT INTO oxsteed_credit_dispute_evidence')) {
      if (dbFails) throw new Error('synthetic INSERT failure');
      row = evidence(winner ? winnerKey : args[5]);
      if (winner) persisted.set(winnerKey, buffer);
      return { rows: winner ? [] : [row] };
    }
    if (sql.includes('INSERT INTO oxsteed_credit_audit_events')) {
      if (mintFails) delete process.env.SIGNED_URL_SECRET;
      return { rows: [] };
    }
    if (sql.includes('SELECT id, storage_key, attempts, reason FROM storage_deletion_queue')) return { rows: [...queued.values()] };
    if (sql.includes('SELECT 1 FROM oxsteed_credit_dispute_evidence')) return { rows: row?.storage_key === args[0] ? [{}] : [] };
    if (sql.includes('DELETE FROM storage_deletion_queue') || sql.includes('SET deleted_at = NOW()') || sql.includes('SET deleted_at=NOW()')) {
      queued.delete(objectKey);
      return { rows: [] };
    }
    return { rows: [] };
  });
  return { queued, persisted, row: () => row };
}

test('durable compensation precedes put; unavailable queue fails before uploading', async () => {
  fixture({ queueFails: true });
  await expect(submitDisputeEvidence(input)).rejects.toMatchObject({ code: 'credit_dispute_evidence_upload_failed' });
  expect(storage.uploadFile).not.toHaveBeenCalled();
});

test.each([{ putFails: true }, { dbFails: true }])('failed put/INSERT leaves durable tracked key, never directly deletes', async flags => {
  const f = fixture(flags);
  await expect(submitDisputeEvidence(input)).rejects.toThrow();
  expect(f.queued.has(objectKey)).toBe(true);
  expect(storage.deleteFile).not.toHaveBeenCalled();
  expect((await processStorageDeletionQueue()).deleted).toBe(1);
  expect(storage.deleteFile).toHaveBeenCalledWith(objectKey);
});

test.each([
  [{expiredReservation:true},'credit_dispute_evidence_upload_failed'],
  [{closedAfterPut:true},'credit_dispute_evidence_closed'],
])('expired reservation or closed live dispute rejects evidence without deleting the source', async (flags,code) => {
  const f=fixture(flags);
  await expect(submitDisputeEvidence(input)).rejects.toMatchObject({code});
  expect(f.row()).toBeNull();
  expect(storage.uploadFile).toHaveBeenCalledTimes(1);
  expect(storage.deleteFile).not.toHaveBeenCalled();
  expect(db.query.mock.calls.some(([sql])=>sql.includes('WHERE storage_key=$1 AND reason=$2 RETURNING id'))).toBe(true);
});

test('post-commit signing error retains row and its live file; retry returns original', async () => {
  const f = fixture({ mintFails: true });
  await expect(submitDisputeEvidence(input)).rejects.toMatchObject({ code: 'credit_dispute_evidence_download_unavailable' });
  expect(f.row().storage_key).toBe(objectKey);
  expect(f.persisted.has(objectKey)).toBe(true);
  expect(storage.deleteFile).not.toHaveBeenCalled();
  expect((await processStorageDeletionQueue()).kept).toBe(1);
  expect(storage.deleteFile).not.toHaveBeenCalled();
  process.env.SIGNED_URL_SECRET = 'synthetic-evidence-signature';
  await expect(submitDisputeEvidence(input)).resolves.toMatchObject({ replayed: true, evidence: { id: evidenceId } });
  expect(storage.uploadFile).toHaveBeenCalledTimes(1);
});

test('unknown COMMIT response must retain possibly committed live bytes', async () => {
  const f = fixture();
  withTransaction.mockImplementationOnce(async (pool, operation) => {
    await operation(pool); // durable row
    throw new Error('synthetic lost commit acknowledgement');
  });
  await expect(submitDisputeEvidence(input)).rejects.toThrow('lost commit acknowledgement');
  expect(f.row().storage_key).toBe(objectKey);
  expect(f.persisted.has(objectKey)).toBe(true);
  expect(storage.deleteFile).not.toHaveBeenCalled();
  expect((await processStorageDeletionQueue()).kept).toBe(1);
  expect(storage.deleteFile).not.toHaveBeenCalled();
});

test('concurrent idempotent winner stays live; losing key is queued and drained', async () => {
  const f = fixture({ winner: true });
  await expect(submitDisputeEvidence(input)).resolves.toMatchObject({ replayed: true, evidence: { id: evidenceId } });
  expect(f.row().storage_key).toBe(winnerKey);
  expect(f.queued.has(objectKey)).toBe(true);
  expect((await processStorageDeletionQueue()).deleted).toBe(1);
  expect(storage.deleteFile).toHaveBeenCalledWith(objectKey);
  expect(f.persisted.has(winnerKey)).toBe(true);
});

const modulePath = process.env.PGLITE_MODULE;
(modulePath ? test : test.skip)('actual PostgreSQL queue/record SQL preserves committed object and removes only abandoned contender', async () => {
  const { PGlite } = require(modulePath);
  const pg = new PGlite();
  try {
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY); CREATE TABLE oxsteed_credit_disputes(id uuid PRIMARY KEY, customer_id uuid NOT NULL, status text NOT NULL);
      CREATE TABLE oxsteed_credit_audit_events(action_type text,actor_user_id uuid,customer_id uuid,resource_type text,resource_id text,reason text,request_ip text,after_state jsonb);
      CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz); CREATE TABLE restaurant_sop_acknowledgements(signature_storage_key text);
      CREATE TABLE businesses(cover_image_url text,cover_photo_url text,logo_url text); CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
      ALTER TABLE users ADD COLUMN profile_photo_url text;
      CREATE TABLE marketplace_products(product_image_url text); CREATE TABLE qr_codes(logo_url text); CREATE TABLE support_conversation_messages(attachment_url text);`);
    for (const migration of ['779_storage_deletion_queue.sql', '20261124153600_credit_dispute_evidence.sql', '20261227031800_credit_dispute_evidence_upload_encryption.sql']) {
      await pg.exec(fs.readFileSync(path.join(__dirname, '../migrations', migration), 'utf8'));
    }
    await pg.query('INSERT INTO users(id) VALUES ($1)', [customerId]);
    await pg.query("INSERT INTO oxsteed_credit_disputes VALUES ($1,$2,'open')", [disputeId, customerId]);
    const bytes = new Map();
    storage.uploadFile.mockImplementation(async key => {
      const { rows } = await pg.query('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1', [key]);
      expect(rows).toHaveLength(1);
      bytes.set(key, buffer);
      return key;
    });
    storage.deleteFile.mockImplementation(async key => bytes.delete(key));
    db.query.mockImplementation(async (sql, args) => {
      const result = await pg.query(sql, args);
      if (sql.includes('INSERT INTO oxsteed_credit_audit_events')) delete process.env.SIGNED_URL_SECRET;
      return result;
    });
    // Exercise real BEGIN/COMMIT/ROLLBACK and the exact reservation and
    // live-dispute row locks against the disposable PostgreSQL fixture.
    withTransaction.mockImplementation(async (_pool,operation)=>{
      await pg.exec('BEGIN');
      try { const result=await operation(db); await pg.exec('COMMIT'); return result; }
      catch(error){ await pg.exec('ROLLBACK'); throw error; }
    });
    await expect(submitDisputeEvidence(input)).rejects.toMatchObject({ code: 'credit_dispute_evidence_download_unavailable' });
    const { rows: records } = await pg.query('SELECT id,storage_key FROM oxsteed_credit_dispute_evidence');
    expect(records).toHaveLength(1);
    expect(records[0].storage_key).toBe(objectKey);
    await pg.query("INSERT INTO storage_deletion_queue(storage_key,reason) VALUES($1,'synthetic orphan')", [winnerKey]);
    bytes.set(winnerKey, buffer);
    await pg.query("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour'");
    expect(await processStorageDeletionQueue()).toMatchObject({ scanned: 2, kept: 1, deleted: 1, failed: 0 });
    expect(bytes.has(objectKey)).toBe(true);
    expect(bytes.has(winnerKey)).toBe(false);
    expect(storage.deleteFile).toHaveBeenCalledTimes(1);
    process.env.SIGNED_URL_SECRET = 'synthetic-evidence-signature';
    await expect(submitDisputeEvidence(input)).resolves.toMatchObject({ replayed: true, evidence: { id: records[0].id } });
    expect(storage.uploadFile).toHaveBeenCalledTimes(1);

    const late='credit-dispute-evidence/'+'c'.repeat(32)+'.jpg';
    const closed='credit-dispute-evidence/'+'d'.repeat(32)+'.jpg';
    storage.generateKey.mockReturnValue(late);
    storage.uploadFile.mockImplementation(async key=>{
      bytes.set(key,buffer);
      await pg.query("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour' WHERE storage_key=$1",[key]);
      return key;
    });
    await expect(submitDisputeEvidence({...input,idempotencyKey:'late'})).rejects.toMatchObject({code:'credit_dispute_evidence_upload_failed'});
    expect((await pg.query("SELECT not_before>NOW() AS live FROM storage_deletion_queue WHERE storage_key=$1",[late])).rows[0].live).toBe(true);

    storage.generateKey.mockReturnValue(closed);
    storage.uploadFile.mockImplementation(async key=>{
      bytes.set(key,buffer);
      await pg.query("UPDATE oxsteed_credit_disputes SET status='closed' WHERE id=$1",[disputeId]);
      return key;
    });
    await expect(submitDisputeEvidence({...input,idempotencyKey:'closed'})).rejects.toMatchObject({code:'credit_dispute_evidence_closed'});
    expect((await pg.query('SELECT COUNT(*)::int AS count FROM oxsteed_credit_dispute_evidence')).rows[0].count).toBe(1);
    await pg.query("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour' WHERE storage_key=ANY($1::text[])",[[late,closed]]);
    expect(await processStorageDeletionQueue()).toMatchObject({scanned:2,kept:0,deleted:2,failed:0});
    expect(bytes.has(late)).toBe(false);
    expect(bytes.has(closed)).toBe(false);
    expect(bytes.has(objectKey)).toBe(true);
  } finally { await pg.close(); }
}, 30000);

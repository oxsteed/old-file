'use strict';

const fs = require('fs');
const path = require('path');
jest.mock('../db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('file-type', () => ({ fileTypeFromBuffer: async () => ({mime:'application/pdf'}) }));
jest.mock('../services/fileScanService', () => ({assertBufferScanClean: jest.fn(async () => {})}));
jest.mock('../utils/storage', () => ({
  generateKey: jest.fn(),
  uploadFile: jest.fn(),
  deleteFile: jest.fn(),
  normalizeStorageKey: key => key,
}));
const db = require('../db');
const storage = require('../utils/storage');
const attachments = require('../services/access/requestAttachments');
const cleanup = require('../services/storageCleanupService');
const actor = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const key = 'access-requests/1/'+'a'.repeat(32)+'.pdf';
const file = { originalname:'fixture.pdf', buffer: Buffer.from('%PDF-1.4 synthetic evidence') };
const migration = name => fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const pgTest = process.env.PGLITE_MODULE ? test : test.skip;

pgTest('actual SQL: owner/status fence, ambiguous add retains committed bytes, rollback detach retains bytes, authorized detach queues deletion atomically', async () => {
  const { PGlite } = require(process.env.PGLITE_MODULE);
  const pg = new PGlite();
  let fault = null;
  const bytes = new Map();
  const run = (sql,args) => pg.query(sql,args);
  try {
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY, profile_photo_url text);
      CREATE TABLE access_requests(id bigint PRIMARY KEY, applicant_id uuid NOT NULL, status text NOT NULL, version int NOT NULL, evidence_revision int NOT NULL, policy_version int NOT NULL, updated_at timestamptz);
      CREATE TABLE access_request_decisions(id bigserial PRIMARY KEY, request_id bigint, action text, from_status text,to_status text,request_version int,actor_id uuid,actor_type text,reviewer_authority text,evidence_revision int,policy_version int,public_reason_code text,internal_note text);
      CREATE TABLE signup_provisioning_requests(id uuid PRIMARY KEY);
      CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz);
      CREATE TABLE restaurant_sop_acknowledgements(signature_storage_key text);
      CREATE TABLE businesses(cover_image_url text,cover_photo_url text,logo_url text);
      CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
      CREATE TABLE marketplace_products(product_image_url text); CREATE TABLE qr_codes(logo_url text);
      CREATE TABLE support_conversation_messages(attachment_url text);`);
    for (const name of ['779_storage_deletion_queue.sql','20261201151132_reviewer_read_applications.sql','20261201233400_reviewer_protect_evidence.sql','20261227042400_access_request_attachment_encryption.sql']) await pg.exec(migration(name));
    await run('INSERT INTO users(id) VALUES ($1),($2)',[actor,other]);
    await run("INSERT INTO access_requests VALUES (1,$1,'draft',1,1,1,NOW())",[actor]);
    db.query.mockImplementation(run);
    db.connect.mockImplementation(async () => ({query: async (sql,args) => {
      if (sql === 'COMMIT' && fault === 'rollback') { fault = null; await pg.query('ROLLBACK'); throw Error('rollback before commit'); }
      const result = await run(sql,args);
      if (sql === 'COMMIT' && fault === 'lost' && (await pg.query('SELECT COUNT(*)::int n FROM access_request_attachments')).rows[0].n === 1) { fault = null; throw Error('lost commit acknowledgement'); }
      return result;
    }, release: () => {}}));
    storage.generateKey.mockReturnValue(key);
    storage.uploadFile.mockImplementation(async (k,b) => {
      expect((await run('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1',[k])).rows).toHaveLength(1);
      bytes.set(k,b); return k;
    });
    storage.deleteFile.mockImplementation(async k => bytes.delete(k));
    await expect(attachments.addAttachment(other,1,file)).rejects.toMatchObject({status:404});
    expect(storage.uploadFile).not.toHaveBeenCalled();
    fault = 'lost';
    await expect(attachments.addAttachment(actor,1,file)).rejects.toThrow('lost commit acknowledgement');
    const [{id}] = (await run('SELECT id FROM access_request_attachments')).rows;
    expect((await run('SELECT version,evidence_revision FROM access_requests')).rows[0]).toEqual({version:2,evidence_revision:2});
    await run('UPDATE storage_deletion_queue SET not_before=NOW()-interval \'1 hour\'');
    expect((await cleanup.processStorageDeletionQueue()).kept).toBe(1);
    expect(bytes.has(key)).toBe(true);
    fault = 'rollback';
    await expect(attachments.deleteForApplicant(actor,1,id)).rejects.toThrow('rollback before commit');
    expect((await run('SELECT id FROM access_request_attachments')).rows).toHaveLength(1);
    expect((await run('SELECT id FROM storage_deletion_queue')).rows).toHaveLength(0);
    expect(bytes.has(key)).toBe(true);
    expect(storage.deleteFile).not.toHaveBeenCalled();
    // Retained restricted shadow and original references both survive the
    // worker; the exact authorized detach queues both, atomically.
    const shadow='private/encrypted-access-request-attachments/'+'b'.repeat(64)+'.enc';
    await run("UPDATE access_request_attachments SET encrypted_storage_key=$1,encrypted_payload_format='access-request-attachment-v2',encrypted_at=NOW(),restricted=true",[shadow]);
    bytes.set(shadow,Buffer.from('synthetic shadow'));
    await run("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,'fixture',NOW()-interval '1 hour')",[shadow]);
    expect((await cleanup.processStorageDeletionQueue()).kept).toBe(1);
    expect(bytes.has(shadow)).toBe(true);
    await run("UPDATE access_requests SET status='submitted'");
    await expect(attachments.deleteForApplicant(actor,1,id)).rejects.toMatchObject({status:409});
    await run("UPDATE access_requests SET status='needs_information'");
    await expect(attachments.deleteForApplicant(actor,1,id)).resolves.toMatchObject({status:200});
    expect((await run('SELECT id FROM access_request_attachments')).rows).toHaveLength(0);
    expect((await run('SELECT version,evidence_revision FROM access_requests')).rows[0]).toEqual({version:3,evidence_revision:3});
    expect((await run('SELECT action FROM access_request_decisions ORDER BY id')).rows).toEqual([{action:'attach'},{action:'detach'}]);
    expect(bytes.has(key)).toBe(true);
    await run('UPDATE storage_deletion_queue SET not_before=NOW()-interval \'1 hour\'');
    expect((await cleanup.processStorageDeletionQueue()).deleted).toBe(2);
    expect(bytes.has(key)).toBe(false);
    expect(bytes.has(shadow)).toBe(false);
  } finally { await pg.close(); }
});

test('failed durable reservation prevents any file put, and ownership remains required', async () => {
  const row = {id:1, applicant_id:actor, status:'draft',version:1,evidence_revision:1,policy_version:1};
  const query = jest.fn(async (sql,args) => {
    if (sql.includes('SELECT * FROM access_requests')) return {rows:args[1] === actor ? [row] : []};
    if (sql.includes('SELECT COUNT(*)')) return {rows:[{n:0}]};
    return {rows:[]};
  });
  db.connect.mockResolvedValue({query,release:jest.fn()});
  db.query.mockRejectedValue(new Error('synthetic reservation unavailable'));
  storage.generateKey.mockReturnValue(key);
  storage.uploadFile.mockClear();
  await expect(attachments.addAttachment(actor,1,file)).rejects.toMatchObject({status:500});
  expect(storage.uploadFile).not.toHaveBeenCalled();
  await expect(attachments.addAttachment(other,1,file)).rejects.toMatchObject({status:404});
  expect(storage.uploadFile).not.toHaveBeenCalled();
});

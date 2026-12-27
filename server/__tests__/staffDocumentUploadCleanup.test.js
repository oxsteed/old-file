'use strict';

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../utils/storage', () => ({ deleteFile: jest.fn(), normalizeStorageKey: k => k, listEncryptedStaffShadowPage: jest.fn(), listKeysByPrefix: jest.fn(async () => []) }));
jest.mock('../security/staffDocumentUploadEncryption', () => ({...jest.requireActual('../security/staffDocumentUploadEncryption')}));
const db = require('../db');
const storage = require('../utils/storage');
const { processStorageDeletionQueue } = require('../services/storageCleanupService');

test('cleanup worker keeps both live document keys (including unknown commit) and deletes only unreferenced staged objects', async () => {
  const source = 'restaurants/21/staff-documents/fixture-source.pdf';
  const shadow = 'private/encrypted-staff-documents/' + 'a'.repeat(64) + '.enc';
  const orphan = 'private/encrypted-staff-documents/' + 'b'.repeat(64) + '.enc';
  db.query.mockImplementation(async (sql, params) => {
    if (sql.includes('SELECT id, storage_key, attempts')) return { rows: [
      { id: 1, storage_key: source }, { id: 2, storage_key: shadow }, { id: 3, storage_key: orphan },
    ] };
    if (sql.includes('SELECT id, storage_key, reason FROM storage_deletion_queue')) {
      expect(sql).toContain('FOR UPDATE');
      return {rows:[{id:params[0],storage_key:params[1],reason:params[1]===source?'restaurant-staff-document-staged':'staff-document-encryption-staged'}]};
    }
    if (sql.includes('FROM restaurant_staff_documents')) {
      expect(sql).toContain('(storage_key=$1 OR encrypted_storage_key=$1) AND deleted_at IS NULL');
      return { rows: [source, shadow].includes(params[0]) ? [{}] : [] };
    }
    return { rows: [] };
  });
  const outcome = await processStorageDeletionQueue();
  expect(outcome).toEqual({ scanned: 3, kept: 2, deleted: 1, failed: 0 });
  expect(storage.deleteFile).toHaveBeenCalledTimes(1);
  expect(storage.deleteFile).toHaveBeenCalledWith(orphan);
});

test('retention retry SQL explicitly enumerates both old and shadow keys and excludes already queued objects', () => {
  // Real SQL execution is covered by the optional PostgreSQL fixture below.
  const source = require('fs').readFileSync(require('path').join(__dirname, '../services/restaurantRetentionService.js'), 'utf8');
  expect(source).toContain('RETURNING id, storage_key, encrypted_storage_key');
  expect(source).toContain('VALUES (d.storage_key), (d.encrypted_storage_key)');
  expect(source).toContain('q.storage_key = object_key.storage_key');
});

const modulePath = process.env.PGLITE_MODULE;
(modulePath ? test : test.skip)('actual PostgreSQL offboarding recovery query returns only unqueued keys from same tenant/person', async () => {
  const { PGlite } = require(modulePath);
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE restaurant_staff_documents(id bigint, restaurant_id bigint, user_id uuid,
      storage_key text, encrypted_storage_key text, deleted_at timestamptz);
      CREATE TABLE storage_deletion_queue(storage_key text);`);
    const person = '00000000-0000-4000-8000-000000000111';
    const other = '00000000-0000-4000-8000-000000000222';
    for (const [id, tenant, user, plain, shadow, deleted] of [
      [1,21,person,'old1','shadow1',true], [2,21,person,'old2','shadow2',true], [3,21,person,'old3','shadow3',false],
      [4,22,person,'otherTenant','otherTenantShadow',true], [5,21,other,'otherPerson','otherPersonShadow',true],
      [6,21,person,'legacyOnly',null,true], [7,21,person,'old7','shadow7',true],
    ]) await db.query('INSERT INTO restaurant_staff_documents VALUES ($1,$2,$3,$4,$5,$6)', [id,tenant,user,plain,shadow,deleted ? new Date().toISOString() : null]);
    await db.query('INSERT INTO storage_deletion_queue VALUES ($1),($2)', ['old1','shadow2']);
    const source = require('fs').readFileSync(require('path').join(__dirname, '../services/restaurantRetentionService.js'), 'utf8');
    const query = source.match(/\x60(SELECT object_key.storage_key FROM restaurant_staff_documents d[\s\S]*?NOT EXISTS \([\s\S]*?\n        \))\x60/)[1];
    const result = await db.query(query, [21, person, [7]]);
    expect(result.rows.map(r => r.storage_key).sort()).toEqual(['legacyOnly','old2','shadow1']);
  } finally { await db.close(); }
}, 15000);

test('hard-OFF skips reserved prefix; staged bounded aged orphan sweep skips live/malformed/new/unknown and requeues delayed orphan', async () => {
  const { sweepOrphanedProfileMedia, sweepEncryptedStaffShadows } = require('../services/storageCleanupService');
  const gate = require('../security/staffDocumentUploadEncryption');
  const old = new Date(Date.now() - 48 * 3600 * 1000);
  const shape = value => 'private/encrypted-staff-documents/' + value.repeat(64) + '.enc';
  const live = shape('a'), orphan = shape('b'), recent = shape('c'), unknown = shape('d'), pending = shape('e');
  storage.listEncryptedStaffShadowPage.mockResolvedValue({ objects: [
    { key: live, lastModified: old }, { key: orphan, lastModified: old },
    { key: recent, lastModified: new Date() }, { key: unknown, lastModified: null },
    { key: pending, lastModified: old }, { key: 'private/encrypted-staff-documents/invalid.enc', lastModified: old },
  ], nextCursor: 's3:next-page' });
  storage.listEncryptedStaffShadowPage.mockClear();
  expect(gate.STAGE_STAFF_DOCUMENT_ENCRYPTION).toBe(false);
  await sweepOrphanedProfileMedia({ limit: 6 });
  expect(storage.listEncryptedStaffShadowPage).not.toHaveBeenCalled();
  gate.STAGE_STAFF_DOCUMENT_ENCRYPTION = true;
  db.query.mockImplementation(async (sql, params) => {
    if (sql.includes('FROM storage_deletion_queue WHERE storage_key=')) return { rows: params[0] === pending ? [{}] : [] };
    if (sql.includes('FROM restaurant_staff_documents')) return { rows: params[0] === live ? [{}] : [] };
    return { rows: [] }; // Previously deleted queue row is absent from pending lookup.
  });
  try {
    const result = await sweepOrphanedProfileMedia({ limit: 6 });
    expect(result).toEqual({ scanned: 6, queued: 1 });
    expect(storage.listEncryptedStaffShadowPage).toHaveBeenCalledWith({ limit: 6, cursor: null });
    const inserts = db.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO storage_deletion_queue'));
    expect(inserts.at(-1)[1]).toEqual([orphan, 'staff-document-encryption-orphan', 168]);
    expect(inserts.some(([, params]) => [live, recent, unknown, pending].includes(params[0]))).toBe(false);
    // Sweep only queues. Actual deletion still goes through active-reference check.
    expect(storage.deleteFile.mock.calls.some(([key]) => key === live)).toBe(false);
    // Worker advances through later pages instead of repeating the first N.
    const later = shape('f');
    storage.listEncryptedStaffShadowPage.mockResolvedValueOnce({ objects: [{ key: later, lastModified: old }], nextCursor: null });
    await sweepOrphanedProfileMedia({ limit: 6 });
    expect(storage.listEncryptedStaffShadowPage).toHaveBeenLastCalledWith({ limit: 6, cursor: 's3:next-page' });
    expect(db.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO storage_deletion_queue')).at(-1)[1][0]).toBe(later);
    // Owner cursor is explicit and failed page does not advance.
    storage.listEncryptedStaffShadowPage.mockRejectedValueOnce(new Error('synthetic provider failure'));
    const failed = await sweepEncryptedStaffShadows({ limit: 5, cursor: 's3:owner-page' });
    expect(failed.failed).toBe(true);
    expect(failed.nextCursor).toBe('s3:owner-page');

  } finally { gate.STAGE_STAFF_DOCUMENT_ENCRYPTION = false; }
});

(modulePath ? test : test.skip)('actual PostgreSQL queue fence, conditional refresh and live/retained reference checks for all staff namespaces',async()=>{
 const {PGlite}=require(modulePath),fs=require('fs'),path=require('path');
 const fixture=new PGlite();
 const {reserveStaffUpload,refreshStaffReservations,isStaffReservationKey}=require('../security/staffUploadReservation');
 try{
  await fixture.exec(fs.readFileSync(path.join(__dirname,'../migrations/779_storage_deletion_queue.sql'),'utf8'));
  await fixture.exec(`CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz,user_id uuid);
  CREATE TABLE restaurant_sop_acknowledgements(signature_storage_key text,user_id uuid);
  CREATE TABLE businesses(cover_image_url text,cover_photo_url text,logo_url text);
  CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
  CREATE TABLE users(profile_photo_url text);
  CREATE TABLE marketplace_products(product_image_url text);
  CREATE TABLE qr_codes(logo_url text);
  CREATE TABLE support_conversation_messages(attachment_url text);`);
  const owner='00000000-0000-4000-8000-000000000111';
  const doc=`restaurants/21/staff-documents/${owner}/${'a'.repeat(32)}.pdf`;
  const shadow='private/encrypted-staff-documents/'+'b'.repeat(64)+'.enc';
  const signature=`restaurants/21/sop-signatures/${owner}/${'c'.repeat(32)}.png`;
  const removed=`restaurants/21/staff-documents/${owner}/${'d'.repeat(32)}.pdf`;
  const expired=`restaurants/21/staff-documents/${owner}/${'e'.repeat(32)}.pdf`;
  const reasons=['restaurant-staff-document-staged','staff-document-encryption-staged','restaurant-sop-signature-staged','restaurant-document-deleted','restaurant-staff-document-staged'];
  expect([doc,shadow,signature].every(isStaffReservationKey)).toBe(true);
  expect(['restaurants/21/menus/x','restaurants/21/sop-signatures-other/x','public-uploads/x'].some(isStaffReservationKey)).toBe(false);
  for(const [key,reason] of [doc,shadow,signature,removed,expired].map((key,i)=>[key,reasons[i]]))
    await fixture.query("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,$2,NOW()-INTERVAL '1 hour')",[key,reason]);
  const refused=[];
  // Model a durable reservation that has already expired before its writer
  // could acquire the fence. Actual PostgreSQL predicate refuses it.
  await fixture.exec('BEGIN');
  await expect(reserveStaffUpload({key:expired,reason:reasons[4],client:fixture,queue:async()=>true,onReserved:r=>refused.push(r)})).rejects.toThrow(/reservation unavailable/);
  await fixture.exec('ROLLBACK');
  await refreshStaffReservations(fixture,refused);
  expect((await fixture.query("SELECT not_before>NOW() AS future FROM storage_deletion_queue WHERE storage_key=$1",[expired])).rows[0].future).toBe(true);
  // A concurrent explicit erase reason is not reopened/extended by stale
  // uncertain staged upload compensation.
  await refreshStaffReservations(fixture,[{key:removed,reason:reasons[0]}]);
  expect((await fixture.query("SELECT reason,not_before<=NOW() AS due FROM storage_deletion_queue WHERE storage_key=$1",[removed])).rows[0]).toEqual({reason:'restaurant-document-deleted',due:true});
  await fixture.query("INSERT INTO restaurant_staff_documents VALUES($1,$2,NULL,NULL),($3,NULL,NOW(),NULL)",[doc,shadow,removed]);
  await fixture.query("INSERT INTO restaurant_sop_acknowledgements VALUES($1,NULL)",[signature]);
  await fixture.query("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour' WHERE storage_key=$1",[expired]);
  db.query.mockImplementation((sql,p=[])=>fixture.query(sql,p));
  storage.deleteFile.mockClear();
  const outcome=await processStorageDeletionQueue();
  expect(outcome).toEqual({scanned:5,kept:3,deleted:2,failed:0});
  expect(storage.deleteFile.mock.calls.map(([key])=>key).sort()).toEqual([removed,expired].sort());
  // Reopen a previously processed staging row after a late put, not a
  // processed explicit-retention row.
  await refreshStaffReservations(fixture,[{key:expired,reason:reasons[4]},{key:removed,reason:reasons[0]}]);
  const {rows}=await fixture.query('SELECT storage_key,deleted_at IS NULL AS pending FROM storage_deletion_queue ORDER BY storage_key');
  expect(rows).toEqual([{storage_key:removed,pending:false},{storage_key:expired,pending:true}]);
 }finally{await fixture.close();}
},20000);

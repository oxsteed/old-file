'use strict';

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/scopeModel', () => ({ resolveRestaurantAccess: jest.fn() }));
jest.mock('../services/permissionsService', () => ({ hasRestaurantPermission: jest.fn() }));
jest.mock('../services/restaurantLocationAccessService', () => ({ getLocationScope: jest.fn() }));
jest.mock('../services/businessAuditLog', () => ({ logBusinessAction: jest.fn(async () => true) }));
jest.mock('../utils/storage', () => ({
  uploadFile: jest.fn(), generateKey: jest.fn(), getSignedDownloadUrl: jest.fn(), getObjectStream: jest.fn(),
  deleteFile: jest.fn(), normalizeStorageKey: k => k, knownObjectKeyFromUrl: () => null,
}));
jest.mock('../services/storageCleanupService', () => ({ enqueueStorageDeletion: jest.fn() }));
// Explicit synthetic staged mode, never an env flag or live switch.
jest.mock('../security/staffDocumentUploadEncryption', () => ({ ...jest.requireActual('../security/staffDocumentUploadEncryption'),
  STAGE_STAFF_DOCUMENT_ENCRYPTION: true, READ_STAFF_DOCUMENT_ENCRYPTION: true }));
jest.mock('../utils/transaction', () => ({ withTransaction: jest.fn() }));

const { Readable } = require('node:stream');
const express = require('express');
const request = require('supertest');
const crypto = require('node:crypto');
const db = require('../db');
const scopes = require('../services/scopeModel');
const permissions = require('../services/permissionsService');
const locations = require('../services/restaurantLocationAccessService');
const storage = require('../utils/storage');
const { enqueueStorageDeletion } = require('../services/storageCleanupService');
const { withTransaction } = require('../utils/transaction');
const encryption = require('../security/staffDocumentUploadEncryption');
const controller = require('../controllers/restaurantStaffDocumentsController');

const owner = '00000000-0000-4000-8000-000000000111';
const staff = '00000000-0000-4000-8000-000000000222';
const other = '00000000-0000-4000-8000-000000000333';
const assignedManager = '00000000-0000-4000-8000-000000000444';
const restaurantId = 21;
const binary = Buffer.from('%PDF-synthetic-fixture');
const source = `restaurants/21/staff-documents/${staff}/${'a'.repeat(32)}.pdf`;
const shadow = 'private/encrypted-staff-documents/' + 'b'.repeat(64) + '.enc';
const row = { id: '5', restaurant_id: String(restaurantId), user_id: staff, storage_key: source,
  size_bytes: String(binary.length), content_type: 'application/pdf',
  encrypted_storage_key: shadow, encrypted_payload_format: encryption.FORMAT, encrypted_at: new Date(),
  original_filename: 'fixture.pdf', title: 'synthetic permit', doc_type: 'work_permit' };
let currentRow, failPut, ambiguousCommit, concurrentReplay, queued, locked, objects, committed, txClient, assignedAllowed, managerAllowed, failReserve, failLock, sopVersion, currentAck;

beforeEach(() => {
  jest.clearAllMocks();
  // Test-only synthetic key; no production configuration consulted.
  process.env.OXSTEED_KEK = '2'.repeat(64);
  process.env.OXSTEED_DEK_KEYRING = JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex: process.env.OXSTEED_KEK, version:'fixtureupload'}));
  currentRow = row; committed = null; concurrentReplay = false; failPut = false; ambiguousCommit = false;
  assignedAllowed = true; managerAllowed = true; failReserve=false;failLock=false;sopVersion=1;currentAck=null;queued = new Set();locked=new Set(); objects = new Map([[shadow, encryption.seal(binary, row, shadow)]]);
  scopes.resolveRestaurantAccess.mockImplementation(async (_actor, id) => ({ id, business_id: 91 }));
  permissions.hasRestaurantPermission.mockImplementation(async (_r, actor) => managerAllowed && (actor === owner || actor === assignedManager));
  locations.getLocationScope.mockImplementation(async (_r, actor) => ({ mode: actor === owner ? 'all' : 'assigned', location_ids: [13] }));
  enqueueStorageDeletion.mockImplementation(async k => { if(failReserve)return false;queued.add(k); return true; });
  storage.generateKey.mockReturnValue(source);
  storage.uploadFile.mockImplementation(async (key, bytes) => {
    expect(queued.has(key)).toBe(true);expect(locked.has(key)).toBe(true);
    if (failPut && key.startsWith('private/encrypted-')) throw new Error('synthetic second put failure');
    objects.set(key, bytes); return key;
  });
  storage.getObjectStream.mockImplementation(async key => objects.has(key) ? Readable.from([objects.get(key)]) : null);
  db.query.mockImplementation(async (sql, params) => {
    if (sql.includes('FROM restaurant_staff_documents d JOIN users u ON u.id=d.user_id WHERE')) {
      // Enforce exact lookup and location predicate; no broad list fallback.
      if (!currentRow || String(params[0]) !== currentRow.id || String(params[1]) !== currentRow.restaurant_id) return { rows: [] };
      if (sql.includes('d.user_id=$3') && params[2] !== currentRow.user_id) return { rows: [] };
      if (sql.includes('scope_lm')) {
        expect(params.at(-1)).toEqual([13]);
        if (!assignedAllowed) return { rows: [] };
      }
      return { rows: [currentRow] };
    }
    if (sql.includes('FROM business_members bm')) return { rows: params[1] === staff ? [{}] : [] };
    if (sql.includes('idempotency_key=$3')) return { rows: committed ? [committed] : [] };
    if(sql.includes('UPDATE storage_deletion_queue')){expect(sql).toContain('AND reason=$2');return {rows:[]};}
    throw new Error('Unexpected synthetic query');
  });
  txClient = { query: jest.fn(async (sql, params) => {
    if (sql.startsWith('SET LOCAL') || sql.includes('pg_advisory_xact_lock')) return {};
    if(sql.includes('SELECT id FROM storage_deletion_queue')){expect(sql).toContain('FOR UPDATE');if(failLock||!queued.has(params[0]))return {rows:[]};locked.add(params[0]);return {rows:[{id:1}]};}
    if (sql.includes('FROM business_members bm')) return { rows: [{}] };
    if (sql.includes('idempotency_key=$3')) return { rows: concurrentReplay ? [committed] : [] };
    if (sql.includes('INSERT INTO restaurant_staff_documents')) return { rows: [{ ...row, encrypted_storage_key: null,
      encrypted_payload_format: null, encrypted_at: null, request_hash: params[12] }] };
    if (sql.includes('SET encrypted_storage_key')) return { rows: [{ ...row, encrypted_storage_key: params[1],
      encrypted_payload_format: params[2] }] };
    if(sql.includes('FROM restaurant_sops WHERE'))return {rows:[{id:9,restaurant_id:21,version:sopVersion,title:'fixture SOP',body:'fixture instructions'}]};
    if(sql.includes('INSERT INTO restaurant_sop_versions'))return {rows:[]};
    if(sql.includes('SELECT * FROM restaurant_sop_acknowledgements'))return {rows:currentAck?[currentAck]:[]};
    if(sql.includes('INSERT INTO restaurant_sop_acknowledgements'))return {rows:[{id:'10',restaurant_id:21,sop_id:9,user_id:staff,sop_version:params[3],signature_storage_key:params[4]}]};
    if(sql.includes('UPDATE restaurant_sop_acknowledgements'))return {rows:[{...currentAck,signature_storage_key:params[0]}]};
    throw new Error('Unexpected synthetic tx query');
  }) };
  withTransaction.mockImplementation(async (_pool, action) => {
    const value = await action(txClient);
    committed = value;
    if (ambiguousCommit) throw new Error('synthetic lost commit response');
    return value;
  });
});

function app() {
  const app = express();
  // Synthetic identity only, no live credentials or sessions. Handlers are
  // the actual mounted controller exports. Route registration verified below.
  app.use((req, _res, next) => { req.user = { id: req.get('x-fixture-actor') || staff }; next(); });
  app.get('/restaurants/:restaurantId/staff-documents/:documentId/download', controller.downloadDocument);
  app.post('/restaurants/:restaurantId/staff-documents', (req, _res, next) => {
    req.body = { title: 'synthetic permit', docType: 'work_permit' };
    req.file = { buffer: binary, mimetype: 'application/pdf', originalname: 'fixture.pdf' };
    next();
  }, controller.uploadDocument);
  app.post('/restaurants/:restaurantId/sops/:sopId/acknowledge',(req,_res,next)=>{
    req.body={sopVersion:1};
    if(req.get('x-no-signature')!=='yes')req.file={buffer:Buffer.from([137,80,78,71,13,10,26,10]),mimetype:'image/png',originalname:'fixture.png'};
    next();
  },controller.acknowledgeSop);
  app.use((err, _req, res, _next) => res.status(err.statusCode || err.status || 500).json({ code: err.code || 'failed' }));
  return app;
}

test('actual download controller authorizes exact tenant, owner/staff, denies other before storage, authenticates and no-store', async () => {
  const target = '/restaurants/21/staff-documents/5/download';
  const a = app();
  const response = await request(a).get(target).set('x-fixture-actor', staff);
  expect(response.status).toBe(200);
  expect(response.body).toEqual(binary);
  expect(response.headers['cache-control']).toBe('private, no-store');
  expect(response.headers['content-disposition']).toMatch(/^attachment;/);
  expect(response.headers.etag).toBeUndefined();
  expect(storage.getObjectStream).toHaveBeenCalledWith(shadow);
  expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
  expect((await request(a).get(target).set('x-fixture-actor', owner)).status).toBe(200);
  // Same existing list-derived scope: all-store owner can view retained
  // rows of existing former staff, while assigned manager's active location
  // predicate controls access and is rechecked after decryption.
  expect((await request(a).get(target).set('x-fixture-actor', assignedManager)).status).toBe(200);
  assignedAllowed = false;
  storage.getObjectStream.mockClear();
  expect((await request(a).get(target).set('x-fixture-actor', assignedManager)).status).toBe(404);
  expect(storage.getObjectStream).not.toHaveBeenCalled();
  expect((await request(a).get(target).set('x-fixture-actor', owner)).status).toBe(200);
  assignedAllowed = true;
  storage.getObjectStream.mockImplementationOnce(async () => {
    assignedAllowed = false;
    return Readable.from([objects.get(shadow)]);
  });
  expect((await request(a).get(target).set('x-fixture-actor', assignedManager)).status).toBe(404);
  assignedAllowed = true;
  storage.getObjectStream.mockImplementationOnce(async () => {
    managerAllowed = false;
    return Readable.from([objects.get(shadow)]);
  });
  expect((await request(a).get(target).set('x-fixture-actor', owner)).status).toBe(404);
  managerAllowed = true;
  storage.getObjectStream.mockClear();
  expect((await request(a).get(target).set('x-fixture-actor', other)).status).toBe(404);
  expect((await request(a).get('/restaurants/22/staff-documents/5/download')).status).toBe(404);
  expect(storage.getObjectStream).not.toHaveBeenCalled();
  currentRow = { ...row, user_id: null };
  expect((await request(a).get(target).set('x-fixture-actor', owner)).status).toBe(404);
  expect(storage.getObjectStream).not.toHaveBeenCalled();
  currentRow = row;
  // Deletion or revocation while the decrypt read is in flight blocks output.
  storage.getObjectStream.mockImplementationOnce(async () => {
    currentRow = null;
    return Readable.from([objects.get(shadow)]);
  });
  const revoked = await request(a).get(target);
  expect(revoked.status).toBe(404);
  expect(revoked.body).not.toEqual(binary);
});

test('actual strict reader fails closed on missing metadata or tampered ciphertext, no legacy signing', async () => {
  const a = app(), target = '/restaurants/21/staff-documents/5/download';
  currentRow = { ...row, encrypted_storage_key: null };
  expect((await request(a).get(target)).status).toBe(503);
  expect(storage.getObjectStream).not.toHaveBeenCalled();
  currentRow = row;
  objects.set(shadow, Buffer.from('tampered'));
  expect((await request(a).get(target)).status).toBe(503);
  expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
});

test('actual staged writer retains both durable compensation keys after second put failure or ambiguous commit; no direct delete', async () => {
  const a = app(), target = '/restaurants/21/staff-documents';
  failPut = true;
  let outcome = await request(a).post(target).set('Idempotency-Key', 'fixture-one');
  expect(outcome.status).toBe(500);
  expect(queued.size).toBe(2);
  expect(queued.has(source)).toBe(true);
  expect(storage.deleteFile).not.toHaveBeenCalled();
  failPut = false; ambiguousCommit = true; queued.clear();
  outcome = await request(a).post(target).set('Idempotency-Key', 'fixture-two');
  expect(outcome.status).toBe(500);
  expect(queued.size).toBe(2);
  expect(queued.has(committed.encrypted_storage_key)).toBe(true);
  expect(objects.has(committed.encrypted_storage_key)).toBe(true);
  expect(storage.deleteFile).not.toHaveBeenCalled();
});

test('exact idempotent replay returns existing record without any new object or signed URL', async () => {
  const a = app(), target = '/restaurants/21/staff-documents';
  const hash = crypto.createHash('sha256').update(JSON.stringify([staff, 'work_permit', 'synthetic permit',
    { issuedOn: null, expiresOn: null }, 'application/pdf'])).update(binary).digest('hex');
  committed = { ...row, request_hash: hash };
  const response = await request(a).post(target).set('Idempotency-Key', 'fixture-replay');
  expect(response.status).toBe(200);
  expect(response.body.replayed).toBe(true);
  expect(response.body.document.download_authenticated).toBe(true);
  expect(response.body.document.encrypted_storage_key).toBeUndefined();
  expect(response.body.document.storage_key).toBeUndefined();
  expect(storage.uploadFile).not.toHaveBeenCalled();
  expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
});

test('hard-OFF reader returns 404 before querying storage or scope, legacy presentation keeps the old signed URL', async () => {
  const original = encryption.READ_STAFF_DOCUMENT_ENCRYPTION;
  encryption.READ_STAFF_DOCUMENT_ENCRYPTION = false;
  try {
    expect((await request(app()).get('/restaurants/21/staff-documents/5/download')).status).toBe(404);
    expect(storage.getObjectStream).not.toHaveBeenCalled();
    expect(scopes.resolveRestaurantAccess).not.toHaveBeenCalled();
    const hash = crypto.createHash('sha256').update(JSON.stringify([staff, 'work_permit', 'synthetic permit',
      { issuedOn: null, expiresOn: null }, 'application/pdf'])).update(binary).digest('hex');
    committed = { ...row, request_hash: hash };
    storage.getSignedDownloadUrl.mockResolvedValueOnce('/synthetic/legacy');
    const response = await request(app()).post('/restaurants/21/staff-documents').set('Idempotency-Key', 'fixture-legacy');
    expect(response.status).toBe(200);
    expect(response.body.document.download_url).toBe('/synthetic/legacy');
    expect(response.body.document.encrypted_storage_key).toBeUndefined();
    expect(storage.getSignedDownloadUrl).toHaveBeenCalledWith(source, 600);
  } finally { encryption.READ_STAFF_DOCUMENT_ENCRYPTION = original; }
});

test('concurrent idempotency winner is observed before putting a reserved losing source', async () => {
  const hash = crypto.createHash('sha256').update(JSON.stringify([staff, 'work_permit', 'synthetic permit',
    { issuedOn: null, expiresOn: null }, 'application/pdf'])).update(binary).digest('hex');
  const winner = { ...row, request_hash: hash };
  committed = winner; concurrentReplay = true;
  const loserSource = source.replace('a'.repeat(32), 'c'.repeat(32));
  storage.generateKey.mockReturnValue(loserSource);
  const baseQuery = db.query.getMockImplementation();
  db.query.mockImplementation(async (sql, params) => sql.includes('idempotency_key=$3') ? { rows: [] } : baseQuery(sql, params));
  const response = await request(app()).post('/restaurants/21/staff-documents').set('Idempotency-Key', 'fixture-race');
  expect(response.status).toBe(201);
  expect(response.body.document.id).toBe(winner.id);
  expect(storage.uploadFile).not.toHaveBeenCalled();
  expect(storage.generateKey).toHaveBeenCalledTimes(1);
  expect([...queued]).toEqual([loserSource]);
  expect(objects.has(loserSource)).toBe(false);
  expect(storage.deleteFile).not.toHaveBeenCalled();
  expect(objects.has(shadow)).toBe(true);
});

test('production route registration remains the authenticated restaurant-scoped controller path', () => {
  const routes = require('fs').readFileSync(require('path').join(__dirname, '../routes/restaurants.js'), 'utf8');
  expect(routes).toContain('router.use(authenticate);');
  expect(routes).toContain("router.get('/:restaurantId/staff-documents/:documentId/download', requireRestaurantAccess(), staffDocuments.downloadDocument);");
});

test('legacy source and encrypted stage fail before put on missing queue or lost reservation; uncertain legacy commit never deletes',async()=>{
 const previous=[encryption.STAGE_STAFF_DOCUMENT_ENCRYPTION,encryption.READ_STAFF_DOCUMENT_ENCRYPTION];
 try{
  encryption.STAGE_STAFF_DOCUMENT_ENCRYPTION=false;encryption.READ_STAFF_DOCUMENT_ENCRYPTION=false;
  const a=app(),target='/restaurants/21/staff-documents';
  failReserve=true;
  expect((await request(a).post(target).set('Idempotency-Key','reserve-fail')).status).toBe(503);
  expect(storage.uploadFile).not.toHaveBeenCalled();expect(storage.deleteFile).not.toHaveBeenCalled();
  failReserve=false;failLock=true;
  expect((await request(a).post(target).set('Idempotency-Key','lock-fail')).status).toBe(503);
  expect(storage.uploadFile).not.toHaveBeenCalled();
  expect(db.query.mock.calls.some(([sql])=>sql.includes('UPDATE storage_deletion_queue')&&sql.includes('AND reason=$2'))).toBe(true);
  failLock=false;ambiguousCommit=true;
  expect((await request(a).post(target).set('Idempotency-Key','uncertain-legacy')).status).toBe(500);
  expect(storage.uploadFile).toHaveBeenCalledWith(source,binary,'application/pdf',{originalName:'fixture.pdf'});
  expect(objects.has(source)).toBe(true);expect(committed.storage_key).toBe(source);
  expect(storage.deleteFile).not.toHaveBeenCalled();
 }finally{[encryption.STAGE_STAFF_DOCUMENT_ENCRYPTION,encryption.READ_STAFF_DOCUMENT_ENCRYPTION]=previous;}
});

test('SOP signed/unsigned and upgrade preserve versions/replay; uncertainty refreshes only staged reason, no delete',async()=>{
 const target='/restaurants/21/sops/9/acknowledge',a=app();
 const key=`restaurants/21/sop-signatures/${staff}/${'c'.repeat(32)}.png`;
 storage.generateKey.mockReturnValue(key);
 sopVersion=2;
 expect((await request(a).post(target)).status).toBe(409);
 expect(storage.uploadFile).not.toHaveBeenCalled();expect(queued.size).toBe(1);expect(objects.has(key)).toBe(false);
 sopVersion=1;queued.clear();
 let result=await request(a).post(target).set('x-no-signature','yes');
 expect(result.status).toBe(201);expect(result.body.acknowledgement.signature_storage_key).toBeNull();
 expect(storage.uploadFile).not.toHaveBeenCalled();
 currentAck=committed;
 failReserve=true;result=await request(a).post(target);expect(result.status).toBe(503);
 expect(storage.uploadFile).not.toHaveBeenCalled();
 failReserve=false;failLock=true;result=await request(a).post(target);expect(result.status).toBe(503);
 expect(storage.uploadFile).not.toHaveBeenCalled();
 failLock=false;ambiguousCommit=true;
 result=await request(a).post(target);expect(result.status).toBe(500);
 expect(committed.signature_storage_key).toBe(key);
 expect(storage.uploadFile).toHaveBeenCalledWith(key,expect.any(Buffer),'image/png',{originalName:'signature-sop9-v1.png'});
 expect(storage.deleteFile).not.toHaveBeenCalled();
 expect(db.query.mock.calls.some(([sql,p])=>sql.includes('UPDATE storage_deletion_queue')&&p[0]===key&&p[1]==='restaurant-sop-signature-staged')).toBe(true);
 currentAck=committed;ambiguousCommit=false;storage.uploadFile.mockClear();queued.clear();
 const replayKey=key.replace('c'.repeat(32),'d'.repeat(32));storage.generateKey.mockReturnValue(replayKey);
 result=await request(a).post(target);expect(result.status).toBe(200);expect(result.body.acknowledgement.signature_storage_key).toBe(key);
 expect(storage.uploadFile).not.toHaveBeenCalled();expect([...queued]).toEqual([replayKey]);expect(objects.has(replayKey)).toBe(false);
});

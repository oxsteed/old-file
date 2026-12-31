'use strict';

const {
  normalizeStorageContentType,
  normalizeStorageKey,
  verifyLocalDownloadSignature,
} = require('../utils/storage');

test('downgrades active browser content to a non-executable download type', () => {
  expect(normalizeStorageContentType('text/html; charset=utf-8')).toBe('application/octet-stream');
  expect(normalizeStorageContentType('application/javascript')).toBe('application/octet-stream');
  expect(normalizeStorageContentType('image/svg+xml')).toBe('application/octet-stream');
});

test('preserves safe attachment content types', () => {
  expect(normalizeStorageContentType('image/png')).toBe('image/png');
  expect(normalizeStorageContentType('application/pdf')).toBe('application/pdf');
  expect(normalizeStorageContentType('text/plain; charset=utf-8')).toBe('text/plain');
  expect(normalizeStorageContentType()).toBe('application/octet-stream');
});

test('keeps storage key normalization and signed-link validation intact', () => {
  expect(normalizeStorageKey('support-conversations/file.png')).toBe('support-conversations/file.png');
  expect(normalizeStorageKey('../private/file.png')).toBeNull();
  expect(verifyLocalDownloadSignature('support-conversations/file.png', 'not-a-number', 'bad')).toBe(false);
});

test('getObjectStream reads local objects as a stream', async () => {
  const fs = require('fs');
  const path = require('path');
  const storage = require('../utils/storage');
  // Invalid keys never open a stream, on either backend.
  expect(await storage.getObjectStream('../evil.txt')).toBeNull();
  expect(await storage.getObjectStream('')).toBeNull();
  // Local backend round-trip through the real storage root.
  const key = 'test-stream/hello.txt';
  const filePath = storage.resolveLocalStoragePath(key);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, 'hello-r2');
  const stream = await storage.getObjectStream(key);
  expect(stream).toBeTruthy();
  const chunks = [];
  await new Promise((resolve, reject) => {
    stream.on('data', (c) => chunks.push(c));
    stream.on('end', resolve);
    stream.on('error', reject);
  });
  expect(Buffer.concat(chunks).toString('utf8')).toBe('hello-r2');
  fs.unlinkSync(filePath);
});

test('downloadObjectToFile rejects invalid keys', async () => {
  const storage = require('../utils/storage');
  await expect(storage.downloadObjectToFile('../evil.txt', '/tmp/oxsteed-evil-dest'))
    .rejects.toThrow('Invalid storage key');
});

test('downloadObjectToFile copies local objects to the destination', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  // Local backend is active when no S3 credentials are set (test env).
  const storage = require('../utils/storage');
  const srcKey = 'restaurant-media/test-source.mp4';
  const localPath = storage.resolveLocalStoragePath(srcKey);
  expect(localPath).toBeTruthy();
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  fs.writeFileSync(localPath, 'fake-video-bytes');
  const dest = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'oxsteed-dl-')), 'copy.mp4');
  const result = await storage.downloadObjectToFile(srcKey, dest);
  expect(result).toBe(dest);
  expect(fs.readFileSync(dest, 'utf8')).toBe('fake-video-bytes');
  fs.unlinkSync(localPath);
  fs.unlinkSync(dest);
});

test('uploadFile returns null instead of throwing for an invalid key (P3-6-F17)', async () => {
  const storage = require('../utils/storage');
  // String-key form with a key that normalizes to null: null, not a throw,
  // so callers' `if (!key)` fallbacks are live.
  await expect(storage.uploadFile('', Buffer.from('x'), 'text/plain')).resolves.toBeNull();
  await expect(storage.uploadFile('..', Buffer.from('x'), 'text/plain')).resolves.toBeNull();
  await expect(storage.uploadFile('../evil.txt', Buffer.from('x'), 'text/plain')).resolves.toBeNull();
});

test('listObjectsByPrefix reports keys with last-modified times (P3-6-F19)', async () => {
  const fs = require('fs');
  const path = require('path');
  const storage = require('../utils/storage');
  const key = await storage.uploadFile(Buffer.from('sweeper-bytes'), 'test-sweeper', 'a.txt', 'text/plain');
  expect(key).toBeTruthy();
  const objects = await storage.listObjectsByPrefix('test-sweeper');
  const found = objects.find((o) => o.key === key);
  expect(found).toBeTruthy();
  expect(found.lastModified instanceof Date).toBe(true);
  expect(storage.isPublicKeyAllowed('beauty-intakes/x.jpg')).toBe(false);
  expect(storage.isPublicKeyAllowed('maintenance-requests/x.jpg')).toBe(false);
  expect(storage.isPublicKeyAllowed('creative-intakes/x.jpg')).toBe(false);
  expect(storage.isPublicKeyAllowed('trades-diagnostics/x.jpg')).toBe(false);
  expect(storage.isPublicKeyAllowed('jobs/x.jpg')).toBe(true);
  expect(storage.isPublicKeyAllowed('partner-products/x.png')).toBe(true);
  await storage.deleteFile(key);
});

test('copyObject duplicates a local object under a new key (P3-6-F10)', async () => {
  const fs = require('fs');
  const storage = require('../utils/storage');
  const srcKey = await storage.uploadFile(Buffer.from('publish-me'), 'test-copy', 'src.txt', 'text/plain');
  const destKey = `jobs/test-job-${Date.now()}/src.txt`;
  const copied = await storage.copyObject(srcKey, destKey);
  expect(copied).toBe(destKey);
  const destPath = storage.resolveLocalStoragePath(destKey);
  expect(fs.readFileSync(destPath, 'utf8')).toBe('publish-me');
  // The source is untouched: publishing copies, it never moves.
  expect(fs.readFileSync(storage.resolveLocalStoragePath(srcKey), 'utf8')).toBe('publish-me');
  await expect(storage.copyObject('../evil.txt', destKey)).rejects.toThrow('Invalid storage key');
  await storage.deleteFile(srcKey);
  await storage.deleteFile(destKey);
});

test('encrypted staff object prefix cannot mint or validate a bearer download; legacy remains unchanged', async () => {
  const crypto = require('node:crypto');
  const storage = require('../utils/storage');
  const secret = process.env.SIGNED_URL_SECRET; // isolated Jest fixture key
  const exp = Math.floor(Date.now() / 1000) + 600;
  const shadow = 'private/encrypted-staff-documents/' + 'a'.repeat(64) + '.enc';
  const legacy = 'restaurants/21/staff-documents/fixture/old.pdf';
  const sign = k => crypto.createHmac('sha256', secret).update(k + ':' + exp).digest('hex');
  await expect(storage.getSignedDownloadUrl(shadow, 600)).rejects.toThrow('authenticated download');
  expect(storage.verifyLocalDownloadSignature(shadow, exp, sign(shadow))).toBe(false);
  expect(storage.isPublicKeyAllowed(shadow)).toBe(false);
  expect(storage.verifyLocalDownloadSignature(legacy, exp, sign(legacy))).toBe(true);
  expect(await storage.getSignedDownloadUrl(legacy, 600)).toContain('/api/storage/files/');
});

test('dedicated local encrypted shadow inventory advances across flat exact keys without generic namespace expansion', async () => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const storage = require('../utils/storage');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'staff-shadow-page-fixture-'));
  const previous = process.env.LOCAL_UPLOAD_DIR;
  process.env.LOCAL_UPLOAD_DIR = root;
  try {
    const prefix = 'private/encrypted-staff-documents/';
    const names = ['a','b','c','d','e'].map(x => x.repeat(64) + '.enc');
    await fs.mkdir(path.join(root, prefix), { recursive: true });
    for (const name of names) await fs.writeFile(path.join(root, prefix, name), 'synthetic ciphertext');
    await fs.writeFile(path.join(root, prefix, 'unrelated.pdf'), 'synthetic skip');
    await fs.symlink(path.join(root, prefix, names[0]), path.join(root, prefix, 'f'.repeat(64) + '.enc'));
    const found = [];
    let cursor = null;
    for (let i = 0; i < 3; i++) {
      const page = await storage.listEncryptedStaffShadowPage({ limit: 2, cursor });
      found.push(...page.objects.map(o => o.key));
      cursor = page.nextCursor;
    }
    expect(found).toEqual(names.map(n => prefix + n));
    expect(cursor).toBeNull();
    await expect(storage.listEncryptedStaffShadowPage({ cursor: 'local:../outside', limit: 2 })).rejects.toThrow();
    await expect(storage.listEncryptedStaffShadowPage({ cursor: 's3:opaque', limit: 2 })).rejects.toThrow();
    await fs.rename(path.join(root, 'private'), path.join(root, 'fixture-other-directory'));
    await fs.symlink(path.join(root, 'fixture-other-directory'), path.join(root, 'private'));
    await expect(storage.listEncryptedStaffShadowPage({ limit: 2 })).rejects.toThrow('invalid staff shadow directory');

  } finally {
    if (previous === undefined) delete process.env.LOCAL_UPLOAD_DIR; else process.env.LOCAL_UPLOAD_DIR = previous;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('credit evidence shadows cannot mint or validate bearer links; exact local prefix pages are bounded',async()=>{
  const crypto=require('node:crypto');
  const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
  const storage=require('../utils/storage');
  const prefix='private/encrypted-credit-dispute-evidence/';
  const a=prefix+'a'.repeat(64)+'.enc',b=prefix+'b'.repeat(64)+'.enc';
  const exp=Math.floor(Date.now()/1000)+600;
  const sig=crypto.createHmac('sha256',process.env.SIGNED_URL_SECRET).update(a+':'+exp).digest('hex');
  await expect(storage.getSignedDownloadUrl(a)).rejects.toThrow('authenticated download');
  expect(storage.verifyLocalDownloadSignature(a,exp,sig)).toBe(false);
  expect(storage.isPublicKeyAllowed(a)).toBe(false);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'credit-evidence-shadow-page-'));
  const previous=process.env.LOCAL_UPLOAD_DIR;process.env.LOCAL_UPLOAD_DIR=root;
  try {
    await fs.mkdir(path.join(root,prefix),{recursive:true});
    for(const k of [a,b])await fs.writeFile(path.join(root,k),'synthetic ciphertext');
    await fs.writeFile(path.join(root,prefix,'invalid'),'synthetic unrelated');
    await fs.symlink(path.join(root,a),path.join(root,prefix+'c'.repeat(64)+'.enc'));
    const first=await storage.listEncryptedCreditEvidenceShadowPage({limit:1});
    expect(first.objects.map(o=>o.key)).toEqual([a]);
    const second=await storage.listEncryptedCreditEvidenceShadowPage({limit:1,cursor:first.nextCursor});
    expect(second.objects.map(o=>o.key)).toEqual([b]);
    expect(second.nextCursor).toBeNull();
    await expect(storage.listEncryptedCreditEvidenceShadowPage({cursor:'local:../escape'})).rejects.toThrow();
    const sourcePrefix='credit-dispute-evidence/';
    const firstSource=sourcePrefix+'a'.repeat(32)+'.jpg',secondSource=sourcePrefix+'b'.repeat(32);
    await fs.mkdir(path.join(root,sourcePrefix),{recursive:true});
    for(const k of [firstSource,secondSource])await fs.writeFile(path.join(root,k),'synthetic original');
    await fs.writeFile(path.join(root,sourcePrefix,'not-a-generated-file'),'synthetic skip');
    const original1=await storage.listCreditEvidenceSourcePage({limit:1});
    expect(original1.objects.map(o=>o.key)).toEqual([firstSource]);
    const original2=await storage.listCreditEvidenceSourcePage({limit:1,cursor:original1.nextCursor});
    expect(original2.objects.map(o=>o.key)).toEqual([secondSource]);
    expect(original2.nextCursor).toBeNull();
    await expect(storage.listCreditEvidenceSourcePage({cursor:'local:../escape'})).rejects.toThrow();
  }finally{
    if(previous===undefined)delete process.env.LOCAL_UPLOAD_DIR;else process.env.LOCAL_UPLOAD_DIR=previous;
    await fs.rm(root,{recursive:true,force:true});
  }
});

test('encrypted Mail scans cannot mint public or bearer downloads even with a valid signature',async()=>{
 const storage=require('../utils/storage'),crypto=require('crypto');
 const key='private/encrypted-mail-scans/'+'a'.repeat(64)+'.enc';
 const exp=Math.floor(Date.now()/1000)+60;
 const sig=crypto.createHmac('sha256',process.env.STORAGE_SIGNING_SECRET||process.env.JWT_SECRET).update(key+':'+exp).digest('hex');
 await expect(storage.getSignedDownloadUrl(key,60)).rejects.toThrow('authenticated download');
 expect(storage.isPublicKeyAllowed(key)).toBe(false);
 expect(storage.verifyLocalDownloadSignature(key,exp,sig)).toBe(false);
});

// Phase 2 - File storage utility (S3-compatible)
// OxSteed v2
const fs = require('fs/promises');
const fsCallback = require('fs');
const path = require('path');
const crypto = require('crypto');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const logger = require('./logger');
const { safeKeyExtension } = require('./storageContentSafety');
const { isPracticeMode, isDedicatedPracticeBucket } = require('../practice/runtime');
const { scopeNormalizedKey, logicalNormalizedKey } = require('../practice/storageBoundary');

const BUCKET = process.env.AWS_S3_BUCKET || process.env.S3_BUCKET || 'oxsteed-uploads';
const REGION = process.env.AWS_REGION || 'us-east-1';
const ENDPOINT = process.env.AWS_S3_ENDPOINT || process.env.S3_ENDPOINT || undefined;
const PUBLIC_BASE_URL = String(process.env.S3_PUBLIC_BASE_URL || '').replace(/\/$/, '');
const LOCAL_PUBLIC_BASE_URL = String(process.env.APP_URL || process.env.CLIENT_URL || '').replace(/\/$/, '');
function getLocalStorageRoot() {
  // Read dynamically so tests can set LOCAL_UPLOAD_DIR before use.
  return path.resolve(process.env.LOCAL_UPLOAD_DIR || path.join(process.cwd(), 'runtime', 'uploads'));
}
const LOCAL_STORAGE_ROOT = path.resolve(process.env.LOCAL_UPLOAD_DIR || path.join(process.cwd(), 'runtime', 'uploads'));
// Signed-download HMAC key. Dedicated secret only: no fallback to the JWT
// or encryption secrets (key separation) and no hardcoded default. The
// deployment must set SIGNED_URL_SECRET; validateEnv enforces it at boot,
// and signing fails closed when it is absent (previously any deployment
// without the vars minted forgeable URLs under a public constant, and
// otherwise silently signed downloads with the JWT secret itself).
function signingSecret() {
  return String(process.env.SIGNED_URL_SECRET || '').trim();
}
const FORCE_PATH_STYLE = /^(1|true|yes)$/i.test(String(process.env.S3_FORCE_PATH_STYLE || ''));
const ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID;
const SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY || process.env.S3_SECRET_ACCESS_KEY;
const ACTIVE_CONTENT_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'text/javascript',
  'application/javascript',
  'application/x-javascript',
  'image/svg+xml',
]);

function normalizeContentType(contentType) {
  const normalized = String(contentType || '').split(';', 1)[0].trim().toLowerCase();
  if (!normalized || ACTIVE_CONTENT_TYPES.has(normalized)) return 'application/octet-stream';
  return normalized;
}

function assertPracticeStorageConfiguration() {
  if (!isPracticeMode()) return;
  // Never initialize/fall back to a general bucket or a local production
  // directory in practice. Use only the explicitly dedicated bucket and
  // its canonical credentials, even if environment values are injected
  // after startup. IAM isolation still needs owner evidence at deployment.
  if (!isDedicatedPracticeBucket(process.env.AWS_S3_BUCKET) || BUCKET !== process.env.AWS_S3_BUCKET
    || !process.env.AWS_ACCESS_KEY_ID || ACCESS_KEY_ID !== process.env.AWS_ACCESS_KEY_ID
    || !process.env.AWS_SECRET_ACCESS_KEY || SECRET_ACCESS_KEY !== process.env.AWS_SECRET_ACCESS_KEY
    || process.env.S3_ACCESS_KEY_ID || process.env.S3_SECRET_ACCESS_KEY) {
    throw new Error('Practice storage requires the dedicated practice bucket and credentials');
  }
}
assertPracticeStorageConfiguration();

let s3 = null;
if (ACCESS_KEY_ID && SECRET_ACCESS_KEY) {
  s3 = new S3Client({
    region: REGION,
    ...(ENDPOINT ? { endpoint: ENDPOINT } : {}),
    forcePathStyle: FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: ACCESS_KEY_ID,
      secretAccessKey: SECRET_ACCESS_KEY,
    },
  });
} else {
  logger.warn('AWS credentials not set - using local filesystem upload storage', {
    localStorageRoot: LOCAL_STORAGE_ROOT,
  });
}

function generateKey(folder, originalName, buffer = null) {
  // Audit L11: normalize the folder so a caller-supplied path segment
  // (e.g. draftId) cannot smuggle ".." into the stored key. normalizeKey
  // rejects escapes; containment under the storage root is enforced by
  // localFilePath on the local backend.
  const safeFolder = normalizeKey(folder);
  if (!safeFolder) throw new Error('Invalid storage folder');
  // Security review F-03: the extension comes from the detected type (or a
  // benign document allow-list), never straight from the uploader's name,
  // so a key can never end in .html/.js/.svg.
  const ext = safeKeyExtension(originalName, buffer);
  const hash = crypto.randomBytes(16).toString('hex');
  return `${safeFolder}/${hash}${ext}`;
}

function normalizeKey(key) {
  const raw = String(key || '').replace(/\\/g, '/').trim();
  if (!raw) return null;
  const normalized = path.posix.normalize(raw).replace(/^\/+/, '');
  if (!normalized || normalized === '.' || normalized.startsWith('..')) return null;
  return normalized;
}

function scopePracticeObjectKey(value, options) {
  return scopeNormalizedKey(normalizeKey(value), options);
}
function logicalPracticeObjectKey(value) {
  return logicalNormalizedKey(normalizeKey(value));
}

// Default-deny public surface (audit P1). Only these key prefixes may ever be
// served through /api/storage/public or minted a public URL. Every other key
// is private and must be fetched through a signed download URL. This is an
// allowlist on purpose: a newly added upload folder stays private until it is
// explicitly listed here.
//
// Review P3-6-F10: customer intake photos (beauty, creative, maintenance,
// trades) are deliberately NOT listed. They are private by default and served
// through signed download URLs minted at read time (see utils/intakeMedia.js);
// the old allowlist entries were world-readable by design.
const PUBLIC_KEY_PREFIXES = [
  'avatars/',
  'business-covers/',
  'business-logos/',
  'helper-covers/',
  'helper-gallery/',
  'jobs/',
  'public-uploads/',
  'partner-products/',
  'tool-rentals/',
];

// D-1303 (26): the Learn practice-submission storage target. Deliberately
// NOT in PUBLIC_KEY_PREFIXES: a learner's practice file is private and
// served only through signed download URLs minted at read time, after
// the owner / mentor-consent / admin checks in the Learn controllers.
// Moderation runs through the existing Learn submissions admin queue.
const LEARN_SUBMISSION_FOLDER = 'learn-submissions';

function isPublicKeyAllowed(key) {
  let normalized;
  try { normalized = logicalPracticeObjectKey(key); } catch { return false; }
  if (!normalized) return false;
  return PUBLIC_KEY_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

function localFilePath(key) {
  const normalized = normalizeKey(key);
  if (!normalized) return null;
  return path.join(getLocalStorageRoot(), ...normalized.split('/'));
}

function localMetaPath(key) {
  const filePath = localFilePath(key);
  if (!filePath) return null;
  return `${filePath}.meta.json`;
}

function encodeKeyForUrl(key) {
  return String(key).split('/').map(encodeURIComponent).join('/');
}

function localRouteBase() {
  return LOCAL_PUBLIC_BASE_URL || '';
}

function localPublicUrl(key) {
  const normalized = normalizeKey(key);
  if (!normalized) return null;
  const route = `/api/storage/public/${encodeKeyForUrl(normalized)}`;
  return localRouteBase() ? `${localRouteBase()}${route}` : route;
}

function localSignedUrl(key, expiresIn = 900) {
  const normalized = normalizeKey(key);
  if (!normalized) return null;
  const secret = signingSecret();
  if (!secret) throw new Error('SIGNED_URL_SECRET is not configured');
  const exp = Math.floor(Date.now() / 1000) + Math.max(1, Math.min(Number(expiresIn) || 900, 900));
  const sig = crypto.createHmac('sha256', secret).update(`${normalized}:${exp}`).digest('hex');
  const route = `/api/storage/files/${encodeKeyForUrl(normalized)}?exp=${exp}&sig=${sig}`;
  return localRouteBase() ? `${localRouteBase()}${route}` : route;
}

async function writeLocalObject(key, buffer, { contentType, originalName }) {
  const normalized = normalizeKey(key);
  if (!normalized) throw new Error('Invalid storage key');

  const filePath = localFilePath(normalized);
  const metaPath = localMetaPath(normalized);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, buffer);
  await fs.writeFile(metaPath, JSON.stringify({
    contentType: normalizeContentType(contentType),
    originalName: originalName || path.basename(normalized),
    size: Number(buffer?.length || 0),
    storedAt: new Date().toISOString(),
  }));
  return normalized;
}

async function readLocalObjectMeta(key) {
  const metaPath = localMetaPath(scopePracticeObjectKey(key));
  if (!metaPath) return null;
  try {
    const raw = await fs.readFile(metaPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function uploadFile(arg1, arg2, arg3, arg4) {
  let buffer;
  let key;
  let contentType;
  let originalName;
  let abortSignal;

  if (Buffer.isBuffer(arg1)) {
    const folder = String(arg2 || 'uploads');
    originalName = String(arg3 || 'file');
    contentType = arg4;
    buffer = arg1;
    key = generateKey(folder, originalName, buffer);
  } else if (typeof arg1 === 'string' && Buffer.isBuffer(arg2)) {
    key = normalizeKey(arg1);
    buffer = arg2;
    contentType = arg3;
    // Explicit-key uploads may retain the same display filename as the
    // generated-key form. Serving still uses safeDownloadName.
    originalName = typeof arg4?.originalName === 'string' && arg4.originalName
      ? arg4.originalName.slice(0, 255) : path.basename(key || 'file');
    abortSignal = arg4?.abortSignal;
  } else {
    throw new Error('Invalid uploadFile arguments');
  }

  // Review P3-6-F17: return null (not throw) for an invalid key so callers'
  // `if (!key)` fallbacks are live. The buffer form still throws for an
  // invalid folder via generateKey; only the caller-supplied string key can
  // reach this as null.
  if (!key) return null;
  key = scopePracticeObjectKey(key);

  assertPracticeStorageConfiguration();
  abortSignal?.throwIfAborted();
  if (s3) {
    const command=new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: buffer,
      ContentType: normalizeContentType(contentType),
    });
    if(abortSignal)await s3.send(command,{abortSignal});else await s3.send(command);
    return key;
  }

  await writeLocalObject(key, buffer, { contentType, originalName });
  abortSignal?.throwIfAborted();
  return key;
}

// Spec section 12 (D-2510): signed URLs are short-lived bearer
// credentials; 15 minutes is the ceiling for every caller, enforced in
// this single home so no call site can mint a longer-lived link.
const MAX_SIGNED_URL_SECONDS = 900;
async function getSignedDownloadUrl(key, expiresIn = MAX_SIGNED_URL_SECONDS) {
  key = scopePracticeObjectKey(key);
  const logicalKey = logicalPracticeObjectKey(key);
  // Ciphertext shadows are never bearer-download objects.
  if(logicalKey?.startsWith('private/encrypted-mail-scans/'))throw Error('Encrypted mail scan requires authenticated download');
  if(logicalKey?.startsWith('private/encrypted-work-agreement-documents/'))throw Error('Encrypted work agreement document requires authenticated download');
  if(logicalKey?.startsWith('private/encrypted-lender-proofs/'))throw Error('Encrypted proof requires authenticated download');
  if(logicalKey?.startsWith('private/encrypted-franchise-standard-signatures/'))throw Error('Encrypted signature has no bearer download');
  if(logicalKey?.startsWith('private/encrypted-restaurant-sop-signatures/'))throw Error('Encrypted signature requires authenticated download');
  if (logicalKey?.startsWith('private/encrypted-staff-documents/'))
    throw new Error('Encrypted staff document requires authenticated download');
  if (logicalKey?.startsWith('private/encrypted-credit-dispute-evidence/'))
    throw new Error('Encrypted credit evidence requires authenticated download');
  if (logicalKey?.startsWith('private/encrypted-restaurant-support-attachments/'))
    throw new Error('Encrypted support attachment requires authenticated download');
  if (logicalKey?.startsWith('private/encrypted-career-resumes/'))
    throw new Error('Encrypted résumé requires authenticated download');
  if (logicalKey?.startsWith('private/encrypted-access-request-attachments/'))
    throw new Error('Encrypted access attachment requires authenticated download');
  if (logicalKey?.startsWith('private/encrypted-food-wallet-load-proofs/'))throw new Error('Encrypted receipt requires authenticated download');
  if(logicalKey?.startsWith('private/encrypted-franchise-application-documents/'))throw Error('Encrypted document requires authenticated download');
  assertPracticeStorageConfiguration();
  const bounded = Math.max(1, Math.min(Number(expiresIn) || MAX_SIGNED_URL_SECONDS, MAX_SIGNED_URL_SECONDS));
  // Practice signed URLs always return to our world-authenticated proxy,
  // even for S3/R2. A bearer S3 URL would bypass world authorization.
  if (isPracticeMode()) return localSignedUrl(key, bounded);
  if (s3) {
    const command = new GetObjectCommand({ Bucket: BUCKET, Key: key });
    return getSignedUrl(s3, command, { expiresIn: bounded });
  }
  return localSignedUrl(key, bounded);
}

async function deleteFile(key) {
  key = scopePracticeObjectKey(key);
  assertPracticeStorageConfiguration();
  if (s3) {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
    return;
  }

  const filePath = localFilePath(key);
  const metaPath = localMetaPath(key);
  if (!filePath) return;
  await fs.rm(filePath, { force: true });
  await fs.rm(metaPath, { force: true });
}

// List stored objects under a prefix (for orphan sweepers). Returns
// [{ key, lastModified }] where lastModified is a Date or null when the
// backend does not report one. Never throws on a missing prefix; S3 callers
// get paginated listing, local callers get a bounded directory walk. Sidecar
// .meta.json files are excluded.
async function listObjectsByPrefix(prefix, { limit = 1000 } = {}) {
  const normalized = scopePracticeObjectKey(String(prefix || '').replace(/\/+$/, ''), { allowWorldRoot: true });
  if (!normalized) return [];
  assertPracticeStorageConfiguration();
  const bounded = Math.max(1, Math.min(Number(limit) || 1000, 5000));
  const objects = [];
  if (s3) {
    let token;
    do {
      const out = await s3.send(new ListObjectsV2Command({
        Bucket: BUCKET,
        Prefix: `${normalized}/`,
        ContinuationToken: token,
        MaxKeys: Math.min(1000, bounded - objects.length),
      }));
      for (const obj of out.Contents || []) {
        if (obj.Key && !obj.Key.endsWith('.meta.json')) {
          objects.push({
            key: obj.Key,
            lastModified: obj.LastModified ? new Date(obj.LastModified) : null,
          });
        }
        if (objects.length >= bounded) break;
      }
      token = out.IsTruncated ? out.NextContinuationToken : undefined;
    } while (token && objects.length < bounded);
    return objects;
  }
  const root = getLocalStorageRoot();
  const stack = [path.join(root, ...normalized.split('/'))];
  while (stack.length && objects.length < bounded) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && !entry.name.endsWith('.meta.json')) {
        const key = path.relative(root, full).split(path.sep).join('/');
        let lastModified = null;
        const meta = await readLocalObjectMeta(key);
        if (meta?.storedAt) {
          const parsed = new Date(meta.storedAt);
          if (!Number.isNaN(parsed.getTime())) lastModified = parsed;
        }
        if (!lastModified) {
          try {
            lastModified = (await fs.stat(full)).mtime;
          } catch {
            lastModified = null;
          }
        }
        objects.push({ key, lastModified });
        if (objects.length >= bounded) break;
      }
    }
  }
  return objects;
}

// Dedicated continuation-paged namespace inventory. Never accepts an
// arbitrary prefix; existing generic list behavior is unchanged.
async function listLenderProofShadowPage(options={}){
 return listReservedObjectPage('private/encrypted-lender-proofs/','lender proof shadow',/^[a-f0-9]{64}\.enc$/,options);
}
async function listFranchiseStandardSignatureShadowPage(options={}){
 return listReservedObjectPage('private/encrypted-franchise-standard-signatures/','franchise standard signature shadow',/^[a-f0-9]{64}\.enc$/,options);
}
async function listSopSignatureShadowPage(options={}){
 return listReservedObjectPage('private/encrypted-restaurant-sop-signatures/','SOP signature shadow',/^[a-f0-9]{64}\.enc$/,options);
}
async function listEncryptedStaffShadowPage(options = {}) {
  return listReservedObjectPage('private/encrypted-staff-documents/', 'staff shadow', /^[a-f0-9]{64}\.enc$/, options);
}
async function listAccessAttachmentShadowPage(options = {}) {
  return listReservedObjectPage('private/encrypted-access-request-attachments/', 'access attachment shadow', /^[a-f0-9]{64}\.enc$/, options);
}
async function listFoodWalletProofShadowPage(options={}) {
  return listReservedObjectPage('private/encrypted-food-wallet-load-proofs/','food wallet proof shadow',/^[a-f0-9]{64}\.enc$/,options);
}
async function listFranchiseDocumentShadowPage(options={}){
  return listReservedObjectPage('private/encrypted-franchise-application-documents/','franchise document shadow',/^[a-f0-9]{64}\.enc$/,options);
}
async function listEncryptedCreditEvidenceShadowPage(options = {}) {
  return listReservedObjectPage('private/encrypted-credit-dispute-evidence/', 'credit evidence shadow', /^[a-f0-9]{64}\.enc$/, options);
}
async function listEncryptedSupportAttachmentShadowPage(options = {}) {
  return listReservedObjectPage('private/encrypted-restaurant-support-attachments/', 'support attachment shadow', /^[a-f0-9]{64}\.enc$/, options);
}
async function listEncryptedCareerResumeShadowPage(options = {}) {
  return listReservedObjectPage('private/encrypted-career-resumes/', 'career resume shadow', /^[a-f0-9]{64}\.enc$/, options);
}
// Dedicated original evidence scan is owner-only in the lifecycle helper.
async function listCreditEvidenceSourcePage(options = {}) {
  return listReservedObjectPage('credit-dispute-evidence/', 'credit evidence source', /^[a-f0-9]{32}(\.[a-z0-9]{1,8})?$/, options);
}
// Internal only: callers cannot nominate arbitrary object namespaces.
async function listReservedObjectPage(prefix, label, pattern, { cursor = null, limit = 10 } = {}) {
  // These are owner-only migration/inventory jobs, never a practice-world
  // API. Do not allow a newer unscoped encryption sweeper into the sandbox.
  if (isPracticeMode()) throw new Error('Reserved storage inventory is disabled in practice mode');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10) throw new Error(`invalid ${label} page limit`);
  if (s3) {
    if (cursor !== null && (typeof cursor !== 'string' || !cursor.startsWith('s3:') || cursor.length < 4 || cursor.length > 4099))
      throw new Error(`invalid ${label} page cursor`);
    const out = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix,
      ContinuationToken: cursor === null ? undefined : cursor.slice(3), MaxKeys: limit }));
    const contents = out.Contents || [];
    if (!Array.isArray(contents) || contents.length > limit ||
        contents.some(obj => typeof obj.Key !== 'string' || !obj.Key.startsWith(prefix)))
      throw new Error(`invalid ${label} page response`);
    const token = out.NextContinuationToken;
    if (out.IsTruncated && (typeof token !== 'string' || !token || token.length > 4096 || 's3:' + token === cursor))
      throw new Error(`invalid ${label} page continuation`);
    return { objects: contents.map(obj => ({ key: obj.Key, lastModified: obj.LastModified ? new Date(obj.LastModified) : null })),
      nextCursor: out.IsTruncated ? 's3:' + token : null };
  }
  if (cursor !== null && (typeof cursor !== 'string' || !cursor.startsWith('local:') || !pattern.test(cursor.slice(6))))
    throw new Error(`invalid ${label} page cursor`);
  const after = cursor === null ? '' : cursor.slice(6);
  const directory = path.join(getLocalStorageRoot(), ...prefix.slice(0, -1).split('/'));
  let handle;
  try {
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`invalid ${label} directory`);
    const canonicalRoot = await fs.realpath(getLocalStorageRoot());
    if (await fs.realpath(directory) !== path.join(canonicalRoot, ...prefix.slice(0, -1).split('/')))
      throw new Error(`invalid ${label} directory`);
    handle = await fs.opendir(directory);
  } catch (err) {
    if (err.code === 'ENOENT') return { objects: [], nextCursor: null };
    throw err;
  }
  // The reserved namespace is flat. For local storage, scan directory
  // entries without buffering the listing; keep at most limit+1 smallest
  // names after the cursor. Work remains proportional to local directory
  // size, so owner capacity verification is required for very large roots.
  const names = [];
  for await (const entry of handle) {
    if (!entry.isFile() || !pattern.test(entry.name) || entry.name <= after) continue;
    names.push(entry.name);
    names.sort();
    if (names.length > limit + 1) names.pop();
  }
  const page = names.slice(0, limit);
  const objects = [];
  for (const name of page) {
    try {
      const stat = await fs.lstat(path.join(directory, name));
      if (stat.isFile() && !stat.isSymbolicLink()) objects.push({ key: prefix + name, lastModified: stat.mtime });
    } catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  return { objects, nextCursor: names.length > limit ? 'local:' + page.at(-1) : null };
}

// List stored object keys under a prefix (for the orphan sweeper). Never
// throws on a missing prefix; S3 callers get paginated listing, local callers
// get a bounded directory walk. Sidecar .meta.json files are excluded.
async function listKeysByPrefix(prefix, options) {
  const objects = await listObjectsByPrefix(prefix, options);
  return objects.map((object) => object.key);
}

/**
 * Copy a stored object to a new key (same backend). Used when a private
 * object is explicitly published (e.g. an intake photo attached to a public
 * job post): the bytes are copied under a public prefix instead of flipping
 * the original key's visibility. Throws on invalid keys or copy failure.
 */
async function copyObject(sourceKey, destKey) {
  const source = scopePracticeObjectKey(sourceKey);
  const dest = scopePracticeObjectKey(destKey);
  if (!source || !dest) throw new Error('Invalid storage key');
  assertPracticeStorageConfiguration();
  if (s3) {
    const { CopyObjectCommand } = require('@aws-sdk/client-s3');
    await s3.send(new CopyObjectCommand({
      Bucket: BUCKET,
      CopySource: `${BUCKET}/${source.split('/').map(encodeURIComponent).join('/')}`,
      Key: dest,
    }));
    return dest;
  }
  const sourcePath = localFilePath(source);
  const destPath = localFilePath(dest);
  if (!sourcePath || !destPath) throw new Error('Invalid storage key');
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  await fs.copyFile(sourcePath, destPath);
  const sourceMeta = await readLocalObjectMeta(source);
  if (sourceMeta) {
    await fs.writeFile(localMetaPath(dest), JSON.stringify({
      ...sourceMeta,
      storedAt: sourceMeta.storedAt || new Date().toISOString(),
    }));
  }
  return dest;
}

function getPublicUrl(key) {
  // Never mint a public URL for a key outside the public allowlist. Sensitive
  // uploads (proofs, POP, logistics, Direct, chat attachments, ...) fail
  // closed here instead of leaking a world-readable URL.
  if (!isPublicKeyAllowed(key)) {
    throw new Error('Refusing public URL for non-public storage key');
  }
  // Public within this private world, never a world-readable CDN/S3 URL.
  assertPracticeStorageConfiguration();
  if (isPracticeMode()) return localPublicUrl(scopePracticeObjectKey(key));
  if (s3) {
    const encodedKey = String(key).split('/').map(encodeURIComponent).join('/');
    if (PUBLIC_BASE_URL) return `${PUBLIC_BASE_URL}/${encodedKey}`;
    // S3-compatible services such as Cloudflare R2 do not expose the AWS
    // virtual-host URL below as a public object URL. When a custom public
    // base is not configured, serve allowlisted public objects through the
    // app's storage proxy instead of returning a broken URL.
    if (ENDPOINT && LOCAL_PUBLIC_BASE_URL) {
      return `${LOCAL_PUBLIC_BASE_URL}/api/storage/public/${encodedKey}`;
    }
    return `https://${BUCKET}.s3.${REGION}.amazonaws.com/${encodedKey}`;
  }
  return localPublicUrl(key);
}

function storageHost(value) {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function knownObjectKeyFromUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  const endpointHost = storageHost(ENDPOINT);
  const appHost = storageHost(LOCAL_PUBLIC_BASE_URL);
  const bucketHosts = new Set([
    `${BUCKET}.s3.${REGION}.amazonaws.com`,
    `${BUCKET}.s3.amazonaws.com`,
    `${BUCKET}.s3-${REGION}.amazonaws.com`,
  ]);
  const host = parsed.hostname.toLowerCase();
  const pathname = decodeURIComponent(parsed.pathname || '');

  if (appHost && host === appHost && pathname.startsWith('/api/storage/public/')) {
    return normalizeKey(pathname.slice('/api/storage/public/'.length));
  }

  // Only rewrite URLs from this app's configured S3-compatible endpoint or
  // bucket. Never turn an arbitrary external image into a proxy URL.
  if (host !== endpointHost && !bucketHosts.has(host)) {
    return null;
  }

  return normalizeKey(pathname.replace(/^\/+/, ''));
}

function normalizeStoredPublicUrl(value) {
  const key = knownObjectKeyFromUrl(value);
  return key && isPublicKeyAllowed(key) ? getPublicUrl(key) : value;
}

// Support-URL re-mint (rec track 6): recover the storage key behind a stored
// attachment reference so the read path can mint a fresh short-lived signed
// URL instead of serving the stored URL as-is. Accepted forms, in order:
//   private://<key>            the convention other attachment tables use
//   */api/storage/files/<key>  this codebase's own local signed-download
//                              route, relative or behind the app base URL
//   an absolute URL on this app's configured S3 endpoint/bucket (delegated
//   to knownObjectKeyFromUrl, which only trusts those hosts)
// Anything else returns null: the caller fails closed (no link) rather than
// serving a stored URL or guessing a key. normalizeKey rejects '..' escapes,
// so a crafted reference cannot smuggle a path traversal into the mint.
function extractKeyFromStoredUrl(stored) {
  const raw = String(stored || '').trim();
  if (!raw) return null;
  if (raw.startsWith('private://')) return normalizeKey(raw.slice('private://'.length));
  const marker = '/api/storage/files/';
  const idx = raw.indexOf(marker);
  if (idx !== -1) {
    const remainder = raw.slice(idx + marker.length).split('?')[0].split('#')[0];
    if (!remainder) return null;
    try {
      return normalizeKey(remainder.split('/').map(decodeURIComponent).join('/'));
    } catch {
      return null;
    }
  }
  return knownObjectKeyFromUrl(raw);
}

function verifyLocalDownloadSignature(key, exp, sig) {
  let normalized, logicalKey;
  try { normalized = scopePracticeObjectKey(key); logicalKey = logicalPracticeObjectKey(normalized); } catch { return false; }
  const expiry = Number.parseInt(String(exp || ''), 10);
  if (!normalized || (logicalKey.startsWith('private/encrypted-mail-scans/') || logicalKey.startsWith('private/encrypted-work-agreement-documents/') || logicalKey.startsWith('private/encrypted-staff-documents/') || logicalKey.startsWith('private/encrypted-credit-dispute-evidence/') || logicalKey.startsWith('private/encrypted-restaurant-support-attachments/') || logicalKey.startsWith('private/encrypted-career-resumes/') || logicalKey.startsWith('private/encrypted-access-request-attachments/') || logicalKey.startsWith('private/encrypted-food-wallet-load-proofs/') || logicalKey.startsWith('private/encrypted-franchise-application-documents/') || logicalKey.startsWith('private/encrypted-lender-proofs/') || logicalKey.startsWith('private/encrypted-restaurant-sop-signatures/') || logicalKey.startsWith('private/encrypted-franchise-standard-signatures/')) || !Number.isFinite(expiry) || expiry < Math.floor(Date.now() / 1000)) return false;
  const secret = signingSecret();
  if (!secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${normalized}:${expiry}`).digest('hex');
  if (!sig || String(sig).length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(String(sig)), Buffer.from(expected));
}

function resolveLocalStoragePath(key) {
  return localFilePath(scopePracticeObjectKey(key));
}

/**
 * Readable stream for a stored object, whichever backend holds it.
 * S3/R2: GetObject body stream. Local: file read stream. Returns null when
 * the key is invalid or the object cannot be opened. The caller owns the
 * stream lifecycle.
 */
async function getObjectStream(key,{abortSignal}={}) {
  const normalized = scopePracticeObjectKey(key);
  if (!normalized) return null;
  assertPracticeStorageConfiguration();
  if (s3) {
    try {
      const command=new GetObjectCommand({ Bucket: BUCKET, Key: normalized });
      const { Body } = await (abortSignal?s3.send(command,{abortSignal}):s3.send(command));
      return Body || null;
    } catch (error) {
      logger.warn('storage getObject stream failed', { key: normalized, error: error.message });
      return null;
    }
  }
  // NOTE: resolved through the exported property (not the local binding) so
  // tests can spy on resolveLocalStoragePath.
  const filePath = module.exports.resolveLocalStoragePath(normalized);
  try {
    await fs.access(filePath);
  } catch {
    return null;
  }
  return abortSignal?fsCallback.createReadStream(filePath,{signal:abortSignal}):fsCallback.createReadStream(filePath);
}

/**
 * Download a stored object to a local file (S3/R2 via GetObject streaming,
 * local via copy). Used by workers that need a filesystem path (ffmpeg).
 * Throws on invalid key or download failure.
 */
async function downloadObjectToFile(key, destPath) {
  const normalized = scopePracticeObjectKey(key);
  if (!normalized) throw new Error('Invalid storage key');
  assertPracticeStorageConfiguration();
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  if (s3) {
    const { Body } = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: normalized }));
    if (!Body) throw new Error('Storage object has no body');
    await new Promise((resolve, reject) => {
      const writeStream = fsCallback.createWriteStream(destPath);
      Body.pipe(writeStream);
      Body.on('error', reject);
      writeStream.on('finish', resolve);
      writeStream.on('error', reject);
    });
    return destPath;
  }
  const sourcePath = localFilePath(normalized);
  if (!sourcePath) throw new Error('Invalid storage key');
  await fs.copyFile(sourcePath, destPath);
  return destPath;
}

module.exports = {
  uploadFile,
  generateKey,
  scopePracticeObjectKey,
  logicalPracticeObjectKey,
  getSignedDownloadUrl,
  MAX_SIGNED_URL_SECONDS,
  deleteFile,
  LEARN_SUBMISSION_FOLDER,
  listKeysByPrefix,
  listObjectsByPrefix,
  listLenderProofShadowPage,
  listFranchiseStandardSignatureShadowPage,
  listSopSignatureShadowPage,
  listEncryptedStaffShadowPage,
  listAccessAttachmentShadowPage,
  listFoodWalletProofShadowPage,
  listFranchiseDocumentShadowPage,
  listEncryptedCreditEvidenceShadowPage,
  listCreditEvidenceSourcePage,
  listEncryptedSupportAttachmentShadowPage,
  listEncryptedCareerResumeShadowPage,
  copyObject,
  getPublicUrl,
  normalizeStoredPublicUrl,
  knownObjectKeyFromUrl,
  extractKeyFromStoredUrl,
  resolveLocalStoragePath,
  getObjectStream,
  downloadObjectToFile,
  readLocalObjectMeta,
  verifyLocalDownloadSignature,
  normalizeStorageKey: normalizeKey,
  normalizeStorageContentType: normalizeContentType,
  isPublicKeyAllowed,
  PUBLIC_KEY_PREFIXES,
  LOCAL_STORAGE_ROOT,
};

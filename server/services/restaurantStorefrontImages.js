'use strict';

const storage = require('../utils/storage');
const { AppError } = require('../middleware/errorHandler');
const { getPublicSiteUrl } = require('../utils/publicSiteUrl');
const PURPOSES = Object.freeze(Object.assign(Object.create(null), { menu: 'food-menu-item', qr: 'food-external-payment-qr' }));
const FILE = '[a-f0-9]{32}\\.(?:jpe?g|png|webp|gif)';
const FILENAME = new RegExp('^' + FILE + '$');
const TOKEN = new RegExp('^(new|legacy)-(' + FILE + ')$');
const PREFIX = 'restaurant-storefront-images';
const base = (restaurantId, purpose) => `/api/food/restaurants/${restaurantId}/storefront-images/${purpose}/`;
const urlFor = (restaurantId, purpose, token) => base(restaurantId, purpose) + token;
const folder = (restaurantId, purpose) => `${PREFIX}/${restaurantId}/${purpose}`;
function appOrigin(url) {
  try { return new URL(url).origin; } catch { return null; }
}
function legacyKey(raw) {
  // An arbitrary hostname with a copied local storage path is not evidence of
  // an owned object. Only trust the app's local route or configured storage.
  if (raw.startsWith('/api/storage/files/')) return storage.extractKeyFromStoredUrl(raw);
  let parsed;
  try { parsed = new URL(raw); } catch { return null; }
  if (parsed.pathname.startsWith('/api/storage/files/')) {
    const known = [getPublicSiteUrl(), process.env.APP_URL, process.env.CLIENT_URL]
      .map(appOrigin).filter(Boolean);
    return known.includes(parsed.origin) ? storage.extractKeyFromStoredUrl(raw) : null;
  }
  try { return storage.knownObjectKeyFromUrl(raw); } catch { return null; }
}
function parseToken(value, restaurantId, purpose) {
  if (!PURPOSES[purpose] || typeof value !== 'string') return null;
  const prefix = base(restaurantId, purpose);
  if (!value.startsWith(prefix)) return null;
  const token = value.slice(prefix.length);
  return TOKEN.test(token) ? token : null;
}
function resolve(value, restaurant, purpose) {
  if (!value || typeof value !== 'string' || !PURPOSES[purpose]) return null;
  const id = restaurant.id;
  const token = parseToken(value, id, purpose);
  if (token) {
    const [, source, filename] = TOKEN.exec(token);
    const key = source === 'new' ? `${folder(id, purpose)}/${filename}`
      : restaurant.owner_user_id && `user-uploads/${restaurant.owner_user_id}/images/${PURPOSES[purpose]}/${filename}`;
    return key ? { key, token, url: urlFor(id, purpose, token), legacy: source === 'legacy' } : null;
  }
  // Legacy generic uploads predated restaurant scope. Only recover a key
  // belonging to this restaurant's recorded owner, correct image purpose and
  // random storage filename. A previously saved reference is the publication
  // intent; arbitrary user uploads are never re-signed.
  let key;
  try {
    const found = legacyKey(value);
    key = found && storage.logicalPracticeObjectKey(found);
  } catch { return null; }
  if (!key || !restaurant.owner_user_id) return null;
  const prefix = `user-uploads/${restaurant.owner_user_id}/images/${PURPOSES[purpose]}/`;
  if (!key.startsWith(prefix)) return null;
  const filename = key.slice(prefix.length);
  if (!FILENAME.test(filename)) return null;
  const legacyToken = 'legacy-' + filename;
  return { key, token: legacyToken, url: urlFor(id, purpose, legacyToken), legacy: true };
}
function externalImage(value) {
  // Preserve existing intentional HTTPS image URLs, but never expose stored
  // bearer tokens, private object references, or an arbitrary internal route.
  if (typeof value !== 'string') return null;
  try {
    if (value.startsWith('/api/storage/public/')) {
      const key = value.slice('/api/storage/public/'.length).split('?')[0].split('/').map(decodeURIComponent).join('/');
      return storage.isPublicKeyAllowed(key) ? value.split('?')[0] : null;
    }
    const parsed = new URL(value);
    const pathname = decodeURIComponent(parsed.pathname);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password
      || /\/api\/(?:storage\/files|food\/restaurants\/[^/]+\/storefront-images)\//i.test(pathname)
      || /(?:^|\/)(?:user-uploads|restaurant-storefront-images|private)\//i.test(pathname)
      || [...parsed.searchParams.keys()].some(k => /^(?:x-amz-|x-goog-|signature$|sig$|token$)/i.test(k))) return null;
    return value;
  } catch { return null; }
}
function publicUrl(value, restaurant, purpose) {
  return resolve(value, restaurant, purpose)?.url || externalImage(value);
}
function normalizeWrite(value, restaurant, purpose, previous = null) {
  if (value === null || value === undefined || value === '') return null;
  const next = resolve(value, restaurant, purpose);
  if (next) {
    if (!next.legacy && parseToken(value, restaurant.id, purpose)) return next.url;
    // Never use an old caller-purpose upload as new publication. It may be
    // canonicalized only on the same already-associated resource.
    const prev = resolve(previous, restaurant, purpose);
    if (next.legacy && prev?.legacy && next.key === prev.key) return next.url;
  }
  const external = externalImage(value);
  if (external) return external;
  throw new AppError('Upload an image for this restaurant and purpose', 400, 'storefront_image_invalid');
}
async function managedImage(value, restaurant, purpose) {
  const image = resolve(value, restaurant, purpose);
  if (image) {
    try { return { url: image.url, preview: await storage.getSignedDownloadUrl(image.key, 900) }; }
    catch { return { url: image.url, preview: null }; }
  }
  const url = externalImage(value);
  return { url, preview: url };
}
function qrValue(settings) {
  return settings && Object.prototype.hasOwnProperty.call(settings, 'externalPaymentQrUrl')
    ? settings.externalPaymentQrUrl : settings?.external_payment_qr_url ?? null;
}
async function merchantQr(restaurant, { preview = true } = {}) {
  const image = preview ? await managedImage(qrValue(restaurant.settings), restaurant, 'qr')
    : { url: publicUrl(qrValue(restaurant.settings), restaurant, 'qr'), preview: null };
  if (!restaurant.settings || (!Object.prototype.hasOwnProperty.call(restaurant.settings, 'externalPaymentQrUrl')
    && !Object.prototype.hasOwnProperty.call(restaurant.settings, 'external_payment_qr_url'))) return restaurant;
  const settings = { ...restaurant.settings, externalPaymentQrUrl: image.url };
  delete settings.external_payment_qr_url;
  return { ...restaurant, settings, externalPaymentQrPreviewUrl: image.preview };
}
async function upload(restaurant, purpose, file) {
  if (!PURPOSES[purpose] || !file?.buffer?.length || !['image/jpeg','image/png','image/webp','image/gif'].includes(file.mimetype)) {
    throw new AppError('Upload a JPEG, PNG, WebP or GIF image', 400, 'storefront_image_invalid');
  }
  const key = await storage.uploadFile(file.buffer, folder(restaurant.id, purpose), file.originalname, file.mimetype);
  if (!key) throw new AppError('Image storage unavailable', 503, 'storage_unavailable');
  try {
    const logicalKey = storage.logicalPracticeObjectKey(key);
    const filename = logicalKey.slice(folder(restaurant.id, purpose).length + 1);
    if (!logicalKey.startsWith(folder(restaurant.id, purpose) + '/') || !FILENAME.test(filename)) throw new Error('Unexpected storage image key');
    const preview = await storage.getSignedDownloadUrl(key, 900);
    if (!preview) throw new Error('Image preview unavailable');
    return { url: urlFor(restaurant.id, purpose, 'new-' + filename), preview_url: preview };
  } catch (err) {
    await storage.deleteFile(key).catch(() => {});
    throw new AppError('Image storage unavailable', 503, 'storage_unavailable');
  }
}
module.exports = { PURPOSES, resolve, publicUrl, normalizeWrite, managedImage, merchantQr, qrValue, upload, urlFor, parseToken };

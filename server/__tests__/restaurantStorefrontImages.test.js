'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');

jest.mock('../utils/storage', () => ({
  ...jest.requireActual('../utils/storage'),
  uploadFile: jest.fn(),
  getSignedDownloadUrl: jest.fn(),
  deleteFile: jest.fn().mockResolvedValue(true),
}));
const storage = require('../utils/storage');
const ctrl = require('../controllers/foodController');
const images = require('../services/restaurantStorefrontImages');
const actualStorage = jest.requireActual('../utils/storage');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL+AAAAAElFTkSuQmCC','base64');
const owner = '00000000-0000-4000-8000-000000000456';
const restaurant = { id: 7, owner_user_id: owner, business_id: 44, effective_role: 'owner', settings: {} };
const pngName = 'a'.repeat(32) + '.png';
const newMenu = images.urlFor(7, 'menu', 'new-' + pngName);
const legacy = `/api/storage/files/user-uploads/${owner}/images/food-menu-item/${pngName}?exp=123&sig=expired`;
const app = express();
app.use(express.json());
app.use((req, res, next) => { req.user = { id: owner }; next(); });
app.get('/api/food/restaurants/:restaurantId/storefront-images/:purpose/:token', ctrl.getStorefrontImage);
app.post('/api/food/restaurants/:restaurantId/storefront-images/:purpose', ctrl.authorizeStorefrontImage,
  require('../middleware/upload').single('file'), require('../middleware/validateFileUpload'), ctrl.uploadStorefrontImage);
app.use('/api/storage', require('../routes/storage'));
app.use(errorHandler);

beforeEach(() => {
  resetMocks();
  require('file-type').fileTypeFromBuffer.mockResolvedValue({mime:'image/png',ext:'png'});
  storage.uploadFile.mockReset().mockResolvedValue('restaurant-storefront-images/7/menu/' + pngName);
  storage.getSignedDownloadUrl.mockReset().mockImplementation(async key => '/api/storage/files/' + key + '?exp=' + (Math.floor(Date.now()/1000)+900));
});

test('merchant upload is private and restaurant-scoped, unauthorized access never stores bytes', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [] });
  expect((await request(app).post('/api/food/restaurants/8/storefront-images/menu')).status).toBe(404);
  expect(storage.uploadFile).not.toHaveBeenCalled();
  mockQuery.mockResolvedValueOnce({ rows: [restaurant] });
  const created = await request(app).post('/api/food/restaurants/7/storefront-images/menu').attach('file',PNG,'synthetic.png');
  expect(created.status).toBe(201);
  expect(created.body.url).toBe(newMenu);
  expect(created.body.preview_url).toContain('restaurant-storefront-images/7/menu/');
  expect(storage.uploadFile).toHaveBeenCalledWith(expect.any(Buffer), 'restaurant-storefront-images/7/menu', 'synthetic.png', 'image/png');
  expect(storage.isPublicKeyAllowed('restaurant-storefront-images/7/menu/' + pngName)).toBe(false);
});

test('public link is durable; each request signs anew and published same-restaurant references are required', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [restaurant] }).mockResolvedValueOnce({ rows: [{ image_url: newMenu }] });
  const first = await request(app).get(newMenu);
  expect(first.status).toBe(302);
  expect(first.headers['cache-control']).toBe('no-store');
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now()+901000);
  try {
    mockQuery.mockResolvedValueOnce({ rows: [restaurant] }).mockResolvedValueOnce({ rows: [{ image_url: newMenu }] });
    const second = await request(app).get(newMenu);
    expect(second.status).toBe(302);
    expect(second.headers.location).not.toBe(first.headers.location);
    expect(storage.getSignedDownloadUrl).toHaveBeenLastCalledWith('restaurant-storefront-images/7/menu/' + pngName, 900);
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes("publication_status='published'") && sql.includes('archived_at IS NULL'))).toBe(true);
    mockQuery.mockResolvedValueOnce({ rows: [restaurant] }).mockResolvedValueOnce({ rows: [{ image_url: images.urlFor(8,'menu','new-'+pngName) }] });
    expect((await request(app).get(newMenu)).status).toBe(404);
    mockQuery.mockResolvedValueOnce({ rows: [] });
    expect((await request(app).get(newMenu)).status).toBe(404);
  } finally { now.mockRestore(); }
});

test('legacy menu references are recovered only for exact owner, purpose and existing resource; signed URL never stored again', async () => {
  const safe = images.publicUrl(legacy, restaurant, 'menu');
  expect(safe).toBe(images.urlFor(7, 'menu', 'legacy-' + pngName));
  expect(images.publicUrl(legacy.replace(owner,'another-user'), restaurant, 'menu')).toBeNull();
  expect(images.publicUrl(legacy.replace('food-menu-item','credit-funding-proof'), restaurant, 'menu')).toBeNull();
  expect(images.publicUrl('https://evil.invalid'+legacy, restaurant, 'menu')).toBeNull();
  expect(() => images.normalizeWrite(safe, restaurant, 'menu')).toThrow();
  expect(images.normalizeWrite(safe, restaurant, 'menu', legacy)).toBe(safe);
  expect(() => images.normalizeWrite(images.urlFor(8, 'menu', 'new-'+pngName), restaurant, 'menu')).toThrow();
  expect(() => images.normalizeWrite(images.urlFor(7, 'qr', 'new-'+pngName), restaurant, 'menu')).toThrow();
  expect(() => images.normalizeWrite(legacy.replace('food-menu-item','credit-funding-proof'), restaurant, 'menu')).toThrow();
  mockQuery.mockResolvedValueOnce({ rows: [restaurant] }).mockResolvedValueOnce({ rows: [{ image_url: legacy }] });
  expect((await request(app).get(safe)).status).toBe(302);
  expect(storage.getSignedDownloadUrl).toHaveBeenCalledWith(`user-uploads/${owner}/images/food-menu-item/${pngName}`,900);
});

test('QR read never redirects to stale or disabled payment instructions', async () => {
  const qr = images.urlFor(7,'qr','new-'+pngName);
  mockQuery.mockResolvedValueOnce({ rows: [{...restaurant,settings:{externalPaymentEnabled:false,externalPaymentQrUrl:qr}}] });
  expect((await request(app).get(qr)).status).toBe(404);
  mockQuery.mockResolvedValueOnce({ rows: [{...restaurant,settings:{externalPaymentEnabled:true,externalPaymentQrUrl:qr}}] });
  expect((await request(app).get(qr)).status).toBe(302);
  expect(storage.getSignedDownloadUrl).toHaveBeenLastCalledWith('restaurant-storefront-images/7/qr/' + pngName,900);
  mockQuery.mockResolvedValueOnce({ rows: [{...restaurant,settings:{externalPaymentEnabled:true,externalPaymentQrUrl:qr.replace('a'.repeat(32),'b'.repeat(32))}}] });
  expect((await request(app).get(qr)).status).toBe(404);
});

// Real local storage and HMAC route: no external provider credentials or
// network calls. SQL responses are controlled by the isolated fixture above.
const localOnly = !((process.env.AWS_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID)
  && (process.env.AWS_SECRET_ACCESS_KEY || process.env.S3_SECRET_ACCESS_KEY));
(localOnly ? test : test.skip)('actual image survives a real expired HMAC URL and fresh storefront download', async () => {
  storage.uploadFile.mockImplementation(actualStorage.uploadFile);
  storage.getSignedDownloadUrl.mockImplementation(actualStorage.getSignedDownloadUrl);
  const upload = await (async () => {
    mockQuery.mockResolvedValueOnce({ rows: [restaurant] });
    return request(app).post('/api/food/restaurants/7/storefront-images/menu').attach('file',PNG,'synthetic.png');
  })();
  expect(upload.status).toBe(201);
  const url = upload.body.url;
  const key = images.resolve(url,restaurant,'menu').key;
  const local = value => { const u = new URL(value,'https://fixture.invalid'); return u.pathname+u.search; };
  try {
    expect((await request(app).get('/api/storage/public/'+key)).status).toBe(404);
    const oldUrl = local(upload.body.preview_url);
    expect((await request(app).get(oldUrl)).status).toBe(200);
    const now = jest.spyOn(Date,'now').mockReturnValue(Date.now()+901000);
    try {
      expect((await request(app).get(oldUrl)).status).toBe(403);
      mockQuery.mockResolvedValueOnce({ rows:[restaurant] }).mockResolvedValueOnce({ rows:[{image_url:url}] });
      const fresh = await request(app).get(url);
      expect(fresh.status).toBe(302);
      const photo = await request(app).get(local(fresh.headers.location));
      expect(photo.status).toBe(200);
      expect(photo.headers['content-type']).toMatch(/^image\/png/);
      expect(photo.body.length).toBeGreaterThan(0);
    } finally { now.mockRestore(); }
  } finally { await actualStorage.deleteFile(key); }
});

const pg = process.env.PGLITE_MODULE;
(pg ? test : test.skip)('actual disposable SQL visibility predicate refuses hidden, draft and cross-restaurant references', async () => {
  const {PGlite}=require(pg);
  const db=new PGlite();
  try {
    await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY, deleted_at timestamptz, is_active bool, email_verified bool, onboarding_completed bool);
      CREATE TABLE businesses(id bigint PRIMARY KEY,user_id uuid,deleted_at timestamptz,is_active bool,is_listed bool,setup_status text,business_kind text);
      CREATE TABLE food_restaurants(id bigint PRIMARY KEY,business_id bigint,owner_user_id uuid,settings jsonb,status text,discovery_status text,is_hidden_by_admin bool);
      CREATE TABLE food_menu_items(id bigint PRIMARY KEY,restaurant_id bigint,image_url text,publication_status text,archived_at timestamptz,category_id bigint);
      CREATE TABLE food_menu_categories(id bigint PRIMARY KEY,restaurant_id bigint,is_active bool);
      INSERT INTO users VALUES ('${owner}',NULL,true,true,true);
      INSERT INTO businesses VALUES (44,'${owner}',NULL,true,true,'active','restaurant');
      INSERT INTO food_restaurants VALUES (7,44,'${owner}','{}','active','visible',false),(8,44,'${owner}','{}','active','visible',false);
      INSERT INTO food_menu_items VALUES(1,7,'${newMenu}','draft',NULL,NULL),(2,8,'${newMenu}','published',NULL,NULL);`);
    mockQuery.mockImplementation((sql,params)=>db.query(sql,params));
    expect((await request(app).get(newMenu)).status).toBe(404);
    await db.query("UPDATE food_menu_items SET publication_status='published' WHERE id=1");
    expect((await request(app).get(newMenu)).status).toBe(302);
    await db.query("UPDATE food_restaurants SET is_hidden_by_admin=true WHERE id=7");
    expect((await request(app).get(newMenu)).status).toBe(404);
    await db.query("UPDATE food_restaurants SET is_hidden_by_admin=false WHERE id=7");
    await db.query("UPDATE food_menu_items SET archived_at=NOW() WHERE id=1");
    expect((await request(app).get(newMenu)).status).toBe(404);
  } finally { await db.close(); }
}, 30000);

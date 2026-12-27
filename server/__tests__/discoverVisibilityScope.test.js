'use strict';

const crypto = require('crypto');
const { mockQuery, resetMocks } = require('./setup');
jest.mock('../services/pageVisibility', () => ({ isPageHidden: jest.fn() }));
jest.mock('../services/access/featureRegistry', () => ({ resolveSectorAccess: jest.fn() }));
jest.mock('../services/digestDelivery', () => ({
  loadDigestRecipient: jest.fn(), decideEmailDelivery: jest.fn(), deliverDigestEmail: jest.fn(),
}));
jest.mock('../growth/marketingLog', () => ({ recordMarketingContact: jest.fn() }));
jest.mock('../security/discoverSearchIpHash', () => {
  const actual = jest.requireActual('../security/discoverSearchIpHash');
  return {...actual, discoverSearchIpHash:jest.fn(actual.discoverSearchIpHash)};
});
const ipHashModule = require('../security/discoverSearchIpHash');

const { isPageHidden } = require('../services/pageVisibility');
const { resolveSectorAccess } = require('../services/access/featureRegistry');
const { loadDigestRecipient, decideEmailDelivery, deliverDigestEmail } = require('../services/digestDelivery');
const controller = require('../controllers/discoverController');

const signature = (...ids) => crypto.createHash('sha256').update(ids.sort().join('|')).digest('hex');
const helper = (id, first_name) => ({ id, first_name, last_name: 'Fixture', display_name_preference: 'first_name', service_city: 'Local', service_state: 'OH' });
const tool = { id: 'tool-1', title: 'Drill fixture', location_city: 'Local', location_state: 'OH', daily_rate: 10, currency: 'USD' };
let resultHelpers;
let relatedHelpers;
let resultTools;
let resultJobs;
let resultProducts;
let deniedSectors;

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  resultHelpers = [helper('visible', 'Visible'), helper('hidden', 'Hidden')];
  relatedHelpers = [helper('visible', 'Visible'), helper('hidden', 'Hidden')];
  resultTools = [tool];
  resultJobs = [{ id: 'job-1', title: 'Job fixture', location_city: 'Local', location_state: 'OH' }];
  resultProducts = [];
  deniedSectors = new Set();
  resolveSectorAccess.mockImplementation(async (sector) => ({ allowed: !deniedSectors.has(sector) }));
  isPageHidden.mockImplementation(async (path) => path === '/helpers/hidden');
  loadDigestRecipient.mockResolvedValue({ userId: 'recipient', email: 'fixture@example.invalid' });
  decideEmailDelivery.mockReturnValue({ action: 'send' });
  deliverDigestEmail.mockResolvedValue({ delivered: true });
  mockQuery.mockImplementation(async (sql, params = []) => {
    if (sql.includes('INSERT INTO discover_search_alerts')) return { rows: [{ id: 1, last_signature: params[6] }] };
    if (sql.includes('FROM helper_products p')) return { rows: resultProducts };
    if (sql.includes('FROM tool_rentals t')) return { rows: resultTools };
    if (sql.includes('FROM jobs j')) return { rows: resultJobs };
    if (sql.includes('JOIN helper_skills hs')) return { rows: relatedHelpers };
    if (sql.includes('JOIN helper_profiles hp') && sql.includes('SELECT u.id,')) return { rows: resultHelpers };
    return { rows: [] };
  });
});

async function invoke(fn, { query = {}, body = {}, user = undefined, preview = undefined, ip = undefined } = {}) {
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  await fn({ query, body, user, ip, get: () => preview }, res);
  expect(res.status).not.toHaveBeenCalledWith(500);
  return res.json.mock.calls[0]?.[0];
}

test('hidden related helper is excluded and search signature hashes only permitted top-level rows', async () => {
  const data = await invoke(controller.discoverSearch, { query: { q: 'drill' } });
  expect(data.results.find((r) => r.type === 'tool').related.map((r) => r.url)).toEqual(['/helpers/visible']);
  expect(data.results.map((r) => r.id)).not.toContain('hidden');
  expect(data.contentSignature).toBe(signature('tool:tool-1', 'job:job-1', 'helper:visible'));
});

test('helper sector denial also removes nested helper suggestions from tool-only search', async () => {
  deniedSectors.add('helper');
  const data = await invoke(controller.discoverSearch, { query: { q: 'drill', type: 'tool' }, preview: 'fixture-preview' });
  expect(data.results).toHaveLength(1);
  expect(data.results[0].related).toEqual([]);
  expect(resolveSectorAccess).toHaveBeenCalledWith('helper', null, { previewAs: 'fixture-preview' });
});

test('existing admin hidden-page exemption is retained explicitly, but sector access still governs', async () => {
  const data = await invoke(controller.discoverSearch, { query: { q: 'drill' }, user: { id: 'admin', role: 'admin' } });
  expect(data.results.find((r) => r.type === 'tool').related.map((r) => r.url)).toEqual(['/helpers/visible', '/helpers/hidden']);
  deniedSectors.add('helper');
  const denied = await invoke(controller.discoverSearch, { query: { q: 'drill' }, user: { id: 'admin', role: 'admin' } });
  expect(denied.results.find((r) => r.type === 'tool').related).toEqual([]);
});

test('related suggestions and helper product query enforce active and admin-hidden helper predicates', async () => {
  await invoke(controller.discoverSearch, { query: { q: 'drill' } });
  const relatedQuery = mockQuery.mock.calls.find(([sql]) => sql.includes('JOIN helper_skills hs'))[0];
  const productQuery = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM helper_products p'))[0];
  expect(relatedQuery).toContain('u.is_active');
  expect(productQuery).toContain('u.deleted_at IS NULL');
  expect(productQuery).toContain('COALESCE(hp.is_hidden_by_admin, FALSE) = FALSE');
});

test('alert initial signature follows same public sector and hidden-page scope as subsequent digest', async () => {
  const saved = await invoke(controller.createDiscoverAlert, { body: { query: 'drill', radius_miles: 25 }, user: { id: 'recipient', role: 'customer' } });
  const baseline = signature('tool:tool-1', 'job:job-1', 'helper:visible');
  expect(saved.alert.last_signature).toBe(baseline);
  const digestDb = { query: jest.fn(async (sql) => sql.includes('FROM discover_search_alerts a')
    ? { rows: [{ id: 1, user_id: 'recipient', first_name: 'Fixture', query: 'drill', radius_miles: 25, last_signature: baseline }] }
    : { rows: [] }) };
  await controller.runDiscoverDigestTick({ fence: { db: digestDb, assertActive: jest.fn() } });
  expect(deliverDigestEmail).not.toHaveBeenCalled();
  expect(digestDb.query.mock.calls.some(([sql]) => sql.startsWith('UPDATE') && sql.includes('last_checked_at'))).toBe(true);
});

test('changed digest contains only currently visible rows', async () => {
  const digestDb = { query: jest.fn(async (sql) => sql.includes('FROM discover_search_alerts a')
    ? { rows: [{ id: 1, user_id: 'recipient', first_name: 'Fixture', query: 'drill', radius_miles: 25, last_signature: 'old' }] }
    : { rows: [] }) };
  await controller.runDiscoverDigestTick({ fence: { db: digestDb, assertActive: jest.fn() } });
  const payload = deliverDigestEmail.mock.calls[0]?.[1];
  expect(payload.text).toContain('Visible');
  expect(payload.text).not.toContain('Hidden');
  expect(payload.html).not.toContain('/helpers/hidden');
});

test('popular typed locality includes jobs and tools with a known matching city and state', async () => {
  const data = await invoke(controller.discoverPopular, { query: { location: 'Local, OH' } });
  expect(data.results.find((r) => r.id === 'job-1')).toMatchObject({ meta: 'Local, OH' });
  expect(data.results.find((r) => r.id === 'tool-1')).toMatchObject({ meta: 'Local, OH' });
  const jobSql = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM jobs j'))[0];
  const toolSql = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM tool_rentals t'))[0];
  expect(jobSql).toContain('j.location_city, j.location_state');
  expect(toolSql).toContain('t.location_city, t.location_state');
});

test.each([controller.discoverSearch, controller.discoverPopular])('typed locality is bound to each supported listing query before LIMIT', async (handler) => {
  await invoke(handler, { query: { q: 'drill', location: 'Local, OH', lat: '0', lng: '0' } });
  for (const [table, columns] of [
    ['JOIN helper_profiles hp', ['hp.service_city', 'hp.service_state']],
    ['FROM jobs j', ['j.location_city', 'j.location_state']],
    ['FROM tool_rentals t', ['t.location_city', 't.location_state']],
    ['FROM businesses b', ['b.service_city', 'b.service_state']],
  ]) {
    const [sql, params] = mockQuery.mock.calls.find(([sql]) => sql.includes(table)
      && sql.includes('LOWER(TRIM(') && sql.includes('LIMIT'));
    expect(sql).toContain(columns[0]);
    expect(sql).toContain(columns[1]);
    expect(sql.indexOf('LOWER(TRIM(')).toBeLessThan(sql.lastIndexOf('LIMIT'));
    expect(params).toEqual(expect.arrayContaining(['local', 'oh']));
    const maxPlaceholder = Math.max(...[...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
    expect(maxPlaceholder).toBe(params.length);
  }
});

test('bare locality text remains literal, parameterized substring, not a SQL wildcard', async () => {
  await invoke(controller.discoverSearch, { query: { q: 'drill', location: "loc%al_" } });
  const [sql, params] = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM tool_rentals t'));
  expect(sql).toContain('STRPOS(');
  expect(sql).not.toContain('loc%al_');
  expect(params).toContain('loc%al_');
});

test('Discover analytics writer remains exact legacy digest and safe when observation absent', async () => {
  const data = await invoke(controller.discoverSearch, { query: { q: 'drill' }, ip:'::ffff:192.0.2.1' });
  expect(data.results.length).toBeGreaterThan(0);
  let insert = mockQuery.mock.calls.find(([sql]) => sql.includes('INSERT INTO discover_search_log'));
  expect(insert[1][3]).toBe(crypto.createHash('sha256').update('192.0.2.1').digest('hex'));
  mockQuery.mockClear();
  await invoke(controller.discoverSearch, { query: { q: 'drill' } });
  insert = mockQuery.mock.calls.find(([sql]) => sql.includes('INSERT INTO discover_search_log'));
  expect(insert[1][3]).toBe('');
});

test('synthetic staged Discover writer stores the full HMAC and skips optional analytics on invalid configuration', async () => {
  const env={OXSTEED_IP_HMAC_KEY:'13'.repeat(32),OXSTEED_IP_HMAC_KEY_ID:'a1234567890123456'};
  const ip='192.0.2.1';
  const expected=ipHashModule._test.hmacDiscoverSearchIp(ip,env);
  ipHashModule.discoverSearchIpHash.mockImplementationOnce(value=>ipHashModule._test.hmacDiscoverSearchIp(value,env));
  const data=await invoke(controller.discoverSearch,{query:{q:'drill'},ip});
  expect(mockQuery.mock.calls.find(([sql])=>sql.includes('INSERT INTO discover_search_log'))[1][3]).toBe(expected);
  expect(expected).toHaveLength(64);
  mockQuery.mockClear();
  ipHashModule.discoverSearchIpHash.mockImplementationOnce(value=>ipHashModule._test.hmacDiscoverSearchIp(value,{}));
  const failedAnalytics=await invoke(controller.discoverSearch,{query:{q:'drill'},ip});
  expect(failedAnalytics).toEqual(data);
  expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO discover_search_log'))).toBe(false);
});

'use strict';
jest.mock('../security/userContactReadActivation', () => ({ encryptedReads: true }));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn() }));
const { mockQuery, resetMocks } = require('./setup');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const media = require('../controllers/mediaAdminController');
const moderation = require('../controllers/moderationController');
const safety = require('../controllers/safetyController');
const loyalty = require('../controllers/loyaltyTiersController');
const shopping = require('../controllers/shoppingCartsController');
const reporting = require('../controllers/userReportController');
const shared = require('../controllers/sharedCartsController');
const pooled = require('../services/pooledOrderService');

const email = 'social-fixture@example.test';
const owner = userContactColumns(generateUserId(), { email, phone: null });
const wrong = userContactColumns(generateUserId(), { email, phone: null });
const caller = generateUserId();
const response = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() });
const joined = (prefix, mode = 'valid') => {
  const stem = '__uc_' + prefix + '_';
  return Object.fromEntries([
    ['id', owner.id],
    ['deleted_at', mode === 'deleted' ? new Date() : null],
    ['email_encrypted', mode === 'invalid' ? wrong.email_encrypted : owner.email_encrypted],
    ['email_blind_index', owner.email_blind_index],
  ].map(([k,v]) => [stem+k,v]));
};
const count = { rows: [{ total: '1' }] };
const assertNoMetadata = obj => {
  expect(JSON.stringify(obj)).not.toContain('__uc_');
  expect(JSON.stringify(obj)).not.toContain(owner.email_encrypted);
};
beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

test('reviewer list and public-label fallback are contact-safe, wrong row rejected', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ requester_name: null, ...joined('suggestion') }] });
  const res = response();
  await media.listCommunitySuggestions({ query: { status: 'pending' } }, res);
  expect(res.json).toHaveBeenCalledWith({ suggestions: [{ requester_name: email, requester_email: email }] });
  expect(mockQuery.mock.calls[0][0]).not.toMatch(/\bu\.email\b/);
  expect(mockQuery.mock.calls[0][1]).toEqual(['pending']);
  assertNoMetadata(res.json.mock.calls);
  mockQuery.mockResolvedValueOnce({ rows: [{ requester_name: null, ...joined('suggestion','invalid') }] });
  const rejected = response();
  await media.listCommunitySuggestions({ query: {} }, rejected);
  expect(rejected.status).toHaveBeenCalledWith(500);
  expect(JSON.stringify(rejected.json.mock.calls)).not.toContain(email);
  mockQuery.mockResolvedValueOnce({ rows: [] });
  await media.listCounterNotices({ params: { id: '42' } }, response());
  expect(mockQuery.mock.calls.at(-1)[0]).not.toMatch(/\bu\.email\b/);
});
test('admin moderation historical contact is authenticated or redacted', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [joined('reporter'), joined('reporter','deleted')] }).mockResolvedValueOnce(count);
  const res = response();
  await moderation.listContentFlags({ query: { status: 'pending', page: 1, limit: 10 } }, res);
  expect(res.json).toHaveBeenCalledWith({ flags: [{ reporter_email: email }, { reporter_email: null }], total: '1', page: 1, limit: 10 });
  expect(mockQuery.mock.calls[0][0]).not.toMatch(/\br\.email\b/);
  expect(mockQuery.mock.calls[0][1]).toEqual(['pending',10,0]);
  assertNoMetadata(res.json.mock.calls);
});
test('SOS list and tier customers keep their existing scope without canonical plaintext', async () => {
  mockQuery.mockResolvedValueOnce(count).mockResolvedValueOnce({ rows: [joined('sos')] });
  const sos = response(), next = jest.fn();
  await safety.listSOS({ query: { limit: '10', offset: '0' } }, sos,next);
  expect(next).not.toHaveBeenCalled();
  expect(sos.json).toHaveBeenCalledWith({ events: [{ email }], total: 1, limit: 10, offset: 0 });
  expect(mockQuery.mock.calls[1][0]).not.toMatch(/\bu\.email\b/);
  assertNoMetadata(sos.json.mock.calls);
  mockQuery.mockResolvedValueOnce({ rows: [{ tier_name: 'gold' }] }).mockResolvedValueOnce({ rows: [joined('tier')] });
  const tier = response();
  await loyalty.listTierCustomers({ params: { businessId: '7',tierId:'9' } }, tier,next);
  expect(tier.json).toHaveBeenCalledWith([{ email }]);
  expect(mockQuery.mock.calls.at(-1)[1]).toEqual(['7','gold']);
  expect(mockQuery.mock.calls.at(-1)[0]).not.toMatch(/\bu\.email\b/);
  assertNoMetadata(tier.json.mock.calls);
});
test('merchant return queue is scoped to the authenticated cart helper and strips cryptographic metadata', async () => {
  const res = response(), next = jest.fn();
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 2, ...joined('return_customer') }] }).mockResolvedValueOnce(count);
  await shopping.listCartReturnRequests({ user: { id: caller }, query: { status: 'requested' } },res,next);
  expect(next).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ id: 2, customerEmail: email })] }));
  expect(mockQuery.mock.calls[0][0]).toContain('sc.helper_id = $1');
  expect(mockQuery.mock.calls[0][0]).not.toMatch(/\bu\.email\b/);
  expect(mockQuery.mock.calls[0][1].slice(0,2)).toEqual([caller,'requested']);
  assertNoMetadata(res.json.mock.calls);
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 2, ...joined('return_customer','invalid') }] }).mockResolvedValueOnce(count);
  const invalid = response();
  await shopping.listCartReturnRequests({ user: { id: caller }, query: {} }, invalid,next);
  expect(invalid.json).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'user_contact_read_unavailable'}));
});
test('scoped pooled approval history authenticates reviewer; no plaintext SQL', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [joined('reviewer')] });
  expect(await pooled.getApprovalHistory(21)).toEqual([{reviewer_email:email}]);
  expect(mockQuery.mock.calls[0][0]).not.toMatch(/\bu\.email\b/);
  expect(mockQuery.mock.calls[0][1]).toEqual([21]);
  mockQuery.mockResolvedValueOnce({ rows: [joined('reviewer','invalid')] });
  await expect(pooled.getApprovalHistory(21)).rejects.toThrow('User contact read unavailable');
});
test('reported users and reporters do not expose unrelated private email addresses', async () => {
  const sub = response(), against = response(), next = jest.fn();
  mockQuery.mockResolvedValueOnce({rows:[{id:1,email:null}]});
  await reporting.getMyReports({user:{id:caller},query:{}},sub,next);
  expect(sub.json).toHaveBeenCalledWith([{id:1,email:null}]);
  expect(mockQuery.mock.calls[0][0]).toContain('NULL::text AS email');
  expect(mockQuery.mock.calls[0][0]).not.toMatch(/\bu\.email\b/);
  expect(mockQuery.mock.calls[0][1]).toEqual([caller]);
  mockQuery.mockResolvedValueOnce(count).mockResolvedValueOnce({rows:[{id:1,email:null}]});
  await reporting.getReportsAgainstMe({user:{id:caller},query:{}},against,next);
  expect(against.json).toHaveBeenCalledWith(expect.objectContaining({reports:[{id:1,email:null}]}));
  expect(mockQuery.mock.calls.at(-1)[0]).toContain('NULL::text AS email');
  expect(mockQuery.mock.calls.at(-1)[0]).toContain('ur.reported_user_id = $1');
  expect(mockQuery.mock.calls.at(-1)[1][0]).toBe(caller);
});
test('shared cart label uses name or neutral fallback, not email', async () => {
  mockQuery.mockResolvedValueOnce({rows:[]});
  await shared.listMySharedCarts({ user: { id: caller } },response());
  expect(mockQuery.mock.calls[0][0]).not.toMatch(/\bu\.email\b/);
  expect(mockQuery.mock.calls[0][0]).toContain('OxSteed member');
  expect(mockQuery.mock.calls[0][1]).toEqual([caller]);
});

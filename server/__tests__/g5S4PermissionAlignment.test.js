'use strict';
/**
 * G5 slice S4 item 10 (BO-A2/A3/A4): route grant vs controller/service gate
 * alignment.
 *  A2 service writes: route floor tightened to manager (D-2169).
 *  A3 role templates: routes tightened to owner (D-2170).
 *  A4 clients: customers.edit_notes honored for create/update, scoped
 *     (D-2171); delete stays owner/manager.
 */
const mockQuery = jest.fn();
jest.mock('../db', () => ({ query: (...a) => mockQuery(...a), connect: jest.fn() }));
const mockCanManage = jest.fn();
jest.mock('../utils/businessOwnership', () => ({
  canManageBusinessFinance: (...a) => mockCanManage(...a),
  canAccessBusinessTeam: jest.fn().mockResolvedValue({ id: 7 }),
  FINANCE_READ_CODES: ['invoices.view', 'payments.view', 'payouts.view'],
}));

const businessesRouter = require('../routes/businesses');
const teamRouter = require('../routes/businessTeam');
const clients = require('../controllers/businessClientsController');
const fixtureKek='73'.repeat(32),fixtureEnv={OXSTEED_KEK:fixtureKek,OXSTEED_DEK_KEYRING:JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex:fixtureKek,version:'crmgrantpins'}))};
const {encodeAddress}=require('../security/businessClientAddress');
const fixtureRow={id:'9',business_id:7,display_name:'Ana',address_line:null,address_line_encrypted:encodeAddress(7,'9',null,fixtureEnv)};
const fixtureCustomerId = '11111111-1111-4111-8111-111111111111';
function strictCreateFixture(sql,args){
 if(sql === 'SELECT id FROM users WHERE id=$1') {
   return {rows:args.length === 1 && args[0] === fixtureCustomerId ? [{id:fixtureCustomerId}] : []};
 }
 if(sql.includes('SELECT nextval'))return {rows:[{id:'9'}]};
 if(sql.includes('INSERT INTO business_clients'))return {rows:[{...fixtureRow,customer_id:args[1],address_line_encrypted:args[16]}]};
 return {rows:[]};
}


function scopeDetail(router, method, path) {
  const layer = router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]);
  expect(layer).toBeDefined();
  const gate = layer.route.stack.map((s) => s.handle).find((h) => h.scopeGate);
  return gate && gate.scopeGate.detail;
}

describe('BO-A2/A3 route floors match controller/service gates', () => {
  test.each(['post', 'put', 'delete'])('service %s requires manager floor', (m) => {
    const path = m === 'post' ? '/:businessId/services' : '/:businessId/services/:serviceId';
    expect(scopeDetail(businessesRouter, m, path)).toBe('manager');
  });
  test.each([
    ['get', '/:businessId/team/role-templates'],
    ['post', '/:businessId/team/role-templates'],
    ['put', '/:businessId/team/role-templates/:templateId'],
    ['delete', '/:businessId/team/role-templates/:templateId'],
    ['get', '/:businessId/team/role-templates/:templateId/preview/:memberId'],
    ['post', '/:businessId/team/role-templates/:templateId/apply'],
  ])('role-template %s %s requires owner floor', (m, path) => {
    expect(scopeDetail(teamRouter, m, path)).toBe('owner');
  });
});

function mockRes() {
  const res = { statusCode: null, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const repReq = (body) => ({
  params: { id: '7', clientId: '9' }, body,
  user: { id: 'rep-1' },
  permissions: new Set(['customers.edit_notes', 'customers.view_assigned']),
});

describe('BO-A4 customers.edit_notes honored, scoped', () => {
  beforeEach(() => { mockQuery.mockReset(); mockCanManage.mockReset(); Object.assign(process.env,fixtureEnv); });

  test('representative with edit_notes can create a client', async () => {
    mockCanManage.mockResolvedValue(null);
    mockQuery.mockImplementation(async(sql,args)=>strictCreateFixture(sql,args));
    const res = mockRes();
    await clients.createBusinessClient(repReq({ display_name: 'Ana', internal_notes: 'vip' }), res);
    expect(res.statusCode).toBe(201);
  });

  test('representative cannot link a customer_id or set status', async () => {
    mockCanManage.mockResolvedValue(null);
    for (const body of [{ display_name: 'Ana', customer_id: 'u-1' }, { display_name: 'Ana', status: 'blocked' }]) {
      const res = mockRes();
      await clients.createBusinessClient(repReq(body), res);
      expect(res.statusCode).toBe(403);
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('representative update is scoped to own/assigned clients', async () => {
    mockCanManage.mockResolvedValue(null);
    mockQuery.mockResolvedValue({ rows: [fixtureRow] });
    const res = mockRes();
    await clients.updateBusinessClient(repReq({ internal_notes: 'called' }), res);
    expect(res.statusCode).toBe(200);
    const sql = mockQuery.mock.calls[0][0];
    expect(sql).toMatch(/created_by/);
    expect(sql).toMatch(/business_appointments/);
  });

  test('member without edit_notes still 403s on create', async () => {
    mockCanManage.mockResolvedValue(null);
    const req = repReq({ display_name: 'Ana' });
    req.permissions = new Set(['customers.view_assigned']);
    const res = mockRes();
    await clients.createBusinessClient(req, res);
    expect(res.statusCode).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('delete stays owner/manager even with view_all + edit_notes', async () => {
    mockCanManage.mockResolvedValue(null);
    const req = repReq({});
    req.permissions = new Set(['customers.edit_notes', 'customers.view_all']);
    const res = mockRes();
    await clients.deleteBusinessClient(req, res);
    expect(res.statusCode).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('manager path unchanged: customer_id allowed', async () => {
    mockCanManage.mockResolvedValue({ id: 7 });
    mockQuery.mockImplementation(async(sql,args)=>strictCreateFixture(sql,args));
    const res = mockRes();
    await clients.createBusinessClient(repReq({ display_name: 'Ana', customer_id: fixtureCustomerId, status: 'lead' }), res);
    expect(res.statusCode).toBe(201);
    expect(mockQuery).toHaveBeenCalledWith('SELECT id FROM users WHERE id=$1', [fixtureCustomerId]);
    const insert = mockQuery.mock.calls.find(([sql]) => sql.includes('INSERT INTO business_clients'));
    expect(insert[1][1]).toBe(fixtureCustomerId);
  });

  test('manager cannot link a valid UUID for a nonexistent customer', async () => {
    mockCanManage.mockResolvedValue({ id: 7 });
    mockQuery.mockImplementation(async(sql,args)=>strictCreateFixture(sql,args));
    const res = mockRes();
    const nonexistent = '22222222-2222-4222-8222-222222222222';
    await clients.createBusinessClient(repReq({ display_name: 'Ana', customer_id: nonexistent }), res);
    expect(res.statusCode).toBe(400);
    expect(mockQuery).toHaveBeenCalledWith('SELECT id FROM users WHERE id=$1', [nonexistent]);
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT INTO business_clients'))).toBe(false);
  });
});

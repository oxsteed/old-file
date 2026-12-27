'use strict';

const { mockQuery, resetMocks } = require('./setup');
const pool = require('../db');
const property = require('../controllers/propertyOperationsController');
const trades = require('../controllers/tradesOperationsController');
const professional = require('../controllers/professionalOperationsController');
const creative = require('../controllers/creativeOperationsController');

beforeEach(() => resetMocks());

function response() {
  return { json: jest.fn(), status: jest.fn().mockReturnThis() };
}

function installWorkspaceClient(settingsTable) {
  const client = {
    query: jest.fn(async (sql) => {
      if (String(sql).includes(`FROM ${settingsTable}`)) return { rows: [{}] };
      return { rows: [] };
    }),
    release: jest.fn(),
  };
  pool.connect.mockResolvedValue(client);
  mockQuery.mockResolvedValue({ rows: [{ id: 7, business_name: 'Live business', active_template: 'default', is_active: true }] });
  return client;
}

describe('public business workspaces only resolve live public businesses', () => {
  test.each([
    ['property', property.getPublicWorkspace, 'property_operation_settings'],
    ['trades', trades.getPublicWorkspace, 'trades_operation_settings'],
    ['professional', professional.getPublicWorkspace, 'professional_operation_settings'],
    ['creative', creative.getPublicWorkspace, 'creative_operation_settings'],
  ])('%s workspace applies the public business visibility contract', async (_name, handler, settingsTable) => {
    const client = installWorkspaceClient(settingsTable);
    const req = { params: { businessId: '7' } };
    const res = response();
    const next = jest.fn();

    await handler(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalled();
    const businessQuery = mockQuery.mock.calls[0][0];
    expect(businessQuery).toMatch(/b\.deleted_at IS NULL/);
    expect(businessQuery).toMatch(/b\.is_listed = TRUE/);
    expect(businessQuery).toMatch(/COALESCE\(b\.is_hidden_by_admin, FALSE\) = FALSE/);
    expect(businessQuery).toMatch(/b\.business_kind = 'service'/);
    expect(businessQuery).toMatch(/u\.is_active = TRUE/);
    expect(client.release).toHaveBeenCalled();
  });

  test.each([
    ['trades', trades.createDiagnosticRequest],
    ['professional', professional.createEngagementRequest],
    ['creative', creative.createIntakeRequest],
  ])('%s anonymous intake uses the public business visibility contract', async (_name, handler) => {
    mockQuery.mockResolvedValue({ rows: [] });
    const req = { params: { businessId: '7' }, body: {} };
    const res = response();
    const next = jest.fn();

    await handler(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'not_found' }));
    const businessQuery = mockQuery.mock.calls[0][0];
    expect(businessQuery).toMatch(/b\.deleted_at IS NULL/);
    expect(businessQuery).toMatch(/b\.is_listed = TRUE/);
    expect(businessQuery).toMatch(/b\.business_kind = 'service'/);
    expect(res.json).not.toHaveBeenCalled();
  });
});

test('public trades workspace never reads private diagnostic rows but retains public aggregate/recommendation/trust response', async () => {
  const calls=[];
  const client={release:jest.fn(),query:jest.fn(async(sql,params)=>{
    calls.push({sql,params});
    if(/SELECT\s+\*\s+FROM trades_diagnostic_requests\b/i.test(sql))throw Error('public private diagnostic projection forbidden');
    if(sql.includes('FROM trades_operation_settings'))return {rows:[{diagnostics_enabled:true,emergency_phone:'fixture'}]};
    if(sql.includes('WITH diagnostic_stats'))return {rows:[{total_requests:4,open_requests:2}]};
    if(sql.includes('FROM trades_service_recommendations'))return {rows:[{id:'recommendation-fixture'}]};
    if(sql.includes('FROM trades_trust_records'))return {rows:[{id:'trust-fixture'}]};
    return {rows:[]};
  })};
  pool.connect.mockResolvedValue(client);
  mockQuery.mockResolvedValue({rows:[{id:7,business_name:'Live business',is_active:true,active_template:'trades_pro'}]});
  const req={params:{businessId:'7'}},res=response(),next=jest.fn();
  await trades.getPublicWorkspace(req,res,next);
  expect(next).not.toHaveBeenCalled();
  expect(calls.filter(c=>c.sql.includes('FROM trades_diagnostic_requests'))).toHaveLength(1);
  expect(calls.find(c=>c.sql.includes('FROM trades_diagnostic_requests')).sql).toContain('COUNT(*)::int AS total_requests');
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    metrics:{total_requests:4,open_requests:2},recommendations:[{id:'recommendation-fixture'}],trustRecords:[{id:'trust-fixture'}],
    settings:expect.objectContaining({diagnostics_enabled:true,emergency_phone:'fixture'})
  }));
  expect(res.json.mock.calls[0][0]).not.toHaveProperty('diagnostics');
  expect(client.release).toHaveBeenCalled();
});

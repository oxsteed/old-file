'use strict';

const { mockQuery, resetMocks } = require('./setup');
jest.unmock('../utils/transaction');
const controller = require('../controllers/businessSupportSettingsController');
const supportEmployerService = require('../services/supportEmployerService');

function responseDouble() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
}

beforeEach(() => {
  resetMocks();
  jest.spyOn(supportEmployerService, 'userCanManageBusiness').mockResolvedValue(true);
});

afterEach(() => jest.restoreAllMocks());

test('rejects malformed SLA values before database writes', async () => {
  const res = responseDouble();

  await controller.setSLATarget({
    user: { id: 'manager-1', role: 'manager' },
    params: { businessId: 42 },
    body: { priority: 'urgent', firstResponseTargetMinutes: 'not-a-number', resolutionTargetHours: 0 },
  }, res);

  expect(res.status).toHaveBeenCalledWith(400);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'Validation failed' }));
  expect(mockQuery).not.toHaveBeenCalled();
});

test('normalizes and bounds valid SLA values', async () => {
  const saved = {id:'00000000-0000-0000-0000-000000000001',priority:'urgent',first_response_target_minutes:15,resolution_target_hours:24,active:true,version_token:'2027-01-01T11:00:00.000001'};
  mockQuery.mockImplementation(async sql => sql.includes('INSERT INTO support_sla_targets') ? {rows:[saved]} : {rows:[]});
  const res = responseDouble();

  await controller.setSLATarget({
    user: { id: 'manager-1', role: 'manager' },
    params: { businessId: 42 },
    body: { priority: ' URGENT ', firstResponseTargetMinutes: '15', resolutionTargetHours: '24' },
  }, res);

  const write = mockQuery.mock.calls.find(([sql])=>sql.includes('INSERT INTO support_sla_targets'));
  expect(write[1]).toEqual([42, 'urgent', 15, 24]);
  const audit = mockQuery.mock.calls.find(([sql])=>sql.includes('INSERT INTO business_audit_log'));
  expect(audit[1].slice(0,4)).toEqual([42,'manager-1','manager',saved.id]);
  expect(res.json).toHaveBeenCalledWith({ success: true, data:saved });
  expect(mockQuery.mock.calls.at(-1)[0]).toBe('COMMIT');
});


test('rejects a resolution deadline earlier than first response without writing', async () => {
  const res = responseDouble();
  await controller.setSLATarget({
    user: { id: 'manager-1', role: 'manager' },
    params: { businessId: 42 },
    body: { priority: 'normal', firstResponseTargetMinutes: 121, resolutionTargetHours: 2 },
  }, res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'Validation failed' }));
  expect(mockQuery).not.toHaveBeenCalled();
});

test('business target updates are forbidden without business management access', async () => {
  supportEmployerService.userCanManageBusiness.mockResolvedValueOnce(false);
  const res = responseDouble();
  await controller.setSLATarget({
    user: { id: 'manager-1', role: 'manager' },
    params: { businessId: 99 },
    body: { priority: 'normal', firstResponseTargetMinutes: 120, resolutionTargetHours: 2 },
  }, res);
  expect(res.status).toHaveBeenCalledWith(403);
  expect(mockQuery).not.toHaveBeenCalled();
});


const CURRENT = {
  id:'00000000-0000-0000-0000-000000000001', priority:'normal',
  first_response_target_minutes:120, resolution_target_hours:24, active:false,
  version_token:'2027-01-01T10:00:00.000001',
};
function policyRequest(expectedTarget) {
  return {user:{id:'manager-1',role:'manager'},params:{businessId:42},
    body:{priority:'normal',firstResponseTargetMinutes:60,resolutionTargetHours:2,expectedTarget}};
}
test('narrow read returns only scoped SLA target fields and exact version', async()=>{
  mockQuery.mockResolvedValueOnce({rows:[CURRENT]});
  const res=responseDouble();
  await controller.getSLATargets({user:{id:'manager-1',role:'manager'},params:{businessId:42}},res);
  expect(mockQuery.mock.calls[0][1]).toEqual([42]);
  expect(mockQuery.mock.calls[0][0]).not.toMatch(/SELECT \*/);
  expect(mockQuery.mock.calls[0][0]).toMatch(/version_token/);
  expect(res.json).toHaveBeenCalledWith({success:true,data:[CURRENT]});
});
test('narrow read denies unauthorized business', async()=>{
  supportEmployerService.userCanManageBusiness.mockResolvedValueOnce(false);
  const res=responseDouble();
  await controller.getSLATargets({user:{id:'manager-1',role:'manager'},params:{businessId:99}},res);
  expect(res.status).toHaveBeenCalledWith(403);
  expect(mockQuery).not.toHaveBeenCalled();
});
test.each([null,{id:CURRENT.id,versionToken:'2027-01-01T10:00:00.000000'}])('rejects stale or concurrently-created row without policy write (%p)',async expected=>{
  mockQuery.mockImplementation(async sql=>sql.includes('FOR UPDATE')?{rows:[CURRENT]}:{rows:[]});
  const res=responseDouble();
  await controller.setSLATarget(policyRequest(expected),res);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(mockQuery.mock.calls.some(([sql])=>/UPDATE support_sla_targets SET|INSERT INTO support_sla_targets|INSERT INTO business_audit_log/.test(sql))).toBe(false);
});
test('deleted expected row is conflict, never silently recreated',async()=>{
  const res=responseDouble();
  await controller.setSLATarget(policyRequest({id:CURRENT.id,versionToken:CURRENT.version_token}),res);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(mockQuery.mock.calls.some(([sql])=>/INSERT INTO support_sla_targets/.test(sql))).toBe(false);
});
test('guarded edit activates the existing row and writes versioned audit in same transaction',async()=>{
  const saved={...CURRENT,first_response_target_minutes:60,resolution_target_hours:2,active:true,version_token:'2027-01-01T10:00:00.000002'};
  mockQuery.mockImplementation(async sql=>sql.includes('FOR UPDATE')?{rows:[CURRENT]}:sql.includes('UPDATE support_sla_targets SET')?{rows:[saved]}:{rows:[]});
  const res=responseDouble();
  await controller.setSLATarget(policyRequest({id:CURRENT.id,versionToken:CURRENT.version_token}),res);
  const write=mockQuery.mock.calls.find(([sql])=>sql.includes('UPDATE support_sla_targets SET'));
  expect(write[0]).toMatch(/active=true/);
  const audit=mockQuery.mock.calls.find(([sql])=>sql.includes('INSERT INTO business_audit_log'));
  expect(JSON.parse(audit[1][4])).toMatchObject({active:false,version_token:CURRENT.version_token});
  expect(JSON.parse(audit[1][5])).toMatchObject({active:true,version_token:saved.version_token});
  expect(res.json).toHaveBeenCalledWith({success:true,data:saved});
  expect(mockQuery.mock.calls.at(-1)[0]).toBe('COMMIT');
});
test('failed audit rolls back the SLA edit and returns no successful save',async()=>{
  mockQuery.mockImplementation(async sql=>{
    if(sql.includes('FOR UPDATE'))return {rows:[CURRENT]};
    if(sql.includes('UPDATE support_sla_targets SET'))return {rows:[CURRENT]};
    if(sql.includes('INSERT INTO business_audit_log'))throw new Error('audit unavailable');
    return {rows:[]};
  });
  const res=responseDouble();
  await controller.setSLATarget(policyRequest({id:CURRENT.id,versionToken:CURRENT.version_token}),res);
  expect(res.status).toHaveBeenCalledWith(500);
  expect(mockQuery.mock.calls.at(-1)[0]).toBe('ROLLBACK');
});
test('malformed version token fails before database read',async()=>{
  const res=responseDouble();
  await controller.setSLATarget(policyRequest({id:CURRENT.id,versionToken:'invalid'}),res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('rejects oversized routing-rule text and non-object payloads', async () => {
  const res = responseDouble();

  await controller.createRoutingRule({
    user: { id: 'manager-1', role: 'manager' },
    params: { businessId: 42 },
    body: {
      ruleName: 'x'.repeat(151),
      ruleType: 'manual',
      condition: ['not', 'an', 'object'],
      action: { assign: 'queue' },
    },
  }, res);

  expect(res.status).toHaveBeenCalledWith(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('rejects invalid statistics windows before database reads', async () => {
  const res = responseDouble();

  await controller.getSupportStatistics({
    user: { id: 'manager-1', role: 'manager' },
    params: { businessId: 42 },
    query: { days: '366' },
  }, res);

  expect(res.status).toHaveBeenCalledWith(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('failed optional break catalog does not hide healthy SLA and routing settings', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 11 }] })
    .mockRejectedValueOnce(new Error('missing optional table'))
    .mockResolvedValueOnce({ rows: [{ id: 22 }] });
  const res = responseDouble();
  await controller.getSupportSettings({user:{id:'manager-1',role:'manager'},params:{businessId:42}},res);
  expect(res.json).toHaveBeenCalledWith({success:true,data:{slaTargets:[{id:11}],breakTypes:null,routingRules:[{id:22}],sectionErrors:{breakTypes:'unavailable'}}});
});

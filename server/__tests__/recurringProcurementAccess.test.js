'use strict';

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/logisticsAuditService', () => ({ logLogisticsAction: jest.fn() }));
jest.mock('../services/permissionsService', () => ({
  getEffectivePermissions: jest.fn(),
}));

const pool = require('../db');
const permissionsService = require('../services/permissionsService');
const service = require('../services/recurringProcurementService');

function mockBusiness({ owner = 'owner-1', memberRole = 'employee', memberId = 7 } = {}) {
  pool.query.mockImplementation(async (sql) => {
    if (sql.includes('FROM businesses b')) {
      return { rows: [{ id: 10, user_id: owner, membership_id: memberId, role: memberRole }] };
    }
    if (sql.includes('FROM sourcing_requests')) return { rows: [{ business_id: 10 }] };
    if (sql.includes('INSERT INTO logistics_recurring_procurement_programs')) {
      return { rows: [{ id: 22, business_id: 10, owner_user_id: 'buyer-1', title: 'Restock' }] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  permissionsService.getEffectivePermissions.mockResolvedValue({ permissions: new Set() });
});

test('business owner can create a business-scoped recurring procurement program', async () => {
  mockBusiness({ owner: 'buyer-1' });
  const row = await service.createProgram({ business_id: 10, sourcing_request_id: 9, title: 'Restock' }, 'buyer-1');
  expect(row).toMatchObject({ business_id: 10, title: 'Restock' });
  expect(pool.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO logistics_recurring_procurement_programs'))).toBe(true);
});

test('employee scope needs a procurement permission and cannot attach a request from another business', async () => {
  mockBusiness({ owner: 'owner-1', memberRole: 'employee' });
  permissionsService.getEffectivePermissions.mockResolvedValue({ permissions: new Set(['products.manage']) });
  await expect(service.createProgram({ business_id: 10, sourcing_request_id: 9, title: 'Restock' }, 'buyer-1'))
    .resolves.toMatchObject({ business_id: 10 });

  pool.query.mockImplementation(async (sql) => {
    if (sql.includes('FROM businesses b')) return { rows: [{ id: 10, user_id: 'owner-1', membership_id: 7, role: 'employee' }] };
    if (sql.includes('FROM sourcing_requests')) return { rows: [{ business_id: 11 }] };
    throw new Error(`Unexpected query: ${sql}`);
  });
  await expect(service.createProgram({ business_id: 10, sourcing_request_id: 9, title: 'Mixed context' }, 'buyer-1'))
    .rejects.toMatchObject({ code: 'reference_mismatch', statusCode: 400 });
});

test('employee without procurement scope is denied even when active in the business', async () => {
  mockBusiness({ owner: 'owner-1', memberRole: 'employee' });
  await expect(service.createProgram({ business_id: 10, title: 'Restock' }, 'buyer-1'))
    .rejects.toMatchObject({ code: 'business_procurement_access_denied', statusCode: 403 });
});

describe('exact scoped program lookup before pagination', () => {
  const owned = [
    { id: 21, business_id: 10, owner_user_id: 'buyer-1', title: 'First program', status:'active' },
    { id: 22, business_id: 10, owner_user_id: 'buyer-1', title: 'Second program', status:'paused' },
  ];
  const forbidden = { id: 99, business_id: 11, owner_user_id:'other-user', title:'Private program' };

  function mockExactLookup() {
    pool.query.mockImplementation(async (sql, params = []) => {
      if (sql.includes('FROM businesses b')) return { rows: [{id:10,user_id:'buyer-1',membership_id:null,role:null}] };
      if (sql.includes('UPDATE logistics_recurring_procurement_programs')) {
        expect(params.at(-1)).toBe('22');
        return { rows: [{ ...owned[1], title: params[0] }] };
      }
      if (sql.includes('FROM logistics_recurring_procurement_programs rp')) {
        const selector = sql.match(/rp\.id = \$(\d+)/);
        const scoped = sql.includes('rp.business_id = ANY');
        const visible = scoped ? owned : [...owned,forbidden];
        if (scoped) {
          expect(params[0]).toBe('buyer-1');
          expect(params[1]).toEqual([10]);
        }
        const filtered = selector ? visible.filter(row => row.id === params[Number(selector[1])-1]) : visible;
        const limit = params.at(-2);
        expect(limit).toBe(1);
        return { rows: filtered.slice(0,limit) };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });
  }

  test('can read the second authorized program, not merely the first list row', async()=>{
    mockExactLookup();
    await expect(service.getProgram('22',{userId:'buyer-1'})).resolves.toMatchObject({id:22,title:'Second program'});
    const [sql,params] = pool.query.mock.calls.find(([sql])=>sql.includes('FROM logistics_recurring_procurement_programs rp'));
    expect(sql).toContain('rp.id = $3');
    expect(sql.indexOf('rp.id = $3')).toBeLessThan(sql.indexOf('LIMIT'));
    expect(params).toEqual(['buyer-1',[10],22,1,0]);
  });

  test('exact identifier does not expand requester scope; admin includeAll is unchanged', async()=>{
    mockExactLookup();
    await expect(service.getProgram('99',{userId:'buyer-1'})).resolves.toBeNull();
    await expect(service.getProgram('99',{userId:'admin-1',includeAll:true})).resolves.toMatchObject({id:99});
    await expect(service.getProgram('999',{userId:'buyer-1'})).resolves.toBeNull();
  });

  test('update resolves second authorized program and keeps reference validation', async()=>{
    mockExactLookup();
    await expect(service.updateProgram('22',{title:'Updated second'},'buyer-1')).resolves.toMatchObject({id:22,title:'Updated second'});
    pool.query.mockClear();
    await expect(service.updateProgram('99',{title:'Unauthorized'},'buyer-1')).resolves.toBeNull();
    expect(pool.query.mock.calls.some(([sql])=>sql.includes('UPDATE logistics_recurring_procurement_programs'))).toBe(false);
  });

  test('malformed, out-of-range and unauthenticated identifiers fail closed without querying', async()=>{
    mockExactLookup();
    for (const id of ['abc','0','-1','01','2147483648','1; DROP TABLE users']) {
      await expect(service.getProgram(id,{userId:'buyer-1'})).resolves.toBeNull();
    }
    await expect(service.getProgram('22')).resolves.toBeNull();
    expect(pool.query).not.toHaveBeenCalled();
  });
});

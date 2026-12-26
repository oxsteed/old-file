'use strict';

jest.mock('../db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../services/logisticsAuditService', () => ({ logLogisticsAction: jest.fn() }));

const pool = require('../db');
const audit = require('../services/logisticsAuditService');
const warehouseService = require('../services/warehouseService');
const warehouseController = require('../controllers/logisticsWarehouseController');

function fakeReceipt(status = 'expected') {
  const queries = [];
  const client = {
    query: jest.fn(async (text, params) => {
      queries.push({ text, params });
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(text)) return { rows: [] };
      if (text.startsWith('SELECT')) return { rows: [{ status }] };
      if (text.startsWith('UPDATE')) {
        return { rows: [{
          id: 42, status: params[0], received_qty: params[1],
          shortage_qty: params[2], damaged_qty: params[3],
        }] };
      }
      throw new Error(`Unexpected synthetic query: ${text}`);
    }),
    release: jest.fn(),
  };
  pool.connect.mockResolvedValue(client);
  return { queries, client };
}

async function http(body) {
  const req = { params: { id: '42' }, body, user: { id: 'fixture-user' } };
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  const next = jest.fn();
  await warehouseController.receiveInventory(req, res, next);
  return { res, next };
}

function expectNoWrite() {
  expect(pool.connect).not.toHaveBeenCalled();
  expect(pool.query).not.toHaveBeenCalled();
  expect(audit.logLogisticsAction).not.toHaveBeenCalled();
}

const invalid = [
  ['negative number', -1],
  ['negative string', '-1'],
  ['fractional number', 1.5],
  ['fractional string', '1.5'],
  ['zero fraction string', '0.0'],
  ['above int32 number', 2147483648],
  ['above int32 string', '2147483648'],
  ['unsafe number', Number.MAX_SAFE_INTEGER + 1],
  ['unsafe string', '9007199254740993'],
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['negative Infinity', -Infinity],
  ['true', true],
  ['false', false],
  ['null', null],
  ['array', []],
  ['single-value array', [1]],
  ['object', { value: 1 }],
  ['empty string', ''],
  ['whitespace', ' '],
  ['trailing newline', '1\n'],
  ['leading space', ' 1'],
  ['trailing space', '1 '],
  ['explicit plus sign', '+1'],
  ['exponent string', '1e2'],
  ['hex string', '0x10'],
  ['mixed text', '12items'],
  ['grouping separator', '1,000'],
];

beforeEach(() => jest.clearAllMocks());

describe.each([
  ['received_qty', 'receivedQty'],
  ['shortage_qty', 'shortageQty'],
  ['damaged_qty', 'damagedQty'],
])('inventory receipt %s validation', (wireField, serviceField) => {
  test.each(invalid)('rejects %s before any controller or service write', async (_label, value) => {
    const body = { received_qty: 5, [wireField]: value };
    const input = { receivedQty: 5, [serviceField]: value, actorUserId: 'fixture-user' };
    // Prove the HTTP entry point rejects without even delegating to the
    // service, and the direct service independently rejects without a DB.
    const spy = jest.spyOn(warehouseService, 'receiveInventory');
    try {
      const { res, next } = await http(body);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({
        status: 400,
        code: 'validation_failed',
        message: expect.stringContaining(wireField),
      }));
      expect(res.json).not.toHaveBeenCalled();
      expect(spy).not.toHaveBeenCalled();
      expectNoWrite();
    } finally {
      spy.mockRestore();
    }
    await expect(warehouseService.receiveInventory('42', input)).rejects.toMatchObject({
      status: 400,
      code: 'validation_failed',
      message: expect.stringContaining(wireField),
    });
    expectNoWrite();
  });
});

test('omitted required received quantity and empty request body are 400 without a write', async () => {
  for (const body of [{}, undefined, null]) {
    const { next, res } = await http(body);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      status: 400, code: 'validation_failed', message: 'received_qty required',
    }));
    expect(res.json).not.toHaveBeenCalled();
  }
  await expect(warehouseService.receiveInventory('42', {})).rejects.toMatchObject({
    status: 400, code: 'validation_failed', message: 'received_qty required',
  });
  expectNoWrite();
});

test.each([
  ['numeric zero with omitted optionals', { received_qty: 0 }, 'receiving', [0, 0, 0]],
  ['string zero and explicit numeric/string optional zero', {
    received_qty: '0', shortage_qty: 0, damaged_qty: '0',
  }, 'receiving', [0, 0, 0]],
  ['mixed exact quantities', {
    received_qty: '007', shortage_qty: 2, damaged_qty: '3',
  }, 'discrepancy', [7, 2, 3]],
  ['each signed INT maximum independently, without an invented total rule', {
    received_qty: 2147483647, shortage_qty: '2147483647', damaged_qty: 2147483647,
  }, 'discrepancy', [2147483647, 2147483647, 2147483647]],
])('accepts %s and writes exact integer values', async (_label, body, status, values) => {
  const { queries } = fakeReceipt();
  const { res, next } = await http({ ...body, storage_location: 'fixture-bin', notes: 'synthetic' });
  expect(next).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith({ success: true, data: {
    id: 42, status, received_qty: values[0], shortage_qty: values[1], damaged_qty: values[2],
  } });
  expect(queries.find(q => q.text.startsWith('UPDATE')).params).toEqual([
    status, ...values, 'fixture-bin', 'fixture-user', 'synthetic', '42',
  ]);
  expect(queries.map(q => q.text)).toContain('COMMIT');
  expect(audit.logLogisticsAction).toHaveBeenCalledWith(
    'inventory_receipt', '42', 'received', { actorUserId: 'fixture-user' },
  );
});

test('direct service normalizes a digit-string zero and omitted quantities without the controller', async () => {
  const { queries } = fakeReceipt();
  await expect(warehouseService.receiveInventory(42, {
    receivedQty: '0', actorUserId: 'fixture-user',
  })).resolves.toMatchObject({ status: 'receiving', received_qty: 0, shortage_qty: 0, damaged_qty: 0 });
  expect(queries.find(q => q.text.startsWith('UPDATE')).params).toEqual([
    'receiving', 0, 0, 0, null, 'fixture-user', null, 42,
  ]);
});

test('valid quantities still cannot receive a closed receipt', async () => {
  const { queries } = fakeReceipt('closed');
  const { res, next } = await http({ received_qty: 0, shortage_qty: 1, damaged_qty: 0 });
  expect(next).toHaveBeenCalledWith(expect.objectContaining({
    status: 409, code: 'invalid_transition',
  }));
  expect(res.json).not.toHaveBeenCalled();
  expect(queries.some(q => q.text.startsWith('UPDATE'))).toBe(false);
  expect(queries.map(q => q.text)).toContain('ROLLBACK');
  expect(audit.logLogisticsAction).not.toHaveBeenCalled();
});

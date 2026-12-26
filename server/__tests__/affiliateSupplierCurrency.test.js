'use strict';

// Isolated supplier read-model regression. No DB connection, financial
// operation or real customer records. The fake pool supplies only fixtures.
const {
  serializeSupplierOrder,
  listSupplierOrders,
  getSupplierOrderDetail,
} = require('../services/affiliateSupplierOrders');

const program = { id: 'program-fixture', program_type: 'custom', helper_id: 'helper-fixture' };
const orderId = '42';
const values = ['USD', 'JPY', 'KWD', null];

function orderRow(currency_code, overrides = {}) {
  return {
    id: orderId, customer_id: 'buyer-fixture', customer_first_name: 'Fixture',
    customer_email: 'private@example.test', total_cents: '999999',
    subtotal_cents: '888888', shipping_cents: '500', discount_cents: '100',
    program_total_cents: '1234', currency_code, status: 'paid',
    item_count: '1', total_quantity: '2', fulfilled_quantity: '0',
    fulfillment_method: 'pickup', shipping_address: { secret: 'fixture' }, ...overrides,
  };
}
const lineRow = {
  id: '7', product_id: 'product-fixture', product_name: 'Fixture product',
  quantity: '2', fulfilled_quantity: '0', status: 'pending',
  unit_price_cents: '617', total_price_cents: '1234',
};
const queryPool = rows => ({
  query: jest.fn().mockImplementation(async () => ({ rows: rows.shift() || [] })),
});

describe('affiliate supplier read DTO uses actual parent order currency', () => {
  test.each(values)('serializes and lists %s without modifying amount or exposing whole-order totals', async currency => {
    const row = orderRow(currency);
    const pool = queryPool([[row], [{ total: 1 }]]);
    const result = await listSupplierOrders(pool, program, { status: 'paid', limit: 7, offset: 3 });
    expect(result).toEqual({ rows: [serializeSupplierOrder(row)], total: 1 });
    expect(result.rows[0]).toMatchObject({ currency_code: currency, program_total_cents: 1234, status: 'paid', total_quantity: 2 });
    expect(result.rows[0]).not.toHaveProperty('customer_id');
    expect(result.rows[0]).not.toHaveProperty('customer_email');
    expect(result.rows[0]).not.toHaveProperty('total_cents');
    expect(result.rows[0]).not.toHaveProperty('subtotal_cents');
    expect(result.rows[0]).not.toHaveProperty('shipping_cents');
    const [[listSql, listParams], [countSql, countParams]] = pool.query.mock.calls;
    expect(listParams).toEqual([program.id, program.program_type, program.helper_id, ['paid'], 7, 3]);
    expect(countParams).toEqual([program.id, program.program_type, program.helper_id, ['paid']]);
    for (const sql of [listSql, countSql]) {
      expect(sql).toContain('ac.affiliate_program_id = $1');
      expect(sql).toContain('oi.affiliate_program_id = $1');
      expect(sql).toContain('oi.affiliate_helper_id = $3');
      expect(sql).toContain('ap.program_type = $2');
      expect(sql).toContain('mo.status = ANY($4::text[])');
    }
  });

  test.each(values)('detail and every attributable line carry %s from the actual order, not any product/commission guess', async currency => {
    const pool = queryPool([[orderRow(currency)], [lineRow], [], [], []]);
    const result = await getSupplierOrderDetail(pool, program, orderId);
    expect(result.order).toMatchObject({ currency_code: currency, program_total_cents: 1234, shipping_address: null });
    expect(result.order).not.toHaveProperty('total_cents');
    expect(result.lines).toEqual([{
      id: '7', product_id: 'product-fixture', product_name: 'Fixture product',
      quantity: 2, fulfilled_quantity: 0, remaining_quantity: 2, status: 'pending',
      unit_price_cents: 617, total_price_cents: 1234, currency_code: currency,
    }]);
    const [[detailSql, detailParams], [lineSql, lineParams], [, commissionParams], [, escalationParams], [, delayParams]] = pool.query.mock.calls;
    expect(detailParams).toEqual([program.id, program.program_type, program.helper_id, orderId, ['paid', 'processing', 'completed']]);
    expect(lineParams).toEqual([program.id, program.program_type, program.helper_id, orderId]);
    for (const params of [commissionParams, escalationParams, delayParams]) expect(params).toEqual([program.id, orderId]);
    expect(detailSql).toContain('mo.id = $4 AND mo.status = ANY($5::text[])');
    for (const sql of [detailSql, lineSql]) {
      expect(sql).toContain('ac.affiliate_program_id = $1');
      expect(sql).toContain('oi.affiliate_program_id = $1');
      expect(sql).toContain('oi.affiliate_helper_id = $3');
      expect(sql).toContain('ap.program_type = $2');
    }
  });

  test('legacy fixture without a currency remains unknown, not USD', async () => {
    const row = orderRow(undefined);
    const pool = queryPool([[row], [lineRow], [], [], []]);
    const result = await getSupplierOrderDetail(pool, program, orderId);
    expect(result.order.currency_code).toBeNull();
    expect(result.lines[0].currency_code).toBeNull();
  });

  test('inaccessible order returns null without fetching any lines or related records', async () => {
    const pool = queryPool([[]]);
    expect(await getSupplierOrderDetail(pool, program, 'foreign-order')).toBeNull();
    expect(pool.query).toHaveBeenCalledTimes(1);
    expect(pool.query.mock.calls[0][1]).toEqual([program.id, program.program_type, program.helper_id, 'foreign-order', ['paid', 'processing', 'completed']]);
  });
});

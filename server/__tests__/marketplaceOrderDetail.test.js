'use strict';

// Buyer-scoped marketplace order detail: the order lookup must be scoped to
// the requesting buyer in SQL, and another buyer's order must be
// indistinguishable from a missing order (same 404).
const { mockQuery, resetMocks } = require('./setup');
const controller = require('../controllers/cartCheckoutController');

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

beforeEach(() => resetMocks());

test('own order returns order, items, and latest payment', async () => {
  const orderRow = { id: 42, customer_id: 7, total_cents: 2500, status: 'paid' };
  // Slice 6f (D-840/D-841): the buyer view also carries the derived
  // fulfillment summary and the open supplier delays; cashback wiring
  // adds the buyer-only Bonus Credit receipt (lots + earn event), so
  // the endpoint now runs six queries in order.
  mockQuery
    .mockResolvedValueOnce({ rows: [orderRow] })
    .mockResolvedValueOnce({ rows: [{ id: 1, product_name: 'Widget', quantity: 2 }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ payment_intent_id: 'pi_1', status: 'succeeded' }] })
    .mockResolvedValueOnce({ rows: [] }) // cashback receipt lots
    .mockResolvedValueOnce({ rows: [] }) // cashback earn event
    .mockResolvedValueOnce({ rows: [] }); // no managed seller suborders
  const res = mockRes();
  await controller.getMarketplaceOrder({ user: { id: 7 }, params: { orderId: '42' } }, res);
  expect(res.json).toHaveBeenCalledWith({
    success: true,
    data: {
      order: orderRow,
      items: [{ id: 1, product_name: 'Widget', quantity: 2 }],
      fulfillment: { status: 'none', fulfilled_quantity: 0, total_quantity: 2 },
      delays: [],
      payment: { payment_intent_id: 'pi_1', status: 'succeeded' },
      cashback: null,
      suborders: [],
    },
  });
  expect(mockQuery).toHaveBeenCalledTimes(7);
  // The receipt lots lookup is scoped to this buyer.
  expect(mockQuery.mock.calls[4][1]).toEqual(['42', 7]);
  const [orderSql, orderArgs] = mockQuery.mock.calls[0];
  expect(orderSql).toMatch(/WHERE id = \$1 AND customer_id = \$2/);
  expect(orderArgs).toEqual(['42', 7]);
});

test('Hub order returns buyer-scoped HTG record without generic payment or supplier evidence', async () => {
  const orderRow={id:42,customer_id:7,total_cents:5125,currency_code:'HTG',hub_marketplace_order_id:'hub-owned',status:'processing'};
  mockQuery.mockResolvedValueOnce({rows:[orderRow]}).mockResolvedValueOnce({rows:[{id:1,product_name:'Soap',quantity:10}]});
  const res=mockRes();await controller.getMarketplaceOrder({user:{id:7},params:{orderId:'42'}},res);
  expect(mockQuery.mock.calls[0][0]).toMatch(/currency_code, hub_marketplace_order_id/);
  expect(mockQuery.mock.calls[0][0]).toMatch(/CASE WHEN hub_marketplace_order_id IS NULL AND NOT EXISTS\(SELECT 1 FROM marketplace_suborders/);
  expect(mockQuery).toHaveBeenCalledTimes(2);
  expect(res.json).toHaveBeenCalledWith({success:true,data:{order:orderRow,items:[{id:1,product_name:'Soap',quantity:10}],fulfillment:null,delays:[],payment:null,cashback:null}});
});

test("another buyer's order returns 404 without revealing it", async () => {
  mockQuery.mockResolvedValueOnce({ rows: [] });
  const res = mockRes();
  await controller.getMarketplaceOrder({ user: { id: 7 }, params: { orderId: '99' } }, res);
  expect(res.status).toHaveBeenCalledWith(404);
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('missing order returns 404', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [] });
  const res = mockRes();
  await controller.getMarketplaceOrder({ user: { id: 7 }, params: { orderId: '12345' } }, res);
  expect(res.status).toHaveBeenCalledWith(404);
});

test('unauthenticated request returns 401 without querying', async () => {
  const res = mockRes();
  await controller.getMarketplaceOrder({ user: null, params: { orderId: '42' } }, res);
  expect(res.status).toHaveBeenCalledWith(401);
  expect(mockQuery).not.toHaveBeenCalled();
});

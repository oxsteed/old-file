'use strict';

// Group 15 audit batch, checkpoint 2 (G15-A5, D-900): the cart delete
// guard — a cart is refused while paid orders reference it, and the
// delete goes through once only refunded/cancelled orders (or none)
// reference it.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. The controller is invoked directly (no HTTP, no capability
// middleware); the route wiring is covered by the shared carts router.
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');

const pool = require('../db');
const { deleteCart } = require('../controllers/shoppingCartsController');

test('cart delete guard DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('cart deletion refuses paid-order references', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let helperId;
  let paidCartId;
  let refundedCartId;
  let emptyCartId;

  function makeRes() {
    const res = {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    return res;
  }

  async function callDelete(cartId) {
    const res = makeRes();
    let nextError = null;
    const next = (err) => { nextError = err; };
    await deleteCart({ user: { id: helperId }, params: { cartId } }, res, next);
    return { res, nextError };
  }

  beforeAll(async () => {
    helperId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'CartGuard', 'helper', true, true)`,
      [helperId, `cartguard-${tag}@example.test`]
    );
    async function makeCart() {
      const { rows: [c] } = await pool.query(
        'INSERT INTO shopping_carts(helper_id) VALUES ($1) RETURNING id',
        [helperId]
      );
      return c.id;
    }
    paidCartId = await makeCart();
    refundedCartId = await makeCart();
    emptyCartId = await makeCart();
    await pool.query(
      `INSERT INTO marketplace_orders(customer_id, cart_id, total_cents, subtotal_cents, status)
       VALUES ($1, $2, 10000, 10000, 'paid')`,
      [helperId, paidCartId]
    );
    await pool.query(
      `INSERT INTO marketplace_orders(customer_id, cart_id, total_cents, subtotal_cents, status)
       VALUES ($1, $2, 10000, 10000, 'refunded')`,
      [helperId, refundedCartId]
    );
  });

  afterAll(async () => {
    await pool.query('DELETE FROM marketplace_orders WHERE cart_id IN ($1, $2, $3)', [paidCartId, refundedCartId, emptyCartId]);
    await pool.query('DELETE FROM shopping_carts WHERE id IN ($1, $2, $3)', [paidCartId, refundedCartId, emptyCartId]);
  });

  test('delete refuses with 409 while a paid order references the cart', async () => {
    const { res, nextError } = await callDelete(paidCartId);
    expect(nextError).toBeTruthy();
    expect(nextError.status || nextError.statusCode).toBe(409);
    expect(nextError.code).toBe('cart_referenced_by_paid_orders');
    const { rows } = await pool.query('SELECT id FROM shopping_carts WHERE id = $1', [paidCartId]);
    expect(rows).toHaveLength(1);
  });

  test('delete goes through when only a refunded order references the cart', async () => {
    const { res, nextError } = await callDelete(refundedCartId);
    expect(nextError).toBeNull();
    expect(res.body).toEqual({ message: 'Cart deleted' });
    const { rows } = await pool.query('SELECT id FROM shopping_carts WHERE id = $1', [refundedCartId]);
    expect(rows).toHaveLength(0);
  });

  test('delete goes through for an unreferenced cart', async () => {
    const { res, nextError } = await callDelete(emptyCartId);
    expect(nextError).toBeNull();
    expect(res.body).toEqual({ message: 'Cart deleted' });
  });
});

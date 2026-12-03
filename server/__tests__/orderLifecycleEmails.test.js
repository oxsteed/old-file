'use strict';

/**
 * Dec 2 audit batch (C7): the order-lifecycle mails were commented out, so
 * the service logged "email queued" while sending nothing — checkout and
 * the payment webhook both call these functions. The sends are restored
 * (with idempotency keys, honest failure returns, escaped interpolations,
 * and no placeholder tracking link).
 */

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/emailService', () => ({ send: jest.fn() }));

const pool = require('../db');
const emailService = require('../services/emailService');
const {
  sendOrderConfirmationEmail,
  sendPaymentReceivedEmail,
  sendOrderShippedEmail,
  sendOrderCancelledEmail,
} = require('../services/orderNotificationService');

const ORDER_ROW = {
  id: 7,
  email: 'buyer@example.invalid',
  first_name: 'Dana & Co',
  created_at: '2026-12-01T10:00:00.000Z',
  subtotal_cents: 4000,
  tax_cents: 320,
  shipping_cents: 500,
  discount_cents: 0,
  total_cents: 4820,
};
const ITEM_ROWS = [
  { name: 'Drill & Saw <Pro>', quantity: 1, total_price_cents: 4000 },
];

beforeEach(() => {
  jest.clearAllMocks();
  emailService.send.mockResolvedValue({ messageId: 'msg-1', provider: 'resend' });
  pool.query.mockImplementation(async (sql) => {
    const q = String(sql);
    if (q.includes('FROM marketplace_order_items')) return { rows: ITEM_ROWS };
    if (q.includes('FROM marketplace_orders')) return { rows: [ORDER_ROW] };
    return { rows: [] };
  });
});

describe('restored order-lifecycle sends', () => {
  test('confirmation sends once, escaped, with an idempotency key', async () => {
    expect(await sendOrderConfirmationEmail(7)).toBe(true);
    expect(emailService.send).toHaveBeenCalledTimes(1);
    const arg = emailService.send.mock.calls[0][0];
    expect(arg.to).toBe('buyer@example.invalid');
    expect(arg.subject).toBe('Order Confirmation #7');
    expect(arg.idempotencyKey).toBe('marketplace-order-confirmation:7');
    // Single-escaped, never raw markup in the body.
    expect(arg.html).toContain('Drill &amp; Saw &lt;Pro&gt;');
    expect(arg.html).toContain('Dana &amp; Co');
    expect(arg.html).not.toContain('Drill & Saw <Pro>');
    expect(arg.html).not.toContain('<script');
  });

  test('payment-received sends with its own idempotency key', async () => {
    expect(await sendPaymentReceivedEmail(7)).toBe(true);
    const arg = emailService.send.mock.calls[0][0];
    expect(arg.subject).toBe('Payment Received - Order #7');
    expect(arg.idempotencyKey).toBe('marketplace-order-payment:7');
    expect(arg.html).toContain('Dana &amp; Co');
  });

  test('shipped renders the tracking number as plain text, never a placeholder link', async () => {
    expect(await sendOrderShippedEmail(7, 'TRACK123', '<script>alert(1)</script>')).toBe(true);
    const arg = emailService.send.mock.calls[0][0];
    expect(arg.subject).toBe('Your Order Has Shipped - Order #7');
    expect(arg.idempotencyKey).toBe('marketplace-order-shipped:7');
    expect(arg.html).toContain('TRACK123');
    expect(arg.html).not.toContain('tracking.example.com');
    expect(arg.html).not.toContain('<script>');
    expect(arg.html).toContain('&lt;script&gt;');
  });

  test('cancelled escapes the reason', async () => {
    expect(await sendOrderCancelledEmail(7, 'Out of stock <b>now</b>')).toBe(true);
    const arg = emailService.send.mock.calls[0][0];
    expect(arg.subject).toBe('Order Cancelled - Order #7');
    expect(arg.html).toContain('Out of stock &lt;b&gt;now&lt;/b&gt;');
    expect(arg.html).not.toContain('<b>now</b>');
  });

  test('unknown order sends nothing and returns false', async () => {
    pool.query.mockResolvedValue({ rows: [] });
    expect(await sendOrderConfirmationEmail(999)).toBe(false);
    expect(emailService.send).not.toHaveBeenCalled();
  });

  test('unconfigured email returns false instead of claiming the mail queued', async () => {
    emailService.send.mockResolvedValue(null);
    expect(await sendOrderConfirmationEmail(7)).toBe(false);
  });

  test('a send throw returns false', async () => {
    emailService.send.mockRejectedValue(new Error('boom'));
    expect(await sendPaymentReceivedEmail(7)).toBe(false);
  });
});

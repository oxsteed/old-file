'use strict';

/**
 * Dec 2 audit batch (C9): the invoice senders' A1 fix — the branded mail
 * is built with renderOxSteedEmail and only its `.html` string is passed
 * to sendEmail — had no test. The body renderer is covered by
 * invoiceEmailLocalization.test.js, but the senders themselves were only
 * exercised behind a mock (businessInvoicePaymentReminderWorker.test.js).
 * These tests call the real senders and pin the html that leaves the
 * service: a branded string, never an object, never `[object Object]`.
 */

const { sendEmail } = require('../utils/email');
const {
  sendBusinessInvoiceEmail,
  sendBusinessInvoicePreDueReminder,
  sendBusinessInvoiceOverdueReminder,
} = require('../utils/businessInvoiceEmail');

const INVOICE = {
  id: 42,
  invoice_number: 'INV-2026-0001',
  public_token: 'tok-abc',
  total: 4820,
  currency_code: 'USD',
  due_date: '2026-12-20',
};

beforeEach(() => {
  jest.clearAllMocks();
  sendEmail.mockResolvedValue({ success: true, id: 'email-1' });
});

function expectBrandedMail(call, { subjectPart, invoicePart }) {
  const arg = call[0];
  expect(arg.to).toBe('buyer@example.invalid');
  expect(arg.subject).toContain(subjectPart);
  // The A1 regression: passing the whole renderOxSteedEmail return value
  // (an object) as `html` would stringify to "[object Object]" in the
  // mail. It must be the rendered string, on the branded layout.
  expect(typeof arg.html).toBe('string');
  expect(arg.html).not.toContain('[object Object]');
  expect(arg.html).toContain('OxSteed');
  expect(arg.html).toContain(invoicePart);
  expect(arg.html).toContain('https://oxsteed.com/invoice/p/tok-abc');
  expect(typeof arg.text).toBe('string');
  expect(arg.text).toContain(invoicePart);
  expect(arg.idempotencyKey).toMatch(/^business-invoice/);
}

describe('invoice senders (Dec 2 C9, A1)', () => {
  test('invoice mail sends branded HTML, not the render result object', async () => {
    const result = await sendBusinessInvoiceEmail({
      invoice: INVOICE,
      recipientEmail: 'buyer@example.invalid',
      issuerName: 'Local Works',
    });
    expect(result).toEqual({ success: true, attempt: 1 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expectBrandedMail(sendEmail.mock.calls[0], {
      subjectPart: 'Invoice INV-2026-0001 from Local Works',
      invoicePart: 'INV-2026-0001',
    });
  });

  test('pre-due reminder sends branded HTML with the day count', async () => {
    await sendBusinessInvoicePreDueReminder({
      invoice: INVOICE,
      recipientEmail: 'buyer@example.invalid',
      issuerName: 'Local Works',
      daysBeforeDue: 3,
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expectBrandedMail(sendEmail.mock.calls[0], {
      subjectPart: 'due in 3 days',
      invoicePart: 'INV-2026-0001',
    });
  });

  test('overdue reminder sends branded HTML', async () => {
    await sendBusinessInvoiceOverdueReminder({
      invoice: INVOICE,
      recipientEmail: 'buyer@example.invalid',
      issuerName: 'Local Works',
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expectBrandedMail(sendEmail.mock.calls[0], {
      subjectPart: 'Invoice INV-2026-0001',
      invoicePart: 'INV-2026-0001',
    });
  });
});

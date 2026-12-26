'use strict';

const { mockQuery, resetMocks } = require('./setup');
const { listUserInvoices, decorateInvoiceRow } = require('../services/userInvoicesService');

beforeEach(() => resetMocks());

describe('userInvoicesService', () => {
  test('decorateInvoiceRow builds tool rental deep link', () => {
    const row = decorateInvoiceRow({
      source_id: 42,
      invoice_kind: 'tool_rental',
      invoice_number: 'INV-1',
      created_at: new Date().toISOString(),
      counterparty_name: 'Drill',
      perspective: 'received',
    });
    expect(row.id).toBe('tr-42');
    expect(row.detail_href).toBe('/tool-rentals?rentalInvoiceId=42');
  });

  test('listUserInvoices merges business and tool rental received rows', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ source_id: 1, invoice_kind: 'business', status: 'sent', created_at: '2026-01-02' }] })
      .mockResolvedValueOnce({ rows: [{ source_id: 9, invoice_kind: 'tool_rental', status: 'sent', created_at: '2026-01-03' }] });

    const { invoices, total } = await listUserInvoices({
      userId: 'user-1',
      userEmail: 'payer@example.com',
      view: 'received',
      limit: 10,
      offset: 0,
    });

    expect(total).toBe(2);
    expect(invoices.map((i) => i.invoice_kind).sort()).toEqual(['business', 'tool_rental']);
  });
});

describe('stored invoice currency projections', () => {
  const account = { userId: 'user-1', userEmail: 'payer@example.com', businessIds: [67], role: 'customer' };
  test('every authorized list lane selects its own stored currency without changing amounts or filters', async () => {
    const rows = [
      { source_id: 1, invoice_kind: 'business', currency_code: 'USD', total: '25.00', amount_cents: '2500' },
      { source_id: 2, invoice_kind: 'business', currency_code: 'JPY', total: '2400.00', amount_cents: '240000' },
      { source_id: 3, invoice_kind: 'tool_rental', currency_code: null, total: '8.50', amount_cents: '850' },
      { source_id: 4, invoice_kind: 'business', currency_code: 'KWD', total: '9.12', amount_cents: '912' },
      { source_id: 5, invoice_kind: 'tool_rental', currency_code: 'JPY', total: '800.00', amount_cents: '80000' },
    ].map(row => ({ ...row, status: 'sent', created_at: '2026-01-01' }));
    rows.forEach(row => mockQuery.mockResolvedValueOnce({ rows: [row] }));
    const result = await listUserInvoices({ ...account, view: 'all' });
    expect(result.total).toBe(5);
    expect(result.invoices).toEqual(rows.map(row => expect.objectContaining(row)));
    const calls = mockQuery.mock.calls;
    expect(calls).toHaveLength(5);
    for (const index of [0, 1, 3]) {
      expect(calls[index][0]).toMatch(/bi\.currency_code,/);
      expect(calls[index][0]).toMatch(/ROUND\(bi\.total \* 100\)::bigint AS amount_cents/);
    }
    for (const index of [2, 4]) {
      expect(calls[index][0]).toMatch(/tri\.currency AS currency_code/);
      expect(calls[index][0]).toMatch(/ROUND\(tri\.total_amount \* 100\)::bigint AS amount_cents/);
    }
    expect(calls[0]).toEqual([expect.stringMatching(/WHERE bi\.user_id = \$1/), ['user-1']]);
    expect(calls[1]).toEqual([expect.stringMatching(/WHERE bi\.business_id = ANY\(\$1::bigint\[\]\)/), [[67]]]);
    expect(calls[2]).toEqual([expect.stringMatching(/WHERE tri\.owner_id = \$1/), ['user-1']]);
    expect(calls[3]).toEqual([expect.stringMatching(/WHERE LOWER\(TRIM\(bi\.client_email\)\) = LOWER\(TRIM\(\$2\)\)/), ['user-1', 'payer@example.com']]);
    expect(calls[4]).toEqual([expect.stringMatching(/WHERE tri\.customer_id = \$1/), ['user-1']]);
  });

  const { getUserInvoiceById } = require('../services/userInvoicesService');
  test.each(['USD', 'JPY', 'KWD'])('business detail returns %s and unchanged accounting amount', async currency => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 8, currency_code: currency, total: '12.34', amount_cents: '1234', amount_paid: '0.00', perspective: 'received', public_token: 'private' }] });
    const invoice = await getUserInvoiceById({ ...account, compositeId: '8' });
    expect(invoice).toMatchObject({ id: '8', currency_code: currency, total: '12.34', amount_cents: '1234', amount_paid: '0.00', public_token_on_file: true });
    expect(invoice).not.toHaveProperty('public_token');
    expect(mockQuery.mock.calls[0][1]).toEqual(['8', false, 'user-1', 'payer@example.com', [67]]);
    expect(mockQuery.mock.calls[0][0]).toMatch(/bi\.business_id = ANY\(\$5::bigint\[\]\)/);
  });
  test.each([null, 'JPY', 'KWD'])('rental detail returns stored %s without guessing or changing legacy cents', async currency => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 8, currency, total_amount: '12.34', status: 'payment_confirmed', perspective: 'received' }] });
    const invoice = await getUserInvoiceById({ ...account, compositeId: 'tr-8' });
    expect(invoice).toMatchObject({ id: 'tr-8', currency_code: currency, total: '12.34', amount_cents: 1234, amount_paid: '12.34' });
    expect(mockQuery.mock.calls[0]).toEqual([expect.stringMatching(/AND \(\$3 OR tri\.owner_id = \$2 OR tri\.customer_id = \$2\)/), ['8', 'user-1', false]]);
  });
  test.each(['8', 'tr-8'])('a foreign invoice still returns no DTO (%s)', async compositeId => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    expect(await getUserInvoiceById({ ...account, compositeId, businessIds: [] })).toBeNull();
  });
});

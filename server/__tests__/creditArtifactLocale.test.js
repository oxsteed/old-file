'use strict';

// Email-audit batch C8 (D-1023, P2-5): server-generated Credit artifacts are
// localized from the Accept-Language header the app client already sends.
// Pure-function pins, no DB.
const { mockQuery, resetMocks } = require('./setup');
const credit = require('../services/oxsteedCreditService');

beforeEach(() => {
  resetMocks();
});

function fakeStatement() {
  return {
    transactions: [
      {
        postedAt: '2026-11-01T00:00:00.000Z',
        id: 'tx-1',
        transactionType: 'load',
        description: 'Top-up',
        restaurantName: '',
        orderId: '',
        direction: 'in',
        amountCents: 1000,
        currencyCode: 'USD',
        balanceAfterCents: 1000,
        referenceType: '',
        referenceId: '',
      },
    ],
  };
}

describe('credit artifact locales', () => {
  test('creditLocaleFromHeader resolves the five shipped locales and falls back to en', () => {
    expect(credit.creditLocaleFromHeader('es-ES,es;q=0.9')).toBe('es');
    expect(credit.creditLocaleFromHeader('fr-FR')).toBe('fr');
    expect(credit.creditLocaleFromHeader('ht')).toBe('ht');
    expect(credit.creditLocaleFromHeader('ar-EG,ar;q=0.8')).toBe('ar');
    expect(credit.creditLocaleFromHeader('de-DE,de;q=0.9')).toBe('en');
    expect(credit.creditLocaleFromHeader(null)).toBe('en');
    expect(credit.creditLocaleFromHeader('')).toBe('en');
  });

  test('account letter renders in the caller locale, with a localized Issued date', () => {
    const details = {
      accountHolderName: 'Test User',
      accountNumber: '8123456789',
      memberCode: '12345678',
      currencyCode: 'USD',
    };
    const issuedAt = '2026-11-30T12:00:00.000Z';
    const es = credit.buildAccountLetterLines(details, issuedAt, 'es');
    expect(es[0]).toBe('OxSteed Credit — Carta de cuenta');
    expect(es[2]).toBe('Titular de la cuenta: Test User');
    expect(es[3]).toBe('Número de cuenta: 8123456789');
    expect(es[4]).toBe('Código de miembro de OxSteed: 12345678');
    expect(es[5]).toBe('Moneda: USD');
    expect(es[6]).toMatch(/^Emitida: /);
    expect(es[6]).not.toContain('2026-11-30');
    const fr = credit.buildAccountLetterLines(details, issuedAt, 'fr');
    expect(fr[0]).toBe('OxSteed Credit — Lettre de compte');
    const fallback = credit.buildAccountLetterLines(details, issuedAt, 'de');
    expect(fallback[0]).toBe('OxSteed Credit — Account Letter');
  });

  test('statement CSV headers are localized per locale', () => {
    const en = credit.customerCreditStatementCsv(fakeStatement());
    expect(en.split('\r\n')[0]).toContain('Transaction ID');
    const es = credit.customerCreditStatementCsv(fakeStatement(), { locale: 'es' });
    expect(es.split('\r\n')[0]).toContain('Fecha');
    expect(es.split('\r\n')[0]).toContain('ID de transacción');
    const ar = credit.customerCreditStatementCsv(fakeStatement(), { locale: 'ar' });
    expect(ar.split('\r\n')[0]).toContain('التاريخ');
    const de = credit.customerCreditStatementCsv(fakeStatement(), { locale: 'de' });
    expect(de.split('\r\n')[0]).toContain('Transaction ID');
  });
});

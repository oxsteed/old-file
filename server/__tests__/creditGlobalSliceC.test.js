'use strict';

/**
 * Global capabilities batch, slice C (D-1594..D-1603): per-country payout
 * destinations. Pure unit tests: no Stripe keys, no live database.
 *
 * Covers the format table (IBAN / sort code / transit / BSB / the other
 * Stripe payout formats), the fail-closed unsupported country and
 * currency-mismatch errors, and the destination input validation that
 * calls them. Cooling/cooldown enforcement after these changes is
 * covered by the DB companion (creditGlobalSliceC.db.test.js) and the
 * existing cash-out lifecycle suite.
 */

const formats = require('../services/creditPayoutDestinationFormats');
const destinations = require('../services/creditPayoutDestinationService');

const BASE = {
  holderName: 'Jean Baptiste',
  bankName: 'Banque Test',
  verificationMethod: 'micro_deposit',
};

function validInput(overrides = {}) {
  return { ...BASE, countryCode: 'HT', currencyCode: 'HTG', bankCode: 'BT01', accountNumber: 'HT1234567890', ...overrides };
}

describe('D-1594 per-country payout-destination formats', () => {
  test('the supported set covers the Stripe payout formats plus HT, and nothing else is claimed', () => {
    for (const country of ['DE', 'FR', 'GB', 'CA', 'AU', 'US', 'NZ', 'JP', 'IN', 'BR', 'MX', 'SG', 'HK', 'HT', 'CH', 'NO', 'SE', 'PL']) {
      expect(formats.SUPPORTED_DESTINATION_COUNTRIES).toContain(country);
    }
    for (const country of ['KR', 'EC', 'DO', 'NG', 'EG', 'IL', 'ZA', 'TH', 'VN', 'CL']) {
      expect(formats.SUPPORTED_DESTINATION_COUNTRIES).not.toContain(country);
    }
    expect(formats.destinationFormatFor('DE').format).toBe('iban');
    expect(formats.destinationFormatFor('GB').format).toBe('gb_sort_code');
    expect(formats.destinationFormatFor('KR')).toBeNull();
  });

  test('SEPA IBANs validate by country length and mod-97, with spaces tolerated', () => {
    expect(formats.isValidIban('DE89 3704 0044 0532 0130 00', 'DE')).toBe(true);
    expect(formats.isValidIban('FR1420041010050500013M02606', 'FR')).toBe(true);
    expect(formats.isValidIban('NL91ABNA0417164300', 'NL')).toBe(true);
    expect(formats.isValidIban('CH9300762011623852957', 'CH')).toBe(true);
    // Bad check digits, wrong length, and an IBAN from another country.
    expect(formats.isValidIban('DE89370400440532013001', 'DE')).toBe(false);
    expect(formats.isValidIban('DE8937040044053201300', 'DE')).toBe(false);
    expect(formats.isValidIban('FR1420041010050500013M02606', 'DE')).toBe(false);
    expect(formats.isValidIban('DE8937040044053201300X', 'DE')).toBe(false);
  });

  test('US routing numbers need 9 digits and a passing ABA checksum', () => {
    expect(formats.isValidAbaRouting('021000021')).toBe(true);
    expect(formats.isValidAbaRouting('026009593')).toBe(true);
    // 9 digits but a failing checksum (Stripe's own docs example).
    expect(formats.isValidAbaRouting('111000000')).toBe(false);
    expect(formats.isValidAbaRouting('02100002')).toBe(false);
    expect(formats.isValidAbaRouting('02100002A')).toBe(false);
  });

  test('MX CLABE needs 18 digits and a passing check digit', () => {
    expect(formats.isValidClabe('002123456789012343')).toBe(true);
    expect(formats.isValidClabe('002123456789012344')).toBe(false);
    expect(formats.isValidClabe('00212345678901234')).toBe(false);
  });

  test('validateDestinationDetails accepts every specified format', () => {
    const cases = [
      { countryCode: 'DE', currencyCode: 'EUR', bankCode: null, accountNumber: 'DE89 3704 0044 0532 0130 00' },
      { countryCode: 'DE', currencyCode: 'EUR', bankCode: 'DEUTDEFF', accountNumber: 'DE89370400440532013000' },
      { countryCode: 'FR', currencyCode: 'EUR', bankCode: null, accountNumber: 'FR1420041010050500013M02606' },
      { countryCode: 'GB', currencyCode: 'GBP', bankCode: '108800', accountNumber: '00012345' },
      { countryCode: 'CA', currencyCode: 'CAD', bankCode: '00312345', accountNumber: '1234567' },
      { countryCode: 'AU', currencyCode: 'AUD', bankCode: '123456', accountNumber: '12345678' },
      { countryCode: 'NZ', currencyCode: 'NZD', bankCode: '123456', accountNumber: '123456701' },
      { countryCode: 'JP', currencyCode: 'JPY', bankCode: '0001001', accountNumber: '1234567' },
      { countryCode: 'IN', currencyCode: 'INR', bankCode: 'SBIN0001234', accountNumber: '12345678901' },
      { countryCode: 'BR', currencyCode: 'BRL', bankCode: '0011234', accountNumber: '12345678' },
      { countryCode: 'MX', currencyCode: 'MXN', bankCode: null, accountNumber: '002123456789012343' },
      { countryCode: 'SG', currencyCode: 'SGD', bankCode: '1234123', accountNumber: '123456789012' },
      { countryCode: 'HK', currencyCode: 'HKD', bankCode: '123456', accountNumber: '123456789' },
      { countryCode: 'US', currencyCode: 'USD', bankCode: '021000021', accountNumber: '123456789' },
      { countryCode: 'HT', currencyCode: 'HTG', bankCode: 'BT01', accountNumber: 'HT1234567890' },
    ];
    for (const input of cases) {
      const out = formats.validateDestinationDetails(input);
      expect(out.errors).toEqual({});
      expect(out.accountNumber).toBeTruthy();
    }
    // Normalization: IBAN spaces stripped, GB sort code kept as typed.
    expect(formats.validateDestinationDetails({
      countryCode: 'DE', currencyCode: 'EUR', bankCode: null, accountNumber: 'DE89 3704 0044 0532 0130 00',
    }).accountNumber).toBe('DE89370400440532013000');
  });

  test('a number that does not fit its country format is a field error', () => {
    const cases = [
      // IBAN with a bad check digit.
      { countryCode: 'DE', currencyCode: 'EUR', bankCode: null, accountNumber: 'DE89370400440532013001', field: 'account_number' },
      // GB account number too short; sort code too short.
      { countryCode: 'GB', currencyCode: 'GBP', bankCode: '108800', accountNumber: '1234567', field: 'account_number' },
      { countryCode: 'GB', currencyCode: 'GBP', bankCode: '10880', accountNumber: '00012345', field: 'bank_code' },
      // CA transit/institution must be 8 digits together.
      { countryCode: 'CA', currencyCode: 'CAD', bankCode: '0031234', accountNumber: '1234567', field: 'bank_code' },
      { countryCode: 'CA', currencyCode: 'CAD', bankCode: '00312345', accountNumber: '12345', field: 'account_number' },
      // AU BSB too short.
      { countryCode: 'AU', currencyCode: 'AUD', bankCode: '12345', accountNumber: '12345678', field: 'bank_code' },
      // US routing with a failing checksum; US account with letters.
      { countryCode: 'US', currencyCode: 'USD', bankCode: '111000000', accountNumber: '123456789', field: 'bank_code' },
      { countryCode: 'US', currencyCode: 'USD', bankCode: '021000021', accountNumber: 'ABC123', field: 'account_number' },
      // MX CLABE with a bad check digit; a bank code has nowhere to go.
      { countryCode: 'MX', currencyCode: 'MXN', bankCode: null, accountNumber: '002123456789012344', field: 'account_number' },
      { countryCode: 'MX', currencyCode: 'MXN', bankCode: '002123', accountNumber: '002123456789012343', field: 'bank_code' },
      // IN IFSC shape; JP branch code too short.
      { countryCode: 'IN', currencyCode: 'INR', bankCode: 'SBIN001234', accountNumber: '12345678901', field: 'bank_code' },
      { countryCode: 'JP', currencyCode: 'JPY', bankCode: '000100', accountNumber: '1234567', field: 'bank_code' },
      // IBAN with a non-BIC bank code.
      { countryCode: 'DE', currencyCode: 'EUR', bankCode: 'NOTABIC!', accountNumber: 'DE89370400440532013000', field: 'bank_code' },
    ];
    for (const { field, ...input } of cases) {
      const out = formats.validateDestinationDetails(input);
      expect(out.errors[field]).toBeDefined();
    }
  });
});

describe('D-1595 fail-closed destinations: unsupported country, wrong currency', () => {
  test('a country with no payout format fails closed, never silently US', () => {
    for (const country of ['KR', 'EC', 'DO', 'NG', 'EG', 'CL']) {
      expect(() => formats.validateDestinationDetails({
        countryCode: country, currencyCode: 'USD', bankCode: null, accountNumber: '1234567890',
      })).toThrow(expect.objectContaining({ code: 'credit_payout_destination_unsupported' }));
    }
  });

  test('the currency must be the destination country currency, never a USD default', () => {
    const valid = {
      DE: { bankCode: null, accountNumber: 'DE89370400440532013000' },
      GB: { bankCode: '108800', accountNumber: '00012345' },
      US: { bankCode: '021000021', accountNumber: '123456789' },
      HT: { bankCode: 'BT01', accountNumber: 'HT1234567890' },
      JP: { bankCode: '0001001', accountNumber: '1234567' },
    };
    for (const [country, wrong, right] of [['DE', 'USD', 'EUR'], ['GB', 'EUR', 'GBP'], ['US', 'EUR', 'USD'], ['HT', 'USD', 'HTG'], ['JP', 'USD', 'JPY']]) {
      expect(() => formats.validateDestinationDetails({
        countryCode: country, currencyCode: wrong, bankCode: null, accountNumber: '1234567890',
      })).toThrow(expect.objectContaining({ code: 'credit_payout_destination_currency_mismatch' }));
      expect(formats.validateDestinationDetails({
        countryCode: country, currencyCode: right, ...valid[country],
      }).errors).toEqual({});
    }
  });

  test('validateInput surfaces the new codes and keeps the old field errors', () => {
    expect(() => destinations.validateInput(validInput({ countryCode: 'KR', currencyCode: 'KRW' })))
      .toThrow(expect.objectContaining({ code: 'credit_payout_destination_unsupported' }));
    expect(() => destinations.validateInput(validInput({ countryCode: 'DE', currencyCode: 'USD', accountNumber: 'DE89370400440532013000' })))
      .toThrow(expect.objectContaining({ code: 'credit_payout_destination_currency_mismatch' }));
    expect(() => destinations.validateInput(validInput({ countryCode: 'DE', currencyCode: 'EUR', accountNumber: 'DE89370400440532013001' })))
      .toThrow(expect.objectContaining({ code: 'validation_failed' }));
    expect(() => destinations.validateInput(validInput({ countryCode: 'U' })))
      .toThrow(expect.objectContaining({ code: 'validation_failed' }));
    expect(() => destinations.validateInput(validInput({ holderName: 'J' })))
      .toThrow(expect.objectContaining({ code: 'validation_failed' }));
    const ok = destinations.validateInput(validInput({
      countryCode: 'DE', currencyCode: 'EUR', bankCode: null, accountNumber: 'DE89 3704 0044 0532 0130 00',
    }));
    expect(ok.accountNumber).toBe('DE89370400440532013000');
    expect(ok.bankCode).toBeNull();
    expect(ok.currencyCode).toBe('EUR');
  });
});

describe('D-1596 error copy exists in all five locales', () => {
  const fs = require('fs');
  const path = require('path');
  const codes = ['credit_payout_destination_unsupported', 'credit_payout_destination_currency_mismatch'];
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    test(`${lang} has both codes in creditPay.errors and paymentRail.reasons`, () => {
      const credit = JSON.parse(fs.readFileSync(path.join(__dirname, `../../client/src/i18n/locales/${lang}/credit.json`), 'utf8'));
      const common = JSON.parse(fs.readFileSync(path.join(__dirname, `../../client/src/i18n/locales/${lang}/common.json`), 'utf8'));
      for (const code of codes) {
        expect(typeof credit.creditPay.errors[code]).toBe('string');
        expect(credit.creditPay.errors[code].length).toBeGreaterThan(10);
        expect(typeof common.paymentRail.reasons[code]).toBe('string');
        expect(common.paymentRail.reasons[code].length).toBeGreaterThan(10);
      }
    });
  }

  test('both codes are registered in creditPayErrors.js', () => {
    // The client module is ESM; read it as text instead of requiring it
    // from this CommonJS suite.
    const source = fs.readFileSync(path.join(__dirname, '../../client/src/lib/creditPayErrors.js'), 'utf8');
    for (const code of codes) expect(source).toContain(`'${code}'`);
  });
});

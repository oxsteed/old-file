import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkoutCurrencyError, checkoutErrorMessage } from '../src/utils/checkoutErrors.js';

test('maps flat and nested unsupported currency codes before server strings', () => {
  for (const locale of ['en','es','fr','ht','ar']) {
    const legacy = JSON.parse(readFileSync(new URL(`../src/locales/${locale}.json`, import.meta.url)));
    const common = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}/common.json`, import.meta.url)));
    const message = legacy.checkout.currencyUnsupported;
    assert.ok(message.includes('USD'));
    assert.equal(message, common.checkout.currencyUnsupported);
    assert.equal(legacy.productExplore.nonUsdDraftOnly, common.productExplore.nonUsdDraftOnly);
    const t = key => legacy.checkout[key.split('.')[1]];
    for (const data of [{ code:'checkout_currency_unsupported',error:'English server message' },{ error:{ code:'checkout_currency_unsupported',message:'English server message'} }]) {
      assert.equal(checkoutCurrencyError({response:{data}},t), message);
      assert.equal(checkoutErrorMessage({response:{data}},t,'fallback'), message);
    }
  }
});
test('unrelated refusal and malformed errors preserve safe string messages', () => {
  const t = () => { throw new Error('unrelated errors never use currency message'); };
  for (const [data, expected] of [[{error:'Original error'},'Original error'],[{error:{message:'Nested error'}},'Nested error'],[{error:{unexpected:'shape'},message:{bad:1}},'fallback']]) {
    assert.equal(checkoutCurrencyError({response:{data}},t),null);
    assert.equal(checkoutErrorMessage({response:{data}},t,'fallback'),expected);
  }
});

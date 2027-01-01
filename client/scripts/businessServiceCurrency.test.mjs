import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {BUSINESS_SERVICE_CENT_CURRENCIES,businessServiceCurrency,businessServicePrice} from '../src/lib/businessServiceMoney.js';
const require=createRequire(import.meta.url);
const {PLATFORM_CURRENCY_MINOR_UNITS}=require('../../server/utils/platformCurrencies');
test('booking service currency exactly matches the authoritative two-decimal platform registry',()=>{
  assert.deepEqual([...BUSINESS_SERVICE_CENT_CURRENCIES].sort(),Object.entries(PLATFORM_CURRENCY_MINOR_UNITS).filter(([,scale])=>scale===2).map(([code])=>code).sort());
});
test('HTG and EUR amount keep their source currency; missing, JPY and KWD never become USD',()=>{
  assert.deepEqual(businessServicePrice({currency_code:'HTG',base_price_cents:1250}),{currency:'HTG',amountMinor:1250});
  assert.deepEqual(businessServicePrice({currency_code:'EUR',base_price_cents:'2100'}),{currency:'EUR',amountMinor:2100});
  for(const currency_code of [null,undefined,'JPY','KWD','ZZZ'])assert.equal(businessServicePrice({currency_code,base_price_cents:1200}),null);
  assert.equal(businessServicePrice({currency_code:null,currency:'USD',base_price_cents:100}),null);
  assert.equal(businessServiceCurrency(''),null);
});

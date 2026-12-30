import test from 'node:test';
import assert from 'node:assert/strict';
import { bidPrice, bidPriceLabel } from '../src/utils/bidMoney.mjs';
test('offer money explicitly reflects minor-unit currency rather than hundredths', () => {
  for (const [currency_code, amount_cents, amount, label] of [['JPY',1200,'1200','¥1,200'],['KWD',12650,'12.650','KWD 12.650'],['EUR',1265,'12.65','€12.65']]) {
    assert.deepEqual(bidPrice({currency_code,amount_cents,amount}),{currency:currency_code,amount:amount_cents});
    assert.equal(bidPriceLabel({currency_code,amount_cents,amount},'en-US'),label);
    assert.equal(bidPriceLabel({currency_code,amount},'en-US'),label);
  }
  assert.equal(bidPrice({currency_code:'USD',amount_cents:null}),null);
  assert.equal(bidPrice({amount_cents:1265}),null);
});

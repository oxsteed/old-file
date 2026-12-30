import { test } from 'node:test';
import assert from 'node:assert/strict';
import {parseDisputeAmount} from '../src/utils/disputeAmount.mjs';
test('refund input is exact, positive, locale-specific and currency-specific',()=>{
  assert.equal(parseDisputeAmount('12,50','EUR','fr'),1250);
  assert.equal(parseDisputeAmount('12.50','USD','en'),1250);
  assert.equal(parseDisputeAmount('١٢٫٥٠','USD','ar'),1250);
  assert.equal(parseDisputeAmount('1200','JPY','en'),1200);
  assert.equal(parseDisputeAmount('12.650','KWD','en'),12650);
  for(const text of ['12,50','-12.50','12.501','1,200.00','12.',''])assert.equal(parseDisputeAmount(text,'USD','en'),null,text);
  assert.equal(parseDisputeAmount('12.0','JPY','en'),null);
});

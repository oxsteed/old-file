import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDirectCents,normalizedCatalogOffset,supportsDirectCreditCurrency } from './directCustomerExperience.js';

test('Direct cents are presented precisely without inventing amount or currency',()=>{
  assert.equal(formatDirectCents(10099,'USD','en-US'),'$100.99');
  assert.equal(formatDirectCents(12345,'CAD','en-US'),'CA$123.45');
  assert.equal(formatDirectCents(0,'USD','en-US'),'$0.00');
  assert.equal(formatDirectCents(2147483647,'USD','en-US'),'$21,474,836.47');
  for(const amount of [null,undefined,'',NaN,Infinity,1.5])assert.equal(formatDirectCents(amount,'USD','en-US'),'—');
  for(const currency of [null,undefined,'','US1'])assert.equal(formatDirectCents(100,currency,'en-US'),'—');
});

test('catalog offsets are normalized to server integer bounds',()=>{
  for(const value of [undefined,null,'','abc','-1','1.5','100001','1e3','9007199254740992'])assert.equal(normalizedCatalogOffset(value),0);
  assert.equal(normalizedCatalogOffset('24'),24);
  assert.equal(normalizedCatalogOffset('100000'),100000);
});

test('Direct Credit preserves the existing cents contract: only registered two-decimal currencies',()=>{
  for(const currency of ['USD','CAD','EUR','HTG'])assert.equal(supportsDirectCreditCurrency(currency),true);
  for(const currency of [null,undefined,'','usd','ZZZ','JPY','KWD','BHD'])assert.equal(supportsDirectCreditCurrency(currency),false);
});

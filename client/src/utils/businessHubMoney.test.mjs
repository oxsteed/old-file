import assert from 'node:assert/strict';
import test from 'node:test';
import {formatHubMinor,formatHubMajor} from './businessHubMoney.js';
test('Credit minor-unit and invoice major-unit display preserve actual currency and precision',()=>{
  assert.equal(formatHubMinor('1234','JPY','en-US'),'¥1,234');
  assert.match(formatHubMinor(4567,'KWD','en-US'),/KWD\s4\.567/);
  assert.equal(formatHubMinor(1234,'USD','en-US'),'$12.34');
  assert.equal(formatHubMajor('1234.00','JPY','en-US'),'¥1,234');
  assert.match(formatHubMajor('4.567','KWD','en-US'),/KWD\s4\.567/);
  assert.equal(formatHubMajor('0.00','USD','en-US'),'$0.00');
});
test('No guessed currency, malformed amount, excessive precision, or unsafe integer',()=>{
  for(const v of [null,undefined,'','12oops','1.5','9007199254740992'])assert.equal(formatHubMinor(v,'USD','en-US'),null);
  for(const v of [null,undefined,'','ZZZ'])assert.equal(formatHubMinor(100,v,'en-US'),null);
  for(const v of [null,'12oops','12.345','1e3'])assert.equal(formatHubMajor(v,'USD','en-US'),null);
  assert.equal(formatHubMajor('1234.01','JPY','en-US'),null);
});

test('verified platform-only Credit denominations use explicit authoritative units; no stale default',()=>{
  assert.match(formatHubMinor(1234,'AED','en-US',2),/AED\s12\.34/);
  assert.match(formatHubMinor(1234,'IQD','en-US',3),/IQD\s1\.234/);
  assert.match(formatHubMinor(1234,'VUV','en-US',0),/VUV\s1,234/);
  assert.match(formatHubMajor('4.56','IQD','en-US',3),/IQD\s4\.560/);
  assert.equal(formatHubMinor(1234,'IQD','en-US'),null);
  assert.equal(formatHubMinor(1234,'JPY','en-US',2),null);
  assert.equal(formatHubMinor(1234,'USD','en-US',null),null);
  assert.equal(formatHubMinor(1234,'ZZZ','en-US',2),null);
});

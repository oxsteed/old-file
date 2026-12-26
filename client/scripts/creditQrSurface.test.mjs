import test from 'node:test';
import assert from 'node:assert/strict';
import { exactMajorToMinor,exactMinorMoney,currencyUnits } from '../src/pages/creditQrSurface.js';

test('station and receiving amount input uses exact server currency precision',()=>{
 for(const [raw,cur,expected] of [['6.29','USD',629],['0.29','USD',29],['1,05','HTG',105],['1005','JPY',1005],['1.005','KWD',1005],['1.005','IQD',1005],['8','ISK',8],['.01','USD',1]])assert.equal(exactMajorToMinor(raw,cur),expected);
 for(const [raw,cur] of [['6.001','USD'],['1.0051','KWD'],['1.5','JPY'],['0.01','ISK'],['0','USD'],['-1','USD'],['1abc','USD'],['1e3','USD'],['0x10','USD'],['1,234,56','USD'],['1',''],['9999999999999999999999','USD'],[true,'USD']])assert.equal(exactMajorToMinor(raw,cur),null,JSON.stringify([raw,cur]));
 assert.equal(currencyUnits('IQD'),3);
 assert.equal(currencyUnits('JPY'),0);
 assert.equal(currencyUnits('HTG'),2);
});

test('unknown amount does not turn into false zero; large stored minor amount is exact',()=>{
 assert.equal(exactMinorMoney(null,'USD'),'—');
 assert.equal(exactMinorMoney(0,null),'—');
 assert.equal(exactMinorMoney('','USD'),'—');
 assert.match(exactMinorMoney(0,'USD'),/0\.00/);
 assert.match(exactMinorMoney('900719925474099301','USD'),/9,007,199,254,740,993\.01/);
 assert.match(exactMinorMoney('1005','KWD'),/1\.005/);
 assert.match(exactMinorMoney('1005','JPY'),/1,005/);
});

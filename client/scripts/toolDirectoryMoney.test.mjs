import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const result=await build({entryPoints:['src/components/toolDirectory/listedRentalMoney.js'],absWorkingDir:new URL('..',import.meta.url).pathname,bundle:true,write:false,platform:'node',format:'cjs'});
const mod={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url));
const {actualRentalAmount,listedRentalMoney,rentalEstimate,knownRentalCurrency}=mod.exports;
test('tool rental display retains exact stored rates and never guesses missing amounts or currency',()=>{
 assert.equal(actualRentalAmount(null),false);assert.equal(actualRentalAmount(''),false);assert.equal(actualRentalAmount('abc'),false);
 assert.equal(actualRentalAmount(0),true);
 assert.match(listedRentalMoney('123.45','CAD','en-US'),/123\.45/);
 assert.match(listedRentalMoney('1234','JPY','en-US'),/1,234/);
 assert.match(listedRentalMoney('1.234','KWD','en-US'),/1\.234/);
 assert.equal(listedRentalMoney(null,'USD','en-US','unknown'),'unknown');
 assert.match(listedRentalMoney('12.50',null,'en-US','unknown','currency not listed'),/^12\.50? · currency not listed$|^12\.5 · currency not listed$/);
 assert.equal(knownRentalCurrency('ZZZ'),null);
});
test('tool rental estimate uses server inclusive major-rate contract, rejects unknown/invalid inputs',()=>{
 assert.deepEqual(rentalEstimate('123.45','2026-12-25','2026-12-26'),{days:2,amount:'246.90',wire:246.9});
 assert.equal(rentalEstimate('0','2026-12-25','2026-12-26'),null);
 assert.equal(rentalEstimate('abc','2026-12-25','2026-12-26'),null);
 assert.equal(rentalEstimate('1.234','2026-12-25','2026-12-26'),null);
 assert.equal(rentalEstimate('1.20','2026-12-25','2026-12-25'),null);
 assert.equal(rentalEstimate('1.20','2026-02-30','2026-03-04'),null);
});

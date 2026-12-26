import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
const result=await build({entryPoints:['src/utils/postJobMoney.js'],absWorkingDir:new URL('..',import.meta.url).pathname,bundle:true,write:false,platform:'node',format:'cjs'});
const mod={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url));
const {jobBudgetCurrency,supportsPricedJob,exactJobBudgetMinor,appendJobBudget}=mod.exports;
test('exact known job price uses payment currency allowlist and bounded integer minor amounts',()=>{
 assert.equal(jobBudgetCurrency({preferred_currency:'CAD'}),'CAD');
 assert.equal(jobBudgetCurrency({preferred_currency:'AED'}),null);
 assert.equal(jobBudgetCurrency({preferred_currency:'KES'}),'KES');
 for(const value of ['JPY','KWD'])assert.equal(supportsPricedJob(value),false);
 assert.equal(exactJobBudgetMinor('123.45','USD'),12345);
 for(const value of ['0','-5','1.234','1e3','1,000','Infinity','10000000.01',''])assert.equal(exactJobBudgetMinor(value,'CAD'),null,value);
 assert.equal(exactJobBudgetMinor('10000000.00','CAD'),1000000000);
});
test('actual canonical job budget wire permits exact two-decimal priced and explicit open in supported other currencies',()=>{
 let fd=new FormData();assert.equal(appendJobBudget(fd,'fixed','123.45','CAD'),true);assert.deepEqual(Object.fromEntries(fd),{currency_code:'CAD',budget_type:'fixed',budget_min_cents:'12345',budget_max_cents:'12345'});
 fd=new FormData();assert.equal(appendJobBudget(fd,'hourly','12.34','USD'),true);assert.deepEqual(Object.fromEntries(fd),{currency_code:'USD',budget_type:'hourly',budget_min_cents:'1234'});
 for(const currency of ['JPY','KWD']){fd=new FormData();assert.equal(appendJobBudget(fd,'fixed','100',currency),false);assert.deepEqual(Object.fromEntries(fd),{});assert.equal(appendJobBudget(fd,'open',null,currency),true);assert.deepEqual(Object.fromEntries(fd),{currency_code:currency,budget_type:'open'});}
});

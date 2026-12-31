import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePrice, terms, saveDraft, loadDraft, issuanceIntent, clearConfirmedIssuance } from '../src/components/credit/printFlow.js';
import { frameSize, plausibleEditionToken } from '../src/components/credit/printedQrScanner.js';
import { printCopy } from '../src/components/credit/printCopy.js';

test('HTG and USD inputs convert to exact minor units with either decimal separator',()=>{
  assert.equal(parsePrice('0,01'),1);
  assert.equal(parsePrice('215.9'),21590);
  assert.equal(parsePrice('21474836.47'),2147483647);
  for(const invalid of ['','0','-5','1e3','20.001','1,000.00','21474836.48']) assert.equal(parsePrice(invalid),null);
});

test('reload and approval never copy a portrait, scan, secret or signature from the counter',()=>{
  const key='print-test';
  const storage=new Map();
  const previous=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
    getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)
  }});
  try {
    const draft={id:'sale',terminal:'test',currencyCode:'HTG',amountMinor:450};
    const item={...draft,editionId:'e',merchant:'Example',token:'qr',photo:'portrait',pin:'123456',ticket:'hidden'};
    saveDraft(key,item);
    assert.deepEqual(JSON.parse(storage.get(key)),draft);
    storage.set(key,JSON.stringify(item));
    assert.deepEqual(loadDraft(key),draft);
    assert.deepEqual(terms(item),{id:'sale',editionId:'e',amountMinor:450,currencyCode:'HTG',merchant:'Example'});
    storage.set(key,JSON.stringify({...draft,amountMinor:-1}));
    assert.equal(loadDraft(key),null);
    saveDraft(key,null);
    assert.equal(storage.has(key),false);
  } finally {
    if(previous) Object.defineProperty(globalThis,'sessionStorage',previous);
    else delete globalThis.sessionStorage;
  }
});

test('the five print catalogs cover the same actions, status and consent messages',()=>{
  const english=printCopy('en');
  for(const locale of ['fr-FR','ar','ht-HT','es']) {
    const copy=printCopy(locale);
    assert.notEqual(copy,english);
    assert.deepEqual(Object.keys(copy).sort(),Object.keys(english).sort());
    for(const text of Object.values(copy)) assert.ok(text.trim());
  }
});

test('local QR frame bounds, signed-token shape and opaque issuance ID survive retries only until confirmation',()=>{
  assert.deepEqual(frameSize({videoWidth:1920,videoHeight:1080},960),[960,540]);
  assert.equal(frameSize({width:10000,height:10000},1600),null);
  assert.equal(plausibleEditionToken('https://unrelated.invalid'),false);
  assert.equal(plausibleEditionToken('body.'+'A'.repeat(86)),true);
  assert.equal(plausibleEditionToken('A'.repeat(1024)+'.'+'A'.repeat(86)),false);
  const storage=new Map(), previous=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
    getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k),
  }});
  try {
    const card='00000000-0000-4000-8000-000000000001';
    const first=issuanceIntent('credit-print:actor1',card);
    assert.equal(issuanceIntent('credit-print:actor1',card),first);
    assert.notEqual(issuanceIntent('credit-print:actor2',card),first);
    assert.equal(storage.get('credit-print:actor1:issue:'+card),first);
    clearConfirmedIssuance('credit-print:actor1',[{id:first,cardId:card}]);
    assert.notEqual(issuanceIntent('credit-print:actor1',card),first);
  } finally {
    if(previous)Object.defineProperty(globalThis,'sessionStorage',previous);
    else delete globalThis.sessionStorage;
  }
});

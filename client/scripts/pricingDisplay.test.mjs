import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {parsePricingAmount,formatPricingMinor,formatPricingRate,MAX_QUOTE_MINOR,resolvePricingRule,pricingRuleTerms,validatePricingRegistry,validatePricingQuote} from '../src/pages/pricingDisplay.js';
const require=createRequire(import.meta.url), registry=require('../../server/pricing/pricingRegistry.js');
const at='2027-01-01T00:00:00Z';
const getPublic=rules=>registry.publicRegistry(rules,at);
test('positive exact USD, HTG, JPY, KWD, localized decimal and Arabic digits; never round or accept exponent',()=>{
 for(const [value,currency,locale,expected] of [
 ['1.23','USD','en',123],['1,23','HTG','fr',123],['١٢٫٣٤٥','KWD','ar',12345],['۱۲۳','JPY','ar',123],['001.01','USD','en',101],
 ['1.234','USD','en',null],['1.5','JPY','en',null],['1.2345','KWD','en',null],['1e2','USD','en',null],['1,000','USD','en',null],['','USD','en',null],['0','USD','en',null],['-1','USD','en',null],['0.001','USD','en',null],['1,000.00','USD','fr',null],['12 34','USD','en',null],
 [String(MAX_QUOTE_MINOR),'JPY','en',MAX_QUOTE_MINOR],[String(MAX_QUOTE_MINOR+1),'JPY','en',null],
 ]) assert.equal(parsePricingAmount(value,currency,locale),expected,`${value} ${currency} ${locale}`);
 assert.equal(formatPricingMinor(123,'USD','en'),'$1.23');
 assert.match(formatPricingMinor(1234,'KWD','en'),/1\.234/);
 assert.equal(formatPricingMinor(123,'JPY','en'),'¥123');
 assert.equal(formatPricingRate(710,'en'),'7.1%');
 assert.equal(formatPricingMinor(null,'USD','en'),null);
});
test('client registry scope ranking and published bounds match quote rule for selected scope',()=>{
 const base=registry.SEED_RULES.find(r=>r.channel==='job');
 const rules=[...registry.SEED_RULES,{...base,country:'HT',version:3,rateBps:500},{...base,currency:'JPY',version:4,rateBps:600},{...base,country:'HT',currency:'JPY',version:5,rateBps:800,minMinorUsd:12,maxMinorUsd:50}];
 const published=validatePricingRegistry(getPublic(rules));
 for(const [country,currency] of [['US','USD'],['HT','HTG'],['US','JPY'],['HT','JPY']]){
  const publicRule=resolvePricingRule(published.rules,'job',country,currency);
  const actual=registry.findRule(rules,{channel:'job',country,currency,at});
  assert.equal(publicRule.version,actual.version);
  assert.equal(pricingRuleTerms(publicRule,currency).minimum,(currency==='USD'||actual.currency===currency)?actual.minMinorUsd:null);
 }
 const verify=resolvePricingRule(published.rules,'verify_optional','US','JPY');
 assert.equal(pricingRuleTerms(verify,'JPY').supported,false);
 assert.equal(pricingRuleTerms(verify,'JPY').denomination,'USD');
 assert.throws(()=>validatePricingRegistry({rules:null}));
 assert.throws(()=>validatePricingRegistry({...published,rules:[{...published.rules[0],rateBps:null}]}));
 assert.deepEqual(validatePricingRegistry({...published,rules:[]}).rules,[]);
});
test('quote validation binds server DTO to exact current inputs and actual bound denomination',()=>{
 const input={channel:'job',currency:'USD',country:'US',paymentMethod:'card',amountMinor:10000};
 const quote=registry.quote({...input,at});
 assert.equal(validatePricingQuote(quote,input),quote);
 assert.equal(quote.minimumFeeMinor,100);
 assert.equal(quote.minimumFeeCurrency,'USD');
 const {minimumFeeMinor,minimumFeeCurrency,maximumFeeMinor,maximumFeeCurrency,...legacy}=quote;
 assert.equal(validatePricingQuote(legacy,input),legacy);
 assert.throws(()=>validatePricingQuote({...legacy,minimumFeeMinor:100},input));
 for(const bad of [{currency:'JPY'},{country:'HT'},{amountMinor:10001},{paymentMethod:'cash'},{feeMinor:null},{sellerReceivesMinor:0},{feeMinor:'710'},{minimumFeeMinor:100,minimumFeeCurrency:undefined},{minimumFeeMinor:100,minimumFeeCurrency:'JPY'},{cashbackIsEstimate:false}]) assert.throws(()=>validatePricingQuote({...quote,...bad},input));
});
test('all five locale catalogs preserve matching public pricing strings',()=>{
 for(const lang of ['en','es','fr','ht','ar']){
  const legacy=JSON.parse(readFileSync(new URL(`../src/locales/${lang}.json`,import.meta.url))).pricingPage;
  const common=JSON.parse(readFileSync(new URL(`../src/i18n/locales/${lang}/common.json`,import.meta.url))).pricingPage;
  for(const [k,v] of Object.entries(common)) assert.deepEqual(v,legacy[k],lang+': '+k);
 }
});

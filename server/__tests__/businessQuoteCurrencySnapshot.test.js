'use strict';
const fs=require('fs');
const path=require('path');
const {PLATFORM_CURRENCY_MINOR_UNITS}=require('../utils/platformCurrencies');
const {toPublicQuoteCard,buildShareMessageContent}=require('../services/chatQuotes');
const migration=fs.readFileSync(path.join(__dirname,'../migrations/20261229125100_business_quote_currency_snapshot.sql'),'utf8');
test('currency migration captures exactly the platform two-place registry and does not update historical rows',()=>{
  const list=migration.match(/v_currency NOT IN \(([\s\S]+?)\) THEN/)[1];
  const codes=[...list.matchAll(/'([A-Z]{3})'/g)].map(m=>m[1]).sort();
  expect(codes).toEqual(Object.keys(PLATFORM_CURRENCY_MINOR_UNITS).filter(c=>PLATFORM_CURRENCY_MINOR_UNITS[c]===2).sort());
  expect(migration).not.toMatch(/UPDATE\s+public\.business_quotes\s+SET/i);
  expect(migration).toContain('NEW.currency_code IS DISTINCT FROM OLD.currency_code');
  expect(migration).toContain('WHERE q.id = p_parent_id AND q.business_id = p_business_id FOR SHARE');
});
test('public card exposes real snapshot and keeps historical unknown null; never invents dollar amounts',()=>{
  const quote={id:'q1',status:'sent',total_cents:1000,currency_code:'HTG',amount_paid_cents:400};
  expect(toPublicQuoteCard('business',quote)).toEqual(expect.objectContaining({currency:'HTG',currency_code:'HTG',amount_paid_cents:400}));
  expect(toPublicQuoteCard('business',{...quote,currency_code:null}).currency).toBeNull();
  expect(buildShareMessageContent({marker:'fixture',title:'Test',currency:'HTG',totalCents:1000})).toContain('HTG 10.00');
  expect(buildShareMessageContent({marker:'fixture',title:'Test',currency:null,totalCents:1000})).not.toContain('10.00');
});

test('the reused integer business foreign key is explicitly typed for the bigint snapshot function',()=>{
  for(const f of ['controllers/businessQuotesController.js','controllers/chatQuotesController.js']){
    const code=fs.readFileSync(path.join(__dirname,'..',f),'utf8');
    const calls=[...code.matchAll(/business_quote_currency_snapshot\(([^,]+),/g)];
    expect(calls.length).toBeGreaterThan(0);
    for(const c of calls)expect(c[1]).toBe('$1::integer');
  }
});

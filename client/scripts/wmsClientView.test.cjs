'use strict';
// Lightweight static rendering, independent of the mounted browser proof.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {build}=require('esbuild');
const {createElement:h}=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const {createInstance}=require('i18next');
const {I18nextProvider}=require('react-i18next');
const path=require('node:path');

test('warehouse client controls, exact large totals, native precision and RTL value isolation in five locales',async()=>{
  const root=path.join(__dirname,'..');
  const bundle=await build({absWorkingDir:root,entryPoints:['src/pages/logistics/WarehouseClient.jsx'],
    bundle:true,write:false,outdir:'fixture',platform:'node',format:'cjs',jsx:'automatic',packages:'external',
    plugins:[{name:'no-network',setup(b){
      b.onResolve({filter:/api\/axios$/},()=>({path:'axios',namespace:'offline'}));
      b.onLoad({filter:/.*/,namespace:'offline'},()=>({contents:'export default {}'}));
    }}]});
  const fixture={exports:{}};
  new Function('module','exports','require',bundle.outputFiles.find(f=>f.path.endsWith('.js')).text)(fixture,fixture.exports,require);
  const {WarehouseClientRecord:Record,nativeAmount}=fixture.exports;
  const price=(value,currency,decimals)=>nativeAmount(value,{currency,decimals});
  assert.equal(price('123','JPY',0),'123 JPY');
  assert.equal(price('8','HTG',2),'0.08 HTG');
  assert.equal(price('9007199254740993','KWD',3),'9007199254740.993 KWD');
  assert.equal(price('100',null,2),null);
  assert.equal(price(1,'HTG',2),null);
  for(const lang of ['en','es','fr','ht','ar']){
    const source=require('../src/locales/'+lang+'.json');
    const i18n=createInstance();
    await i18n.init({lng:lang,resources:{[lang]:{translation:source}},interpolation:{escapeValue:false}});
    const render=(section,row,canRequest=true)=>renderToStaticMarkup(h(I18nextProvider,{i18n},h(Record,{section,row,canRequest})));
    const item={barcode:'0005',received:'0',units:'2',uom:'EA'};
    const notice={code:'IN-1',items:[item],started:false};
    const form=render('inbound',notice);
    assert.match(form,/name="startsAt"/);
    assert.match(form,/name="endsAt"/);
    for(const html of [render('inbound',notice,false),render('inbound',{...notice,started:true}),
      render('inbound',{...notice,starts_at:'2030-01-02T00:00:00Z',ends_at:'2030-01-02T01:00:00Z'})])
      assert.doesNotMatch(html,/datetime-local/);
    const charge=render('charges',{meter:'pick_unit',version:2,quantity:'3',amount_minor:'27021597764222979',
      unit_minor:'9007199254740993',service_day:'2030-01-02',currency:'KWD',decimals:3});
    assert.match(charge,/dir="ltr">27021597764222\.979 KWD/);
    const order=render('orders',{state:'shipped',code:'OUT-1',items:[item]});
    const inventory=render('inventory',{lpn:'PAL1',sku:'TEST',bucket:'stock',barcode:'0005',base_uom:'EA',
      on_hand:'20',available:'19',reserved:'1',picked:'1'});
    assert.match(inventory,/PAL1/);
    for(const html of [charge,form,order,inventory])assert.doesNotMatch(html,/logistics\.|undefined|NaN/);
  }
});

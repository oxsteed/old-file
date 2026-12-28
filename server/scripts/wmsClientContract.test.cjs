'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID:id}=require('node:crypto');
const input=require('../services/warehouseClientInput');
const {approvedAnchor}=require('../pricing/warehouseRates');
const requestId=id();
const valid={requestId,country:'HT',currency:'HTG',validFrom:'2030-01-01',validUntil:'2030-04-01',
  rates:Object.fromEntries(input.meters.map(m=>[m,'0']))};
const window={requestId,asnId:id(),startsAt:'2030-01-01T17:00:00.000Z',endsAt:'2030-01-01T18:00:00.000Z'};

test('terms use explicit native precision and require every signed-off meter',()=>{
  for(const [currency,decimals] of [['JPY',0],['HTG',2],['KWD',3]]){
    const v=input.draft({...valid,currency,rates:{...valid.rates,pick_unit:'9223372036854775807'}});
    assert.equal(v.decimals,decimals);
    assert.equal(v.rates.pick_unit,'9223372036854775807');
  }
  for(const currency of [undefined,'',null,'ZZZ','usd',' USD','HT','USD '])
    assert.throws(()=>input.draft({...valid,currency}),{status:400});
  for(const amount of [-1,0,'1.1','-1','01','1e3',' 2','9223372036854775808',null])
    assert.throws(()=>input.draft({...valid,rates:{...valid.rates,receive_lpn:amount}}),{status:400});
  for(const field of input.meters){
    const rates={...valid.rates};delete rates[field];
    assert.throws(()=>input.draft({...valid,rates}),{status:400});
  }
  for(const changes of [{actor:id()},{markup:10},{country:null},{validFrom:valid.validUntil},{validFrom:'2029-02-29'}])
    assert.throws(()=>input.draft({...valid,...changes}),{status:400});
});

test('registry scope, supersession and exclusive end are resolved from supplied database rows only',()=>{
  const generic={id:'1',channel:'logistics',version:8,status:'active',effective_from:'2029-01-01'};
  const specific={...generic,id:'2',version:2,status:'superseded',currency:'HTG',country:'HT',effective_to:'2030-01-01'};
  const terms={country:'HT',currency:'HTG',valid_from:'2029-12-31'};
  assert.equal(approvedAnchor([generic,specific],terms).id,'2');
  assert.equal(approvedAnchor([generic,specific],{...terms,valid_from:'2030-01-01'}).id,'1');
  for(const rows of [[],[{...generic,currency:'JPY'}],[{...generic,channel:'food'}],[{...generic,status:'draft'}]])
    assert.throws(()=>approvedAnchor(rows,terms),{code:'wms_policy'});
});

test('clients cannot post inventory, choose another owner, include free text, or book a dock',()=>{
  assert.deepEqual(input.windowRequest(window),window);
  for(const extra of [{userId:id()},{custodyId:id()},{slotId:id()},{confirmed:true},{notes:'fixture'},{amount:'1'},
    {startsAt:window.endsAt},{endsAt:'2030-02-30T19:00:00.000Z'},{endsAt:'2030-01-01T18:00:00.000+01:00'}])
    assert.throws(()=>input.windowRequest({...window,...extra}),{status:400});
  for(const section of ['charges','inbound','inventory','orders'])assert.equal(input.page({section,after:null}).section,section);
  for(const bad of [{section:'inventory',after:'1'},{section:'ledger',after:null},
    {section:'orders',after:null,clientId:id()},{section:'out_ship',after:null}])
    assert.throws(()=>input.page(bad),{status:400});
});

test('billing adapters await commit, roll back on rejection and never accept a caller amount',async()=>{
  const log=require.resolve('../utils/logger');
  require.cache[log]={id:log,filename:log,loaded:true,exports:new Proxy({},{get:()=>()=>{}})};
  const service=require('../services/warehouseBilling');
  const site=id(),event=id(),trace=[];
  let reject=false;
  const pool={connect:async()=>({query:async(sql,args)=>{
    trace.push(sql.split(' ')[0]);
    if(sql.startsWith('SELECT')){
      assert.deepEqual(args,[site,event,null]);
      if(reject)throw Error('fixture');
      return {rowCount:1,rows:[{outcome:'recorded',charge_id:id()}]};
    }
  },release:()=>trace.push('release')})};
  assert.equal((await service.consume(pool,site,event)).outcome,'recorded');
  assert.deepEqual(trace,['BEGIN','SET','SELECT','COMMIT','release']);
  trace.length=0;reject=true;
  await assert.rejects(service.consume(pool,site,event),/fixture/);
  assert.deepEqual(trace,['BEGIN','SET','SELECT','ROLLBACK','release']);
  assert.throws(()=>service.consume(pool,site,{event,amount:1}),{status:400});
});

test('client and operator copy matches across legacy and namespace catalogs in every language',()=>{
  const english=require('../../client/src/locales/en.json').logistics.wmsClient;
  for(const lang of ['en','es','fr','ht','ar']){
    const source=require('../../client/src/locales/'+lang+'.json').logistics.wmsClient;
    const common=require('../../client/src/i18n/locales/'+lang+'/common.json').logistics.wmsClient;
    assert.deepEqual(Object.keys(source).sort(),Object.keys(english).sort());
    assert.deepEqual(source,common);
    for(const key of [...input.meters,...Object.keys(english)])assert.ok(source[key]?.trim());
  }
});

test('all priced event types are already owned by the inventory outbox',()=>{
  const contract=require('../staging/wms/contracts.client.v1.json');
  const events=[...require('../staging/wms/contracts.v1.json').outbox.eventTypes,
    ...require('../staging/wms/contracts.outbound.v1.json').additionalMovementEvents];
  assert.deepEqual(Object.keys(contract.meters),input.meters);
  for(const [meter,event] of Object.entries(contract.meters)){
    if(meter==='on_hand_lpn_day')assert.equal(event,'closed_utc_day');
    else assert.ok(events.includes(event));
  }
  for(const key of ['allowInvoices','allowWalletDeductions','allowPayments','allowNotifications','allowProviderCalls'])
    assert.equal(contract[key],false);
});

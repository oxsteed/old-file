'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {connection,id,erpText,shopText,interchange} = require('./wmsIntegrationFixture.cjs');
const {parse} = require('../services/warehouseIntegrations/x12');
const {receiver} = require('../services/warehouseIntegrations/inbound');
const routes = require('../staging/wms/warehouseIntegrationIngress');
const express = require('express');
const request = require('supertest');

for (const type of ['850','856','940','945']) {
  test('test-only 004010 profile '+type+' enforces envelope, hierarchy, identity and units', () => {
    const text = interchange(type);
    const doc = parse(text);
    assert.equal(doc.kind,type);
    assert.equal(doc.sender,'VENDOR');
    assert.deepEqual(doc.lines,[{item:'PART1',units:'2',uom:'EA'}]);
    const malformed = [text.replace('*T*:','*P*:'),text.replace('GE*1','GE*2'),text.replace('SE*','SE*2'),
      text.replace('VENDOR*OPERATOR','OTHER*OPERATOR'),text.replace('ST*'+type,'ST*999'),
      text.replace('IEA*1*','IEA*1*9'),text.replace('*0100~','*0101~'),text.replace('*004010','*005010'),
      text.replaceAll('20300430','20300431'),text.replace(/2(\*\*?EA)/,'2.0$1'),text+text,
      text.replace('*VN*','*UP*'),text.replace('PART1','BAD NAME')];
    if (type === '856') malformed.push(text.replace('HL*3*2','HL*3*1'),text.replace('CTT*3','CTT*2'));
    if (type === '945') malformed.push(text.replace('CC*2*2','CC*2*1'));
    for (const invalid of malformed) {
      assert.notEqual(invalid,text);
      assert.throws(()=>parse(invalid));
    }
  });
}

test('Shopify and ERP signatures authenticate exact bytes before parsing or database access', async () => {
  const never = {connect(){throw Error('unexpected connection');}};
  for (const [provider,text] of [['shopify',shopText],['erp',erpText]]) {
    const link = connection(provider);
    const receive = receiver(never,link.resolve);
    const [key,h,raw] = link.signed(text);
    await assert.rejects(receive(key,h,Buffer.concat([raw,Buffer.from(' ')])),{status:401});
    await assert.rejects(receive(id(),h,raw),{status:401});
    await assert.rejects(receive(key,{},raw),{status:401});
    await assert.rejects(receive(...link.signed(Buffer.from([0xff,0xfe]))),{status:400});
    await assert.rejects(receive(...link.signed('['.repeat(40)+']'.repeat(40))),{status:400});
  }
  const a = connection('erp'), b = connection('shopify');
  const receive = receiver(never,a.resolve);
  await assert.rejects(receive(...a.signed(erpText,id(),'1000000000')),{status:401});
  const [key,headers,raw] = a.signed(erpText);
  await assert.rejects(receive(key,{...headers,'x-oxsteed-delivery-id':id()},raw),{status:401});
  for (const text of [erpText.replace('order.created','ship'),erpText.replace('{"version"','{"custodyId":"OTHER","version"'),
    erpText.replace('{"version"','{"versi\\u006fn":1,"version"'),erpText.replace('9007199254740993','9223372036854775808'),
    erpText.replace('9007199254740993','0'),erpText.replace('9007199254740993','1.5')]) {
    await assert.rejects(receive(...a.signed(text)),{status:400});
  }
  await assert.rejects(receiver(never,b.resolve)(...b.signed(shopText.replace('quantity":2','quantity":2.0000000000000001'))),
    {status:400});
});

test('unmounted raw HTTP factory accepts after COMMIT only, limits input, omits personal data and rolls back',async()=>{
  const link = connection('shopify');
  const app = express(), commands = [];
  const doc = id();
  let failed = false;
  const db = {release(){},async query(sql,args) {
    commands.push(sql.split(' ')[0]);
    if (args) {
      assert.doesNotMatch(JSON.stringify(args),/DISCARD-ME|customer/);
      assert.equal(args[5],'9007199254740993');
      assert.deepEqual(args[12],['9007199254740995']);
      return {rows:[{document_id:doc,replay:false}],rowCount:1};
    }
    if (sql === 'COMMIT' && failed) throw Error('fixture');
  }};
  app.use('/isolated',routes({connect:async()=>db},link.resolve));
  const post = (text,h={}) => {
    const [key,headers] = link.signed(text);
    return request(app).post('/isolated/'+key).set({...headers,...h}).send(text);
  };
  await post(shopText,{'x-shopify-topic':'orders/cancelled'}).expect(401);
  await post(shopText,{'x-shopify-hmac-sha256':'bad'}).expect(401);
  await post('a'.repeat(65537)).expect(413);
  await post(shopText,{'content-encoding':'gzip'}).expect(400);
  assert.deepEqual(commands,[]);
  await post(shopText).expect(202,{staged:true,id:doc,replay:false});
  assert.deepEqual(commands,['BEGIN','SET','SELECT','COMMIT']);
  failed = true;
  await post(shopText).expect(503);
  assert.equal(commands.at(-1),'ROLLBACK');
});

const rates = require('../services/warehouseIntegrations/parcelRates');
const logistics = require('../services/oxsteedLogisticsService');

test('parcel adapter requires explicit current terms, exact scope, station and FX evidence',async()=>{
  const orderId = id(),site = id();
  const pool = {query:async()=>({rows:[{id:site,country:'HT',order_id:orderId,package_code:'BOX'}]})};
  const request = {orderId,packageCode:'BOX',originStationId:id(),destinationStationId:id(),weightGrams:2000,
    lengthMm:100,widthMm:60,heightMm:40,insurance:true,declaredValueMinor:5500,currency:'HTG',category:'BOOKS',urgency:'urgent'};
  const input = await rates.request(pool,{userId:id(),country:'HT'},site,request);
  // Explicit synthetic fixture only. The adapter must refuse an incomplete row.
  const config = {...logistics.DEFAULTS};
  const station = {status:'active',country:'HT',latitude:18,longitude:-72};
  const now = Date.now();
  const data = {requestId:input.requestId,quoteId:'Q1',rateVersion:'V1',config,fxRateMicros:132000000,currency:'HTG',
    origin:{...station,id:request.originStationId},destination:{...station,id:request.destinationStationId,latitude:18.1},
    quotedAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+60000).toISOString()};
  const result = rates.oxsteedOffer(input,data);
  const expected = logistics.computeQuote(config,{...request,serviceType:'merchant',fxRateMicros:data.fxRateMicros,
    distanceKm:logistics.haversineKm(data.origin,data.destination)});
  assert.equal(result.amountMinor,String(expected.totalMinor));
  for (const invalid of [{fxRateMicros:null},{origin:{...data.origin,latitude:null}},
    {destination:{...data.destination,country:'US'}},{config:{...config,base_minor_usd:undefined}},
    {config:{...config,merchant_enabled:false}},{config:{...config,prohibited_categories:['books']}},
    {currency:'USD'},{requestId:'different'},{expiresAt:data.quotedAt}]) {
    assert.throws(()=>rates.oxsteedOffer(input,{...data,...invalid}));
  }
  const high = {...result,carrier:'A',quoteId:'A1',amountMinor:'9007199254740993'};
  const low = {...result,carrier:'Z',quoteId:'Z1',amountMinor:'9007199254740992'};
  assert.deepEqual(rates.compare(input,[high,low,result]),[result,low,high]);
  assert.throws(()=>rates.compare(input,[high,high]));
  assert.throws(()=>rates.compare({...input,custodyId:id()},[result]));
  assert.throws(()=>rates.compare({...input,weightGrams:100},[result]));
  for (const invalid of [{currency:'USD'},{decimals:3},{requestId:'different'},{allIn:false},{amountMinor:'-10'},
    {amountMinor:1.75},{amountMinor:'9223372036854775808'},{amountMinor:null},{rateVersion:null},{expiresAt:data.quotedAt}]) {
    assert.throws(()=>rates.compare(input,[{...result,...invalid}]));
  }
});

test('integration contract matches the X12 implementation and canonical WMS outbox',()=>{
  const read = name => require('../staging/wms/contracts'+name+'.v1.json');
  const v = read('.integrations');
  assert.deepEqual(v.inbound.x12.groups,require('../services/warehouseIntegrations/x12').groups);
  assert.equal(v.inbound.maxBytes,require('../services/warehouseIntegrations/inbound').maxBytes);
  const events = [ ...read('').outbox.eventTypes, ...read('.floor').additionalMovementEvents,
    ...read('.outbound').additionalMovementEvents ];
  for (const type of Object.keys(v.outbound.events)) assert.ok(events.includes(type));
  for (const key of ['allowFinancialActions','allowStockMutations','allowProviderCalls','registerWorkers','mountRoutes'])
    assert.equal(v[key],false);
});

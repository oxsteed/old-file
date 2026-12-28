'use strict';
// No database, browser, environment or application bootstrap is required.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const input=require('../services/warehouseOutboundInput');
const contract=require('../staging/wms/contracts.outbound.v1.json');

test('outbound contract matches the API and inherits stock events without changing the envelope',()=>{
  const base=require('../staging/wms/contracts.v1.json');
  const floor=require('../staging/wms/contracts.floor.v1.json');
  assert.deepEqual(contract.scope,floor.scope);
  assert.equal(contract.schemaVersion,base.outbox.schemaVersion);
  assert.deepEqual(contract.consumerDeduplication,base.outbox.consumerDeduplication);
  for(const event of contract.reusedMovementEvents)assert.ok(base.outbox.eventTypes.includes(event));
  assert.deepEqual(contract.additionalMovementEvents,['pick','pack','stage','ship'].map(k=>'wms.inventory.'+k+'.v1'));
  assert.equal(contract.allowFinancialActions||contract.allowProviderCalls,false);
  assert.deepEqual(input.limits,contract.manifest.limits);
  const commands=Object.entries(contract.dispatchGrants).flatMap(([grant,list])=>list.map(kind=>[kind,grant]));
  assert.deepEqual(new Map(commands),input.commands);
});

test('CSV and JSON have one canonical identity, strict bounds and no numeric rounding',()=>{
  const requestId=randomUUID(),kind='out_import';
  const csv=rows=>input.normalize({requestId,kind,csv:contract.manifest.header+'\n'+rows.join('\n')});
  const line={order:'O',barcode:'009',units:'9223372036854775807',lot:null,serial:null};
  assert.deepEqual(csv(['o,009,9223372036854775807,,']),input.normalize({requestId,kind,lines:[line]}));
  const rows=Array.from({length:50},(_,n)=>'O,B'+n+',1,,');
  assert.equal(csv(rows).lines.length,50);
  for(const invalid of [[...rows,'O,B51,1,,'],['O,B,1,,X','Z,C,1,,x'],['O,B,1,,','O,b,2,,'],
    ['O,B,1,,=A'],['O,B,1e3,,'],['O,B,9223372036854775808,,'],['O,B,1,,𝕏']]){
    assert.throws(()=>csv(invalid),{status:400});
  }
  for(const extra of [{csv:''},{userId:randomUUID()},{price:'1'},{custodyId:randomUUID()}])
    assert.throws(()=>input.normalize({requestId,kind,lines:[line],...extra}),{status:400});
  for(const bad of [{order:'X',after:'Y'},{order:null,after:'%'},{order:' X',after:null}])
    assert.throws(()=>input.search(bad),{status:400});
});

test('all five Warehouse custody catalogs cover outbound states and match their namespaced copies',()=>{
  const languages=['en','es','fr','ht','ar'];
  const baseline=require('../../client/src/locales/en.json').logistics.custody;
  for(const lang of languages){
    const legacy=require('../../client/src/locales/'+lang+'.json').logistics.custody;
    const common=require('../../client/src/i18n/locales/'+lang+'/common.json').logistics.custody;
    assert.deepEqual(common,legacy);
    assert.deepEqual(Object.keys(legacy).sort(),Object.keys(baseline).sort());
    for(const key of [...contract.states.map(k=>'out_'+k),...contract.cancellationReasons.map(k=>'cancel_'+k),
      'outbound','confirmPick','confirmPack','stage','ship','shipHint','manifestError','scanError','staging',
      'scanOrder','scanItem','scanBin','scanPackage','scanLane','pickedUnits','inBin']){
      assert.ok(legacy[key]?.trim(),lang+' '+key);
    }
    assert.notEqual(legacy.confirmPack,legacy.pack);
  }
});

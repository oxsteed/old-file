'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const registry=require('../security/dataClassificationRegistry.json');
const {buildRegistry}=require('../security/dataClassification');

const files=[
  ['physical-custody','20261229031000_wms_physical_custody.sql'],
  ['floor-flows','20261229031100_wms_floor_flows.sql'],
  ['outbound','20261229031200_wms_outbound.sql'],
  ['client-billing','20261229031300_wms_client_billing.sql'],
  ['integrations','20261229031400_wms_integrations.sql'],
];

test('ordered WMS migrations are the exact source rehearsed under native PostgreSQL',()=>{
  for(const [stage,migration] of files){
    const candidate=fs.readFileSync(path.join(__dirname,'../migrations',migration));
    assert.deepEqual(candidate,fs.readFileSync(path.join(__dirname,'../staging/wms',stage+'.sql')));
  }
});

test('WMS schema introduces classified operational fields and no plaintext debt or unclassified payload',()=>{
  const tables=Object.entries(registry.tables).filter(([key])=>key.startsWith('public.wms_'));
  assert.equal(tables.length,41);
  assert.equal(tables.reduce((n,[,fields])=>n+Object.keys(fields).length,0),310);
  for(const [name,columns] of tables)for(const [col,[classification,protection,note]] of Object.entries(columns)){
    assert.ok((classification==='O1'&&protection==='plaintext-justified')||(classification==='S1'&&protection==='hashed'),name+'.'+col);
    assert.ok(note,name+'.'+col);
  }
  assert.ok(!registry.debtBaseline.some(key=>key.startsWith('public.wms_')));
  const computed=buildRegistry();
  for(const [name,columns] of tables)assert.deepEqual(computed.tables[name],columns);
});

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
  // Keep the original 41-table / 310-column custody contract pinned.
  // Only the explicitly promoted Hub schema (cross-checked by
  // wmsStagedCustodyIsolation.test.cjs) and these five evidence columns
  // extend it. Do not hide unexpected additions by raising a global count.
  const originalNames=new Set(files.flatMap(([,migration])=>
    [...fs.readFileSync(path.join(__dirname,'../migrations',migration),'utf8')
      .matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(wms_[a-z_]+)/gi)]
      .map(m=>'public.'+m[1])));
  const original=tables.filter(([name])=>originalNames.has(name));
  const hub=tables.filter(([name])=>!originalNames.has(name));
  const evidence={
    'public.wms_lpns':['assembly_plan_id'],
    'public.wms_movements':['assembly_line_id','assembly_plan_id','assembly_units'],
    'public.wms_receipt_lines':['assembly_plan_id'],
  };
  assert.equal(originalNames.size,41);
  assert.equal(original.length,41);
  for(const [name,columns] of Object.entries(evidence)){
    for(const col of columns)assert.ok(Object.hasOwn(registry.tables[name],col),name+'.'+col);
  }
  assert.equal(original.reduce((n,[name,fields])=>
    n+Object.keys(fields).filter(col=>!evidence[name]?.includes(col)).length,0),310);
  assert.equal(hub.length,25);
  const dispositionFlags=['can_approve_disposition','can_execute_disposition','can_recheck_disposition'];
  const successorFlags=['can_plan_rework_successor','can_execute_rework_successor'];
  for(const flag of [...dispositionFlags,...successorFlags])assert.ok(Object.hasOwn(registry.tables['public.wms_assembly_grants'],flag),flag);
  assert.equal(hub.reduce((n,[name,fields])=>n+Object.keys(fields)
    .filter(col=>name!=='public.wms_assembly_grants'||![...dispositionFlags,...successorFlags].includes(col)).length,0),168);
  assert.equal(hub.reduce((n,[,fields])=>n+Object.keys(fields).length,0),168+3+2);
  for(const [name,columns] of tables)for(const [col,[classification,protection,note]] of Object.entries(columns)){
    assert.ok((classification==='O1'&&protection==='plaintext-justified')||(classification==='S1'&&protection==='hashed'),name+'.'+col);
    assert.ok(note,name+'.'+col);
  }
  assert.ok(!registry.debtBaseline.some(key=>key.startsWith('public.wms_')));
  const computed=buildRegistry();
  for(const [name,columns] of tables)assert.deepEqual(computed.tables[name],columns);
});

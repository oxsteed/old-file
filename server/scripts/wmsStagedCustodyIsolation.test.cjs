'use strict';
// Prevent a source-only review from silently becoming a runtime activation.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const registry=require('../security/dataClassificationRegistry.json');
const root=path.resolve(__dirname,'..');
const stage=path.join(root,'staging','wms');
const files=fs.readdirSync(stage).filter(name=>/^(assembly|capacity|commerce|checkoutHold|checkout-hold|checkout-station|fundedOrder|legacyHandoffSimulation|synthetic-checkout|synthetic-station|synthetic-funding|synthetic-assembly|synthetic-commerce)/.test(name));
const stagedTables=new Set();
for(const file of files.filter(x=>x.endsWith('.sql'))){
  const text=fs.readFileSync(path.join(stage,file),'utf8');
  for(const match of text.matchAll(/\bCREATE\s+TABLE\s+(wms_[a-z_]+)/gi))stagedTables.add(match[1]);
}
const stagedNames=files.map(file=>path.basename(file,path.extname(file)));
const forbidden=new RegExp('(?:'+[...stagedNames,...stagedTables,'wms_inspect_station_handoff'].join('|')+')\\b');
function walk(dir){
  const result=[];
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(entry.isSymbolicLink()||['node_modules','.git','staging','scripts','__tests__','test','tests','coverage','logs'].includes(entry.name))continue;
    const p=path.join(dir,entry.name);
    if(entry.isDirectory())result.push(...walk(p));
    else if(/\.(?:js|cjs|mjs|ts|json|sql)$/.test(entry.name)&&!entry.name.endsWith('.test.js'))result.push(p);
  }
  return result;
}
test('staged assembly, capacity and commerce tables are absent from live migration registry',()=>{
  assert.ok(stagedTables.size>20);
  for(const name of stagedTables)assert.equal(Object.hasOwn(registry.tables,'public.'+name),false,name);
});
test('no runtime or migration file imports or names the new staged custody schemas/modules',()=>{
  const hits=walk(root).filter(p=>forbidden.test(fs.readFileSync(p,'utf8')));
  assert.deepEqual(hits,[]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {classifyStatus,currentStatus,overallStatus,STATUS_FRESH_MS} from '../src/pages/statusPageState.js';

test('public fallback status requires actual matching probe semantics, respects explicit known statuses',()=>{
 assert.equal(classifyStatus({ok:true,status:200},{status:'ok'}),'operational');
 assert.equal(classifyStatus({ok:false,status:503},{status:'unknown',component:'payments'},'payments'),'unknown');
 assert.equal(classifyStatus({ok:false,status:503},{status:'degraded',component:'payments'},'payments'),'degraded');
 assert.equal(classifyStatus({ok:false,status:503},{status:'critical',component:'disk'},'disk'),'outage');
 assert.equal(classifyStatus({ok:true,status:200},{status:'ok',component:'credit'},'payments'),'unknown');
 for(const bad of [null,[],{unexpected:true},{status:'ok'}])assert.equal(classifyStatus({ok:false,status:503},bad),'unknown');
 assert.equal(classifyStatus({ok:true,status:200},null),'unknown');
});
test('stale last-known green/red does not become current; fresh outage/degraded outrank checking',()=>{
 const now=Date.now();
 assert.equal(currentStatus({status:'operational',checkedAt:new Date(now-STATUS_FRESH_MS-1).toISOString()},now).status,'unknown');
 assert.equal(currentStatus({status:'outage',checkedAt:new Date(now-200).toISOString()},now).status,'outage');
 assert.equal(currentStatus({status:'checking',checkedAt:null},now).status,'checking');
 assert.equal(overallStatus([{status:'outage',critical:true},{status:'checking'}]),'outage');
 assert.equal(overallStatus([{status:'degraded'},{status:'checking'}]),'degraded');
 assert.equal(overallStatus([{status:'unknown'},{status:'operational'}]),'unknown');
});
test('new Support info locale keys have five-language legacy/common parity',()=>{
 for(const lang of ['en','es','fr','ht','ar']){
  const legacy=JSON.parse(readFileSync(new URL(`../src/locales/${lang}.json`,import.meta.url)));
  const common=JSON.parse(readFileSync(new URL(`../src/i18n/locales/${lang}/common.json`,import.meta.url)));
  assert.deepEqual(legacy.supportInfo,common.supportInfo);
  for(const key of ['localCheckNote','refreshing','independentPage','staleCheck','checkWebLabel','checkWebDesc','checkApiDesc'])assert.equal(legacy.statusPage[key],common.statusPage[key]);
 }
});

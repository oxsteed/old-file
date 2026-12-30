'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const r=require('./migration-baseline-static-catalog-roundtrip.cjs');
const s=require('./migration-baseline-static-catalog.cjs');
test('exact independently verified synthetic source catalog rows pin 24 table/column allowlist',()=>{
 const {data,projection}=r.verify();assert.equal(projection.length,24);assert.equal(data.length,680095); // raw bytes exact SHA above
 assert.throws(()=>s.validateSeedSql(data.toString()+'SELECT 1;\n'));
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),s=require('./migration-baseline-static-graph-roundtrip.cjs'),g=require('./migration-baseline-static-graph.cjs');
test('exact graph artifact literal rows preserve source-only redaction',()=>{
 const r=s.verify();assert.equal(r.projection.length,10);
 assert.throws(()=>g.validateSeedSql(r.bytes.toString()+'SELECT 1;\n'));
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),s=require('./migration-baseline-final-state.cjs');
test('two independent synthetic replays pin all 813 sequence states and two populated empty views',()=>{
 const r=s.verify();assert.equal((r.stateSql.match(/SELECT pg_catalog.setval/g)||[]).length,813);
 assert.equal((r.mvSql.match(/REFRESH MATERIALIZED VIEW/g)||[]).length,2);
 assert(!r.mvSql.includes('mv_refresh_log'));
});

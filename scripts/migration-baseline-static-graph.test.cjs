'use strict';const test=require('node:test'),assert=require('node:assert/strict'),s=require('./migration-baseline-static-graph.cjs');
test('reviewed 10-table graph maps natural keys and explicit parent links, no user records',()=>{
 const m=s.spec();assert.equal(m.tables.length,10);assert.equal(m.tables.reduce((a,t)=>a+Number(t.expectedRows),0),1330);
 const sql=s.exportSql();assert(sql.includes('pg_catalog.md5'));assert(sql.includes('WHERE p.id=t.category_id'));assert(sql.includes('p.sku=t.sku'));assert(!sql.includes('INSERT INTO public."users"'));
 assert(s.projectionSql(true).includes('t.id=pg_catalog.md5'));assert(s.projectionSql(true).includes('t.category_id='));
});

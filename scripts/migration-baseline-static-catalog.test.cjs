'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),s=require('./migration-baseline-static-catalog.cjs');
test('static export exact reviewed table and column allowlist, no user/funding/ops data',()=>{
 const spec=s.spec();assert.equal(spec.tables.length,24);assert.equal(spec.tables.reduce((a,t)=>a+Number(t.expectedRows),0),3116);
 for(const t of spec.tables)assert(!['users','oxsteed_funding_instructions','schema_audit','template_access'].includes(t.table));
 const sql=s.exportSql();
 assert(sql.includes('static catalog allowlist preflight refused'));assert(sql.includes('count(DISTINCT'));
 assert(!sql.includes('SELECT *'));assert(!sql.includes('INSERT INTO public."users"'));
});
test('owned sequence proof preserves exact last_value and is_called',()=>{
 const own=Buffer.from('{"schema":"public","sequence":"categories_id_seq","table":"categories","column":"id"}\n');
 const state=Buffer.from('{"schema":"public","sequence":"categories_id_seq","lastValue":"73","isCalled":true}\n');
 assert.equal(s.sequenceSql(own,state),"SELECT pg_catalog.setval('public.categories_id_seq'::regclass,73,true);\n");
 assert.throws(()=>s.sequenceSql(own,Buffer.from('')));
});

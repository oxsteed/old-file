'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),s=require('./migration-baseline-operational-reference-seeds.cjs');
test('archived runbook prose cannot become executable SQL or statement terminator',()=>{
 const text="INSERT INTO example VALUES ($rb$; ON CONFLICT; -- instructions$rb$); -- after";
 const masked=s.maskSql(text);assert.equal(masked.indexOf(';'),text.indexOf(');')+1);assert(!masked.includes('ON CONFLICT'));
 const sql=s.preSql();assert(sql.includes('INSERT INTO public.ops_runbooks'));assert(sql.includes('INSERT INTO public.ops_runbook_versions'));assert(s.postSql().includes('INSERT INTO public.mv_refresh_log'));
});

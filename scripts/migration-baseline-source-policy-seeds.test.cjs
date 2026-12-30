'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),s=require('./migration-baseline-source-policy-seeds.cjs');
test('43 exact archived DML operations, temporary uniqueness only in fresh fixture, reviewed static legacy funding default',()=>{
 assert.equal(s.statements().length,43);const sql=s.seedSql();
 assert.equal((sql.match(/CREATE UNIQUE INDEX baseline_seed_tmp_/g)||[]).length,8);
 assert.equal((sql.match(/DROP INDEX public.baseline_seed_tmp_/g)||[]).length,8);
 assert.equal((sql.match(/INSERT INTO oxsteed_funding_instructions/g)||[]).length,1);assert(!sql.includes('DISABLE TRIGGER'));
});

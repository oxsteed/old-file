'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),s=require('./migration-baseline-source-policy-seeds.cjs');
test('42 exact archived DML operations, temporary uniqueness only in fresh fixture, no funding seed',()=>{
 assert.equal(s.statements().length,42);const sql=s.seedSql();
 assert.equal((sql.match(/CREATE UNIQUE INDEX baseline_seed_tmp_/g)||[]).length,7);
 assert.equal((sql.match(/DROP INDEX public.baseline_seed_tmp_/g)||[]).length,7);
 assert(!sql.includes('INSERT INTO oxsteed_funding_instructions'));assert(!sql.includes('DISABLE TRIGGER'));
});

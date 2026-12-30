'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),s=require('./migration-baseline-system-seeds.cjs');
test('two reserved system identities retain source identity but never copy archived credential',()=>{
 const x=s.identitySeeds();assert.notEqual(x.idA,x.idB);assert.equal((x.sql.match(/public\.crypt\(/g)||[]).length,2);
 assert(!x.sql.includes('$2a$'));assert(!x.sql.includes('$2b$'));assert.equal(s.templateCohort().length,40);
 assert(s.seedSql().includes('public.mint_entity_id('));assert(s.metadataSql().includes("'password_hash'"));
});

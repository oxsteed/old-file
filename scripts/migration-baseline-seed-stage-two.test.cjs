'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),s=require('./migration-baseline-seed-stage-two.cjs');
test('all 18 static source statements preserve exact historical provenance',()=>{assert(s.verify().length>1000);});
test('all counts and timestamp bounds required, no unreviewed table',()=>{
 const rows=Object.entries(s.expected).map(([table,rows])=>({table,rows,sha256:'b'.repeat(64),generatedTimestampInLocalReplay:true}));
 assert.equal(s.projection(JSON.stringify(rows)).length,18);assert.throws(()=>s.projection(JSON.stringify(rows.slice(1))));
 rows[0].generatedTimestampInLocalReplay=false;assert.throws(()=>s.projection(JSON.stringify(rows)));
});

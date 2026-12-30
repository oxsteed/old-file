'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const s=require('./migration-baseline-seed-stage-one.cjs');
const rows=[['activity_tracking_rollout','1'],['country_access','2'],['credit_business_holidays','50'],['currency_minor_units','43']].map(([table,rows])=>({table,rows,sha256:'a'.repeat(64),generatedTimestampInLocalReplay:true}));
test('exact four static source seed statements preserve provenance',()=>{
 const bytes=s.verify();assert(bytes.toString().includes('INSERT INTO public.currency_minor_units'));
 assert(!bytes.toString().includes('ON CONFLICT (currency_code)'));
});
test('generated timestamp validity and all exact table counts required',()=>{
 assert.equal(s.projection(JSON.stringify(rows)).length,4);
 assert.throws(()=>s.projection(JSON.stringify(rows.map((r,i)=>i===1?{...r,generatedTimestampInLocalReplay:false}:r))));
 assert.throws(()=>s.projection(JSON.stringify(rows.slice(1))));
});
test('sequence and view metadata preserve is_called and populated state',()=>{
 assert.equal(s.metadata(Buffer.from('{"schema":"public","sequence":"seq","lastValue":"1","isCalled":false}\n'),'sequence')[0].isCalled,false);
 assert.throws(()=>s.metadata(Buffer.from('{"schema":"public","sequence":"seq","lastValue":"1"}\n'),'sequence'));
 assert.equal(s.metadata(Buffer.from('{"schema":"public","view":"v","populated":false,"rows":null,"sha256":null}\n'),'view')[0].populated,false);
});

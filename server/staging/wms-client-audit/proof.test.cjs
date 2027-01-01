'use strict';
const {test}=require('node:test'),a=require('node:assert/strict');
const impl=require('./proof.cjs'),{createFixture,render,period}=impl.testOnly;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const row={event_id:id(1),line_id:id(2),sku_id:id(3),kind:'receive',occurred_utc:'2026-01-01T01:02:03.123456Z',book_delta:'9223372036854775807',reserve_delta:'-12'};
const range={fromDay:'2026-01-01',untilDay:'2026-01-02'},actor={userId:id(8),country:'HT'},site=id(9),deny={code:'wms_audit_unavailable'};
test('detached hard-OFF, bounded closed-format period and strict privacy-minimized CSV',()=>{
 a.equal(impl.ENABLED,false);a.throws(()=>impl.create(),deny);
 a.deepEqual(period(range),range);
 for(const bad of [{...range,tenant:id(9)},{...range,untilDay:'2026-02-03'},{...range,fromDay:'2026-02-30'},{...range,untilDay:range.fromDay}])a.throws(()=>period(bad),deny);
 const csv=render([row],range.fromDay,range.untilDay).toString();
 a.equal(csv,'event_id,line_id,sku_id,kind,occurred_utc,book_delta,reserve_delta\r\n'+Object.values(row).join(',')+'\r\n');
 for(const bad of [{...row,actor_id:id(5)},{...row,reason:'private'},{...row,kind:'=HYPERLINK("http://invalid")'},{...row,book_delta:'=1'},{...row,occurred_utc:'2026-01-02T00:00:00.000000Z'}])a.throws(()=>render([bad],range.fromDay,range.untilDay),deny);
 a.throws(()=>render([row,row],range.fromDay,range.untilDay),deny);a.throws(()=>render(Array(2001).fill(row),range.fromDay,range.untilDay),deny);
});
test('new dedicated read-only snapshot before release, revoked scope returns no file, strict actor/custody scope',async()=>{
 const calls=[];let allowed=true;
 const pool={connect:async()=>{const index=calls.filter(x=>x[0]==='connect').length;calls.push(['connect',index]);return {query:async(sql,args)=>{
  calls.push([sql,index,args]);if(sql.includes('.export('))return {rows:[row]};if(sql.includes('.check_access('))return {rows:[{ok:allowed}]};return {rows:[]};
 },release:()=>calls.push(['release',index])};}};
 const run=createFixture(pool);
 const out=await run(actor,site,range);a.equal(out.rows,1);a.equal(out.headers['Cache-Control'],'private, no-store');a(out.bytes.toString().includes(row.event_id));
 a.deepEqual(calls.find(x=>x[0].includes('.export(')).slice(1),[0,[actor.userId,actor.country,site,range.fromDay,range.untilDay]]);
 a.deepEqual(calls.find(x=>x[0].includes('.check_access(')).slice(1),[1,[actor.userId,actor.country,site]]);
 a.equal(calls.filter(x=>x[0]==='BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY').length,2);
 allowed=false;await a.rejects(run(actor,site,range),deny);
 const before=calls.length;await a.rejects(run(actor,site,{...range,tenant:site}),deny);a.equal(calls.length,before);
});

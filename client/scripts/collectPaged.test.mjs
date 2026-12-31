import test from 'node:test';
import assert from 'node:assert/strict';
import { collectPaged,newestCareerActivityFirst } from '../src/utils/collectPaged.mjs';
test('older 51st pending record remains in customer lists',async()=>{
  const list=Array.from({length:51},(_,i)=>({id:i,status:i===50?'pending':'closed'}));
  const rows=await collectPaged(async({limit,offset})=>list.slice(offset,offset+limit),r=>r);
  assert.equal(rows.length,51);
  assert.equal(rows.filter(r=>r.status==='pending')[0].id,50);
});

test('201st application with sole pending offer reaches applicant badge',async()=>{
 const applications=Array.from({length:201},(_,id)=>({id,offers:id===200?[{status:'pending'}]:[]}));
 const rows=await collectPaged(async({limit,offset})=>applications.slice(offset,offset+limit),r=>r,200);
 assert.equal(rows.length,201);
 assert.equal(rows.reduce((sum,row)=>sum+row.offers.filter(o=>o.status==='pending').length,0),1);
});

test('immutable ID cursor keeps application 201 after a new offer changes its activity rank',async()=>{
 const records=Array.from({length:201},(_,i)=>({id:String(i+1),created_at:'2026-01-01',updated_at:'2026-01-01',offers:[]}));
 let pages=0;
 const rows=await collectPaged(async({limit,cursor})=>{
   if(pages++===1)records[0].offers=[{status:'pending',created_at:'2026-12-31'}];
   return records.filter(r=>!cursor||BigInt(r.id)<BigInt(cursor)).sort((a,b)=>Number(b.id)-Number(a.id)).slice(0,limit);
 },r=>r,200,{keyset:true,sort:newestCareerActivityFirst});
 assert.equal(rows.length,201);
 assert.equal(rows[0].id,'1');
 assert.equal(rows[0].offers[0].status,'pending');
});

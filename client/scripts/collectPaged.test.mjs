import test from 'node:test';
import assert from 'node:assert/strict';
import { collectPaged } from '../src/utils/collectPaged.mjs';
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

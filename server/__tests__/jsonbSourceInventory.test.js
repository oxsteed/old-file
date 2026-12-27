'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {inventory}=require('../scripts/generateJsonbSourceInventory');
test('candidate inventory is conservative, static-only and never returns source payloads',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'jsonb-source-fixture-'));
 try{
  fs.mkdirSync(path.join(root,'services'));fs.mkdirSync(path.join(root,'__tests__'));fs.mkdirSync(path.join(root,'migrations'));fs.mkdirSync(path.join(root,'node_modules'));
  fs.writeFileSync(path.join(root,'services','a.js'),"const secretFixture='sensitive fixture value'; const q='INSERT INTO public.task_records(payload) VALUES ($1)';");
  fs.writeFileSync(path.join(root,'services','b.js'),'const q="SELECT * FROM task_records";');
  fs.writeFileSync(path.join(root,'services','c.js'),'const unrelated_name = "task_records_suffix payload";');
  for(const f of ['__tests__/t.js','migrations/m.js','node_modules/n.js'])fs.writeFileSync(path.join(root,f),'UPDATE task_records SET payload = test');
  const r=inventory({tables:{'public.task_records':{payload:['S3','plaintext-debt','phase-jsonb',{jsonb:true,keyPathStatus:'unclassified-pending-jsonb-phase'}]},'public.unseen':{data:['S2','plaintext-debt','phase-jsonb',{jsonb:true}]}}},root);
  expect(r).toMatchObject({fields:2,sourceFiles:3});
  const a=r.entries.find(x=>x.table==='public.task_records');
  expect(a.literalMentionFiles).toEqual(['services/a.js']);expect(a.possibleSqlWriteFiles).toEqual(['services/a.js']);expect(a.tableOnlySqlReviewFiles).toEqual(['services/b.js']);
  expect(r.entries.find(x=>x.table==='public.unseen').disposition).toBe('no-static-candidate-not-proof-of-absence');
  expect(JSON.stringify(r)).not.toContain('sensitive fixture value');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

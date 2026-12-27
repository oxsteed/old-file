'use strict';
const fs=require('node:fs'),path=require('node:path');
const {OWNER_PROOF_ACTIVE,runOwner,testOnly}=require('../security/operationalSignatureCoverage');
const root=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
test('source review: digest is result type/id SHA-256 and runtime scan records only accepted clean scan',async()=>{
 expect(OWNER_PROOF_ACTIVE).toBe(false);const pool={connect:jest.fn()};await expect(runOwner({pool})).rejects.toThrow('source-disabled');expect(pool.connect).not.toHaveBeenCalled();
 const discover=read('controllers/discoverController.js');
 expect(discover).toMatch(/function fingerprintForResults\(results\)[\s\S]{0,230}r\.type\}:\$\{r\.id\}[\s\S]{0,200}createHash\('sha256'\)\.update\(sig\)\.digest\('hex'\)/);
 expect(discover).toMatch(/const contentSignature = fingerprintForResults\(visible\.slice\(0, 60\)\)/);
 for(const source of ['controllers/messageController.js','controllers/businessMessagingController.js']){
  const s=read(source);expect(s).toMatch(/scan && scan\.clean === true\) \{\s*await recordScan/);
 }
 const scanner=read('services/fileScanService.js');expect(scanner).toMatch(/clean: true, skipped: false, provider: 'clamav'/);
 expect(scanner).toContain("signature: 'eicar-test-signature'");
});
const p=process.env.OPERATIONAL_SIGNATURE_PGLITE_MODULE;
(p?test:test.skip)('actual canonical PostgreSQL bounded shape-only proof and read-only refusal',async()=>{
 const {PGlite}=require(p),pg=new PGlite();
 try{
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY)');
  await pg.exec(read('migrations/086_discover_search_alerts.sql'));
  await pg.exec(read('migrations/20261207143000_msg_media_scan_records.sql'));
  const user='10000000-0000-4000-8000-000000000001';
  await pg.query('INSERT INTO users VALUES($1)',[user]);
  const values=[null,'','a'.repeat(64),'not-an-operational-digest'];
  for(let i=0;i<values.length;i++)await pg.query("INSERT INTO discover_search_alerts(user_id,query,fingerprint,last_signature) VALUES($1,'synthetic',$2,$3)",[user,String(i),values[i]]);
  for(const [clean,signature]of [[true,null],[false,'eicar-test-signature'],[true,'unknown synthetic label']])await pg.query("INSERT INTO msg_media_scan_records(conversation_id,filename,provider,clean,signature) VALUES('fixture','fixture','static',$1,$2)",[clean,signature]);
  const r=await testOnly.verifyCoverage(pg,{batchSize:2,maxRowsPerTable:10});
  expect(r.classificationChangeApproved).toBe(false);expect(r.historicalWriterProof).toBe(false);
  expect(r['public.discover_search_alerts']).toEqual({checked:4,complete:true,nullValue:1,emptyValue:1,digestShape:1,unexpected:1});
  expect(r['public.msg_media_scan_records']).toEqual({checked:3,complete:true,nullValue:1,knownTestLabel:1,otherNonNull:1,nonClean:1,cleanNonNull:1});
  expect(JSON.stringify(r)).not.toMatch(/synthetic|fixture|not-an-operational-digest|eicar-test-signature/);
  const partial=await testOnly.verifyCoverage(pg,{batchSize:1,maxRowsPerTable:1});expect(partial['public.discover_search_alerts'].complete).toBe(false);
  let tried=false;const wrapped={query:async(sql,args)=>{if(sql.includes('FROM public.discover_search_alerts')&&!tried){tried=true;await expect(pg.query("UPDATE discover_search_alerts SET last_signature='never'")).rejects.toThrow();}return pg.query(sql,args);}};
  await expect(testOnly.verifyCoverage(wrapped)).rejects.toThrow('unavailable');expect(tried).toBe(true);
 }finally{await pg.close();}
},30000);

'use strict';
// Optional one-process clock proof. Requires test-only PGlite via NODE_PATH.
// Its in-memory clock follows this process. Never connect to a server or
// change the host clock to test effective pricing dates.
const {test}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const checks=require('./wmsClientChecks.cjs');

test('merchant custody, rate approval, unbilled events and deterministic day boundaries',async()=>{
  assert.equal(process.env.NODE_ENV,'test');
  // Preserve node-postgres int8 and numeric result types.
  const pg=new PGlite('memory://',{parsers:{20:value=>value,1700:value=>value}});
  const pool={connect:async()=>pool,release(){},query:async(sql,args)=>{
    if(!args&&sql.trim().replace(/;$/,'').includes(';'))return (await pg.exec(sql)).at(-1);
    const result=await pg.query(sql,args);
    return {...result,rowCount:result.affectedRows||result.rows.length};
  }};
  const actual=Date.now;
  try{
    for(const name of ['synthetic-base','physical-custody','floor-flows','outbound','synthetic-client','client-billing','capacity-reservations','capacity-rate-terms']){
      await pg.exec(fs.readFileSync(path.join(__dirname,'../staging/wms/'+name+'.sql'),'utf8'));
    }
    const advance=days=>{Date.now=()=>actual()+days*86400000;};
    await checks({pool,advance});
  }finally{
    Date.now=actual;
    await pg.close();
  }
});

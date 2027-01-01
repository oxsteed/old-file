'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'cancellationStatsRefresh.candidate.txt'),'utf8');
function load(external){
  const module={exports:{}};
  vm.runInNewContext(code,{module,require:name=>{
    if(name==='../db')return {};
    if(name==='../utils/externalSchemaMode')return {usesExternalRuntimeSchema:()=>external};
    throw Error('unexpected require');
  },Date,Object,Error});
  return module.exports;
}
async function run(){
  for(const external of [false,true]){
    const mod=load(external),calls=[],db={query:async(sql,args)=>{calls.push({sql,args:args&&Array.from(args)});return {rows:[]};}};
    await mod.refresh(db);
    assert.equal(calls.length,4);
    assert.equal(calls[0].sql,external?'SELECT public.refresh_customer_cancellation_stats()':'REFRESH MATERIALIZED VIEW customer_cancellation_stats');
    assert.equal(calls[2].sql,external?'SELECT public.refresh_helper_cancellation_stats()':'REFRESH MATERIALIZED VIEW helper_cancellation_stats');
    assert.match(calls[1].sql,/UPDATE mv_refresh_log SET/);
    assert.equal(calls[1].args[0],'customer_cancellation_stats');
    assert.equal(calls[3].args[0],'helper_cancellation_stats');
    const errors=[]; await assert.rejects(mod.refresh({query:async sql=>{errors.push(sql);throw Error('denied');}}),/denied/);
    assert.equal(errors.length,1);assert.equal(errors[0],calls[0].sql);
  }
  console.log('PASS legacy parity, exact fixed external wrappers, refresh failure no log advance or fallback');
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});

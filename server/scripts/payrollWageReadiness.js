'use strict';
// Owner-only CLI. No invocation without an explicit mode. Never run against
// production until the owner has reviewed the database, keys and writer release.
const {backfillPayrollWages,verifyPayrollWages}=require('../services/payrollWageReadiness');
async function main(){
  const args=process.argv.slice(2);
  const mode=args.shift();
  if(!['--verify','--backfill-dry-run','--backfill-apply'].includes(mode))throw new Error('Choose exactly one payroll wage readiness mode');
  const opts={};
  while(args.length){
    const name=args.shift(),value=args.shift();
    if(!['--batch-size','--max-batches'].includes(name)||!/^\d+$/.test(value||'')||(name==='--max-batches'&&mode==='--verify'))throw new Error('Invalid payroll wage readiness arguments');
    const key=name==='--batch-size'?'batchSize':'maxBatches';
    if(Object.hasOwn(opts,key))throw new Error('Duplicate payroll wage readiness argument');
    opts[key]=Number(value);
  }
  // Refuse source-off apply before loading/opening the database.
  if(mode==='--backfill-apply'&&!require('../security/payrollWageActivation').dualWrite)throw new Error('Payroll dual-write source gate is disabled');
  const db=require('../db');
  try{
    const report=mode==='--verify'?await verifyPayrollWages(db,opts):await backfillPayrollWages(db,{...opts,apply:mode==='--backfill-apply'});
    console.log(JSON.stringify(report,null,2));
    if(mode==='--verify'&&!report.strictReadReady)process.exitCode=1;
    if(report.errors>0)process.exitCode=1;
  }finally{await db.end();}
}
main().catch(()=>{console.error('Payroll wage readiness unavailable; check mode, explicit keys and database scope.');process.exitCode=1;});

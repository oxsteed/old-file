'use strict';
// Dedicated explicit owner invocation: read-only, bounded, no mutation mode.
const {requireExplicitEinKeys,verifyBusinessEinCoverage}=require('../security/businessEinCoverage');
function parseArgs(args){
 const modes=args.filter(v=>v==='--verify'||v==='--plan');
 if(modes.length!==1)throw new Error('Choose exactly one read-only mode');
 const opts={mode:modes[0].slice(2)};
 for(let i=0;i<args.length;i++){
  if(args[i]==='--batch-size'||args[i]==='--max-batches'){
   const k=args[i]==='--batch-size'?'batchSize':'maxBatches';
   if(opts[k]!==undefined||!/^\d+$/.test(args[i+1]||''))throw new Error('Invalid proof bound');
   opts[k]=Number(args[++i]);
  }else if(!['--verify','--plan'].includes(args[i]))throw new Error('Unknown proof option');
 }
 if(opts.batchSize!==undefined&&(opts.batchSize<1||opts.batchSize>500)||
    opts.maxBatches!==undefined&&(opts.maxBatches<1||opts.maxBatches>100))throw new Error('Invalid proof bound');
 return opts;
}
async function main(args=process.argv.slice(2)){
 let db;
 try{
  const opts=parseArgs(args);
  requireExplicitEinKeys(); // reject before resolving any DB connection
  db=require('../db');
  const report=await verifyBusinessEinCoverage(db,opts);
  console.log(JSON.stringify(report));
  return report.zeroCoverageDebt?0:1;
 }catch{
  console.error('EIN proof refused or failed (no row data printed).');return 1;
 }finally{if(db)await db.end();}
}
if(require.main===module)main().then(code=>{process.exitCode=code;}).catch(()=>{console.error('EIN proof failed to close.');process.exitCode=1;});
module.exports={parseArgs,main};

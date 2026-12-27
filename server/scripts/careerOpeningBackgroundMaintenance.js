'use strict';
// Owner-only manual command. No default apply, no activation, no key output.
const args=process.argv.slice(2);
if(args.some(a=>!['--dry-run','--apply','--verify'].includes(a))||args.length!==1){
 console.error('Usage: node server/scripts/careerOpeningBackgroundMaintenance.js --dry-run|--apply|--verify');process.exitCode=2;
}else{
 const mode=args[0],maintenance=require('../security/careerOpeningBackgroundMaintenance');
 const db=require('../db');
 (async()=>{
   try{
     const options={batchSize:process.env.BATCH_SIZE,maxBatches:process.env.MAX_BATCHES};
     const report=mode==='--verify'?await maintenance.verify(db,options):await maintenance.backfill(db,{...options,apply:mode==='--apply'});
     console.log(JSON.stringify(report,null,2));
     if(report.errors||mode==='--apply'&&report.remaining!==0||mode==='--verify'&&!report.zeroOpeningBackgroundCoverageDebt)process.exitCode=1;
   }catch{console.error('Opening background maintenance failed');process.exitCode=1;}
   finally{await db.end();}
 })();
}

'use strict';
const args=process.argv.slice(2);
if(args.length!==1||!['--dry-run','--apply','--rotate','--verify'].includes(args[0])){
 console.error('Usage: node server/scripts/careerOfferCompensationMaintenance.js --dry-run|--apply|--rotate|--verify');process.exitCode=2;
}else if(!require('../security/careerOfferCompensationActivation').ownerMaintenance||(['--apply','--rotate'].includes(args[0])&&!require('../security/careerOfferCompensationActivation').dualWrite)){
 console.error('Career offer compensation owner maintenance disabled');process.exitCode=1;
}else{
 const mode=args[0].slice(2),maintenance=require('../security/careerOfferCompensationMaintenance'),db=require('../db');
 (async()=>{
  try{
   const options={batchSize:process.env.BATCH_SIZE,maxBatches:process.env.MAX_BATCHES};
   const report=mode==='verify'?await maintenance.verify(db,options):await maintenance.maintain(db,{mode,...options});
   console.log(JSON.stringify(report,null,2));
   if(report.errors||(mode==='apply'||mode==='rotate')&&report.remaining!==0||mode==='verify'&&!report.strictReadReady)process.exitCode=1;
  }catch{console.error('Career offer compensation maintenance failed');process.exitCode=1;}
  finally{await db.end();}
 })();
}

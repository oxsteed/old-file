'use strict';
const {backfillLegacyUserBackground,verifyLegacyUserBackground,requireExplicitKeys}=require('../security/legacyUserBackgroundArchive');
function parseArgs(args){
 const modes=args.filter(arg=>['--dry-run','--apply','--verify'].includes(arg));
 if(modes.length!==1)throw Error('Choose exactly one archive mode');
 const opts={};
 for(let i=0;i<args.length;i++){
  const arg=args[i];
  if(arg==='--batch-size'||arg==='--max-batches'){
   const key=arg==='--batch-size'?'batchSize':'maxBatches';
   if(opts[key]!==undefined||!/^\d+$/.test(args[i+1]||''))throw Error('Invalid batch option');
   opts[key]=Number(args[++i]);if(opts[key]<1||opts[key]>(key==='batchSize'?500:100))throw Error('Invalid batch option');
  }else if(!['--dry-run','--apply','--verify','--ack-derived-only'].includes(arg))throw Error('Unknown archive option');
 }
 if(modes[0]==='--apply'&&!args.includes('--ack-derived-only'))throw Error('Apply requires explicit derived-copy acknowledgement');
 return {mode:modes[0],opts};
}
async function main(args=process.argv.slice(2)){
 let db;
 try{
  const {mode,opts}=parseArgs(args);
  if(mode!=='--dry-run')requireExplicitKeys();
  db=require('../db');
  const report=mode==='--verify'?await verifyLegacyUserBackground(db,opts):await backfillLegacyUserBackground(db,{...opts,apply:mode==='--apply'});
  console.log(JSON.stringify(report));
  return mode==='--verify'?(report.zeroArchiveCoverageDebt?0:1):report.errors||(mode==='--apply'&&report.remaining)?1:0;
 }catch{console.error('Legacy background archive refused or failed; no record details printed.');return 1;}
 finally{if(db)await db.end();}
}
if(require.main===module)main().then(code=>{process.exitCode=code;}).catch(()=>{console.error('Legacy background archive failed to close.');process.exitCode=1;});
module.exports={parseArgs,main};

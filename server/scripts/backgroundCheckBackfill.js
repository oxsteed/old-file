'use strict';
const {backfillBackgroundChecks,verifyBackgroundChecks}=require('../security/backgroundCheckBackfill');
const {requireExplicitBackgroundKeys}=require('../security/backgroundCheckIdentity');
function parseArgs(args){
  const modes=args.filter(arg=>['--dry-run','--verify','--apply'].includes(arg));
  if(modes.length!==1)throw Error('Choose exactly one mode');
  const opts={};
  for(let i=0;i<args.length;i++){
    const arg=args[i];
    if(['--batch-size','--max-batches'].includes(arg)){
      const k=arg==='--batch-size'?'batchSize':'maxBatches';
      if(opts[k]!==undefined||!/^\d+$/.test(args[i+1]||''))throw Error('Invalid batch option');
      opts[k]=Number(args[++i]);
      if(opts[k]<1||opts[k]>(k==='batchSize'?500:100))throw Error('Invalid batch option');
    }else if(!['--dry-run','--verify','--apply','--ack-legacy-dual-write'].includes(arg))throw Error('Unknown option');
  }
  if(modes[0]==='--apply'&&!args.includes('--ack-legacy-dual-write'))throw Error('Apply requires explicit acknowledgement');
  return {mode:modes[0],opts};
}
async function main(args=process.argv.slice(2)){
  let db;
  try{
    const {mode,opts}=parseArgs(args);
    if(mode!=='--dry-run')requireExplicitBackgroundKeys();
    db=require('../db');
    const report=mode==='--verify'?await verifyBackgroundChecks(db,opts):await backfillBackgroundChecks(db,{...opts,apply:mode==='--apply'});
    console.log(JSON.stringify(report));
    return mode==='--verify'?(report.zeroCoverageDebt?0:1):report.errors||(mode==='--apply'&&report.remaining)?1:0;
  }catch{console.error('Background identifier backfill refused or failed; no record details printed.');return 1;}
  finally{if(db)await db.end();}
}
if(require.main===module)main().then(code=>{process.exitCode=code;}).catch(()=>{console.error('Background backfill failed to close.');process.exitCode=1;});
module.exports={parseArgs,main};

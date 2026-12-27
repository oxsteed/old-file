'use strict';
const {maintainBusinessClientAddress,verifyBusinessClientAddress}=require('../security/businessClientAddressMaintenance');
const {requireAddressKeys}=require('../security/businessClientAddress');
function parseArgs(args){
 const modes=args.filter(arg=>['--dry-run','--apply','--verify','--rotate'].includes(arg));
 if(modes.length!==1)throw Error('Choose exactly one address maintenance mode');
 const opts={};
 for(let i=0;i<args.length;i++){
  const arg=args[i];
  if(arg==='--batch-size'||arg==='--max-batches'){
   const key=arg==='--batch-size'?'batchSize':'maxBatches';
   if(opts[key]!==undefined||!/^\d+$/.test(args[i+1]||''))throw Error('Invalid batch');
   opts[key]=Number(args[++i]);if(opts[key]<1||opts[key]>(key==='batchSize'?500:100))throw Error('Invalid batch');
  }else if(!['--dry-run','--apply','--verify','--rotate','--ack-ciphertext-only'].includes(arg))throw Error('Unknown maintenance option');
 }
 if(['--apply','--rotate'].includes(modes[0])&&!args.includes('--ack-ciphertext-only'))throw Error('Explicit ciphertext-only acknowledgement required');
 return {mode:modes[0].slice(2),opts};
}
async function main(args=process.argv.slice(2)){
 let db;
 try{
  const {mode,opts}=parseArgs(args);
  if(mode!=='dry-run')requireAddressKeys();
  db=require('../db');
  const report=mode==='verify'?await verifyBusinessClientAddress(db,opts):await maintainBusinessClientAddress(db,{...opts,mode});
  console.log(JSON.stringify(report));
  return mode==='verify'?(report.zeroAddressCoverageDebt?0:1):report.errors||(['apply','rotate'].includes(mode)&&report.remaining)?1:0;
 }catch{console.error('Business client address maintenance refused or failed; no record details printed.');return 1;}
 finally{if(db)await db.end();}
}
if(require.main===module)main().then(code=>{process.exitCode=code;}).catch(()=>{console.error('Business client address maintenance failed to close.');process.exitCode=1;});
module.exports={parseArgs,main};

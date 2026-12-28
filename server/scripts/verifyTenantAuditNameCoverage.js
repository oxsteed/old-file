#!/usr/bin/env node
'use strict';
const fields=require('../security/verifyTenantAuditName');
function args(input){
 const config={};
 for(let i=0;i<input.length;i++){
  const flag=input[i];
  if(flag==='--verify'||flag==='--backfill'||flag==='--rotate'){
   if(config.mode)throw new Error('Choose exactly one mode');config.mode=flag.slice(2);
  }else if(['--limit','--max-batches','--after'].includes(flag)){
   const value=input[++i];if(!value||value.startsWith('--'))throw new Error('Missing bounded option');
   const key={'--limit':'limit','--max-batches':'maxBatches','--after':'afterId'}[flag];
   if(Object.hasOwn(config,key))throw new Error('Duplicate option');config[key]=value;
  }else throw new Error('Unknown argument');
 }
 if(!config.mode)throw new Error('Explicit mode required');
 if(config.mode==='verify'&&config.afterId!==undefined)throw new Error('Complete proof cannot begin mid-census');
 if(config.mode!=='verify'&&config.maxBatches!==undefined)throw new Error('Apply mode is one bounded batch');
 return config;
}
async function main(input=process.argv.slice(2)){
 const config=args(input);
 if(config.mode!=='verify'&&!fields.activation.ownerBackfill)throw new Error('Owner backfill and rotation are source-disabled');
 const db=require('../db');
 try{
  const result=config.mode==='verify'?await fields.verifyCoverage(db,config):config.mode==='backfill'?await fields.backfillBatch(db,config):await fields.rotateBatch(db,config);
  // The helper returns only count-only evidence and an operational UUID
  // cursor for single-batch modes; never log original or decrypted names.
  console.log(JSON.stringify(result,null,2));
 }finally{await db.end();}
}
if(require.main===module)main().catch(()=>{console.error('Verify tenant audit name operation failed or disabled');process.exitCode=1;});
module.exports={args,main};

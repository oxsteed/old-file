'use strict';
// Owner-operated, code-only. No database import until explicit mode and
// staged apply gate are checked; never prints record keys or actual values.
const {backfillFeatureLicenses,verifyFeatureLicenses}=require('../services/featureLicenseReadiness');
const {auditMirrorProtected}=require('../security/featureLicenseFields');
const activation=require('../security/featureLicenseActivation');
async function main(){
  const args=process.argv.slice(2),mode=args.shift();
  if(!['--verify','--backfill-dry-run','--backfill-apply'].includes(mode))throw new Error('Explicit mode required');
  const opts={};
  while(args.length){
    const name=args.shift(),value=args.shift();
    if(!['--batch-size','--max-batches'].includes(name)||!/^\d+$/.test(value||'')||(name==='--max-batches'&&mode==='--verify'))throw new Error('Invalid arguments');
    const key=name==='--batch-size'?'batchSize':'maxBatches';
    if(Object.hasOwn(opts,key))throw new Error('Duplicate argument');
    opts[key]=Number(value);
  }
  if(mode==='--backfill-apply'&&(!activation.dualWrite||!auditMirrorProtected()))throw new Error('Activation blocker');
  const db=require('../db');
  try{
    const result=mode==='--verify'?await verifyFeatureLicenses(db,opts):await backfillFeatureLicenses(db,{...opts,apply:mode==='--backfill-apply'});
    console.log(JSON.stringify(result,null,2));
    if((mode==='--verify'&&!result.activationCandidate)||result.errors>0)process.exitCode=1;
  }finally{await db.end();}
}
main().catch(()=>{console.error('Feature license readiness unavailable; check explicit mode, identity key and review state.');process.exitCode=1;});

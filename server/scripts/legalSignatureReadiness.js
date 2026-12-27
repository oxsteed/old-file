'use strict';
// Owner-operated only. No DB import before explicit mode/apply gate, and
// no record identifiers, signature values, ciphertext or errors in output.
const {backfillLegalSignatures,verifyLegalSignatures}=require('../services/legalSignatureReadiness');
const {auditMirrorProtected,freshAcceptanceSchemaReady}=require('../security/legalSignatureFields');
const activation=require('../security/legalSignatureActivation');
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
  if(mode==='--backfill-apply'&&(!activation.dualWrite||!auditMirrorProtected()||!freshAcceptanceSchemaReady()))throw new Error('Activation blocker');
  const db=require('../db');
  try{
    const result=mode==='--verify'?await verifyLegalSignatures(db,opts):await backfillLegalSignatures(db,{...opts,apply:mode==='--backfill-apply'});
    console.log(JSON.stringify(result,null,2));
    if((mode==='--verify'&&!result.activationCandidate)||result.errors>0)process.exitCode=1;
  }finally{await db.end();}
}
main().catch(()=>{console.error('Legal signature readiness unavailable; check explicit mode, identity key and review state.');process.exitCode=1;});

'use strict';
const {runOwnerW9SignatureCoverage}=require('../security/w9SignatureCoverage');
(async()=>{
  const mode=process.argv[2]==='--verify'?'verify':process.argv[2]==='--plan'?'plan':null;
  if(!mode||process.argv.length!==3)throw new Error('Invalid W9 signature proof invocation');
  const report=await runOwnerW9SignatureCoverage({mode});
  console.log(JSON.stringify(report,null,2));
  process.exit(report.complete&&report.zeroCoverageDebt?0:1);
})().catch(()=>{
  console.error('W9 signature owner proof is disabled or unavailable; no usable proof');
  process.exit(1);
});

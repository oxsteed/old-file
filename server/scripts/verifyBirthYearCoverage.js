'use strict';
const {runOwnerVerifyBirthYearCoverage}=require('../security/verifyBirthYearCoverage');
(async()=>{
  const mode=process.argv[2]==='--verify'?'verify':process.argv[2]==='--plan'?'plan':null;
  if(!mode||process.argv.length!==3)throw new Error('Invalid Verify birth-year proof invocation');
  const report=await runOwnerVerifyBirthYearCoverage({mode});
  console.log(JSON.stringify(report,null,2));
  process.exit(report.complete&&report.zeroCoverageDebt?0:1);
})().catch(()=>{
  console.error('Verify birth-year owner proof is disabled or unavailable; no usable proof');
  process.exit(1);
});

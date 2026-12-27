'use strict';

/** Disabled owner CLI; no connection or production values before future review. */
const { runOwnerPlateCoverage } = require('../security/vehiclePlateCoverage');
(async()=>{
  const mode=process.argv[2]==='--plan'?'plan':process.argv[2]==='--verify'?'verify':null;
  if(!mode||process.argv.length!==3)throw new Error('Invalid owner plate proof invocation');
  const report=await runOwnerPlateCoverage({mode});
  console.log(JSON.stringify(report,null,2));
  process.exit(report.complete&&report.zeroCoverageDebt?0:1);
})().catch(()=>{
  console.error('Vehicle plate owner proof is disabled or unavailable; no usable proof');
  process.exit(1);
});

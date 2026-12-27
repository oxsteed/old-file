'use strict';
const {runOwnerMaintenance}=require('../security/tradesDiagnosticAddressEncryption');
(async()=>{
  const mode=process.argv[2]?.replace(/^--/,'');
  if(process.argv.length!==3||!['verify','apply','rotate'].includes(mode))throw new Error('Invalid maintenance mode');
  const report=await runOwnerMaintenance({mode});
  console.log(JSON.stringify(report,null,2));
  process.exit(mode==='verify'&&!report.ready||mode!=='verify'&&report.invalid?1:0);
})().catch(()=>{
  console.error('Trades diagnostic address owner maintenance is disabled or unavailable; no usable proof');
  process.exit(1);
});

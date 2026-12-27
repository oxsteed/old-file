'use strict';
const {runOwnerMaintenance}=require('../security/pendingRegistrationAddressEncryption');
(async()=>{
  const mode=process.argv[2]?.replace(/^--/,'');
  if(process.argv.length!==4||process.argv[3]!=='--owner-approved-bounded-run'||!['verify','apply','rotate'].includes(mode))throw new Error('Invalid Pending registration address maintenance mode');
  const report=await runOwnerMaintenance({mode});
  console.log(JSON.stringify(report,null,2));
  process.exit(mode==='verify'&&!report.ready||mode!=='verify'&&report.invalid?1:0);
})().catch(()=>{
  console.error('Pending registration address owner maintenance is disabled or unavailable; no usable proof');
  process.exit(1);
});

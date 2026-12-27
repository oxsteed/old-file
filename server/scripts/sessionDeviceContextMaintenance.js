'use strict';
const {runOwnerMaintenance}=require('../security/sessionDeviceContextEncryption');
(async()=>{
  const mode=process.argv[2]?.replace(/^--/,'');
  if(process.argv.length!==3||!['verify','verify-transition','apply','rotate'].includes(mode))throw new Error('Invalid owner maintenance mode');
  const report=await runOwnerMaintenance({mode:mode==='verify-transition'?'verify':mode});console.log(JSON.stringify(report,null,2));
  process.exit((mode==='verify'&&!report.ready)||(mode==='verify-transition'&&!report.transitionalReady)||(!mode.startsWith('verify')&&report.invalid)?1:0);
})().catch(()=>{console.error('Session device context owner maintenance disabled or unavailable; no usable proof');process.exit(1);});

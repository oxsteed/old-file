'use strict';
const {runOwnerMaintenance}=require('../security/sanctionsListBirthDatesEncryption');
(async()=>{
  const kind=process.argv[2],mode=process.argv[3]?.replace(/^--/,'');
  if(process.argv.length!==4||!['custom','list'].includes(kind)||!['verify','apply','rotate'].includes(mode))throw new Error('Invalid maintenance mode');
  const report=await runOwnerMaintenance({kind,mode});
  console.log(JSON.stringify(report,null,2));
  process.exit(mode==='verify'&&!report.ready||mode!=='verify'&&report.invalid?1:0);
})().catch(()=>{
  console.error('Sanctions list birth-date owner maintenance is disabled or unavailable; no usable proof');
  process.exit(1);
});

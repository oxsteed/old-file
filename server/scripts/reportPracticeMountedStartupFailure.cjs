'use strict';
// Parse only fixed allowlisted readiness labels in disposable app logs.
// No raw log lines, exception messages, SQL, URLs, values or credentials.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const CHECKS=new Set(['release','productionConfiguration','database','migrations','adminControlPlane','redis','creditLedger','creditRail','statementArtifacts','disk','realtime','workers','traffic','shutdown']);
const STAGES=new Map([
  ['All required environment variables present','environment-verified'],
  ['Encryption keyring validated','keyring-verified'],
  ['Redis: connected','redis-connected'],
  ['Practice database isolation verified before traffic','practice-isolation-verified'],
  ['Unsafe production environment configuration','environment-refused'],
  ['Missing required environment variables','required-environment-missing'],
  ['Fatal server error','fatal-startup'],
]);
const SIGNALS=new Map([
  ['Web replacements require shared Redis for cross-process realtime and session coordination.','shared-redis-required'],
  ['Realtime coordination is not ready; application startup refused.','realtime-refused'],
  ['Practice runtime is connected to an unexpected database','practice-db-refused'],
  ['Practice runtime must use the configured non-owner application database role without row-security bypass','practice-role-refused'],
  ['Practice application role owns database relations','practice-role-owns-relations'],
  ['Practice views can bypass world isolation','practice-view-refused'],
  ['Practice role can execute an owner-privileged routine','practice-routine-refused'],
  ['Server error monitoring is required before enabling OxSteed Credit','credit-monitoring-required'],
  ['release identifier is missing','release-identifier-required'],
  ['Neither apiKey nor config.authenticator provided','provider-key-missing'],
]);
function parseReport(text,root){
  const stages=new Set(),signals=new Set(),failedChecks=new Set(),sourceFrames=new Set();
  const prefix='Application dependencies are not ready: ';
  function inspect(value){
    if(typeof value!=='string')return;
    if(SIGNALS.has(value))signals.add(SIGNALS.get(value));
    if(value.startsWith(prefix)){
      try{
        const checks=JSON.parse(value.slice(prefix.length));
        for(const [name,state] of Object.entries(checks)){
          if(!CHECKS.has(name)||state?.ok!==false||state.requiredForTraffic===false)continue;
          failedChecks.add(name);
          if(SIGNALS.has(state.error))signals.add(SIGNALS.get(state.error));
        }
      }catch{signals.add('readiness-refused-unparseable');}
    }
    // Only existing server source files under the exact fixture checkout;
    // emit the repository-relative path and numeric line, not stack text.
    const escaped=root.replace(/[.*+?^\${}()|[\]\\]/g,'\\$&');
    const re=new RegExp(escaped+'/(server/[A-Za-z0-9_./-]+[.]js):(\\d{1,6}):(\\d{1,5})','g');
    for(const match of value.matchAll(re)){
      const file=path.resolve(root,match[1]);
      if(file.startsWith(root+'/server/')&&fs.existsSync(file)&&!match[1].includes('/node_modules/')&&sourceFrames.size<8)sourceFrames.add(match[1]+':'+match[2]);
    }
  }
  for(const line of text.split('\n')){
    let row;try{row=JSON.parse(line);}catch{inspect(line);continue;}
    if(STAGES.has(row.msg))stages.add(STAGES.get(row.msg));
    inspect(row.error);inspect(row.err?.message);inspect(row.stack);inspect(row.err?.stack);inspect(row.msg);
  }
  return {fixture:'mounted-startup-diagnostic',stages:[...stages],signals:[...signals],failedChecks:[...failedChecks],sourceFrames:[...sourceFrames]};
}
if(require.main===module){
  try{
    assert.ok(process.argv.includes('--report-disposable-startup')&&process.env.PRACTICE_NATIVE_DISPOSABLE==='true'&&process.env.PRACTICE_NO_EGRESS_NET===fs.readlinkSync('/proc/self/ns/net'));
    const root=fs.realpathSync(process.env.PRACTICE_DISPOSABLE_ROOT),file=fs.realpathSync(path.join(root,'app.log'));
    assert.equal(path.dirname(file),root);assert.ok(fs.statSync(file).size<10*1024*1024);
    console.log(JSON.stringify(parseReport(fs.readFileSync(file,'utf8'),path.resolve(__dirname,'../..'))));
  }catch{console.error('Mounted startup diagnostic refused');process.exitCode=1;}
}
module.exports={parseReport};

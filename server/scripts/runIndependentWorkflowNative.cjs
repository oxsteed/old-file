'use strict';
// Mandatory native checks on separate random disposable clones. No shared
// fixture state, live data, payment or email/provider I/O. Never force-drop.
const { randomBytes }=require('node:crypto');
const { spawn }=require('node:child_process');
const path=require('node:path');
const { templateUrl }=require('./pass6ScheduleDbGuard.cjs');
const suites=[
  ['fin_data_','scripts/independentFinanceRegression.cjs'],
  ['rst_audit_','scripts/verify-independent-rst.cjs'],
  ['exp_audit_','scripts/verify-independent-exp.cjs'],
  ['restaurant_upload_','scripts/verify-restaurant-media-upload-intent.cjs'],
  ['funding_proof_','scripts/restaurantFundingProofNative.cjs'],
];
function runChild(file,url) {
  // Pass only the runtime environment needed to execute synthetic fixtures.
  // Never inherit production provider credentials or active DB/TLS overrides.
  const env={NODE_ENV:'test',LOG_LEVEL:'error',DATABASE_URL:url.href,
    ENCRYPTION_KEY:randomBytes(32).toString('hex'),JWT_SECRET:randomBytes(32).toString('hex')};
  for(const key of ['PATH','HOME','TMPDIR','LD_LIBRARY_PATH','LANG','LC_ALL']) if(process.env[key]) env[key]=process.env[key];
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[file],{cwd:path.resolve(__dirname,'..'),env,stdio:'inherit'});
    const timer=setTimeout(()=>child.kill('SIGKILL'),240000);
    child.once('error',error=>{clearTimeout(timer);reject(error)});
    child.once('exit',(code,signal)=>{clearTimeout(timer);code===0?resolve():reject(Error(file+' failed: '+(signal||code)))});
  });
}
async function main({raw=process.env.STATEMENT_TEST_DATABASE_URL,nodeEnv=process.env.NODE_ENV,Client=require('pg').Client,execute=runChild,suffix=()=>randomBytes(8).toString('hex'),sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
  if(nodeEnv!=='test')throw Error('NODE_ENV=test is required');
  const template=templateUrl(raw);
  if(template.searchParams.getAll('sslmode').length>1)throw Error('Duplicate sslmode');
  const admin=new URL(template);admin.pathname='/postgres';
  const db=new Client({connectionString:admin.href});await db.connect();
  try{
    for(const [prefix,file] of suites){
      const id=suffix();if(!/^[a-f0-9]{16}$/.test(id))throw Error('Invalid clone suffix');
      const name=prefix+id,url=new URL(template);url.pathname='/'+name;let created=false;
      try{
        for(let attempt=0;;attempt++){
          try{await db.query('CREATE DATABASE "'+name+'" TEMPLATE credit_statement_test');created=true;break}
          catch(err){if(err.code!=='55006'||attempt>=4)throw err;await sleep(1000)}
        }
        await execute(file,url);
      }finally{if(created)await db.query('DROP DATABASE "'+name+'"')}
    }
  }finally{await db.end()}
}
if(require.main===module)main().catch(err=>{console.error(err);process.exitCode=1});
module.exports={main};

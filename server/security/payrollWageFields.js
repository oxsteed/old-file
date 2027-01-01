'use strict';
const {loadKeyring,deriveBootstrapDek,encryptValue,decryptValue,classifyCiphertext}=require('../utils/encryptionKeyring');
const activation=require('./payrollWageActivation');

const COLUMN='hourly_wage_cents_encrypted';
const CONTEXT=Object.freeze({purpose:'payroll',table:'restaurant_pay_run_lines',column:COLUMN});
const PREFIX='hourly-wage-cents:v1:';
const MIN=-2147483648,MAX=2147483647;
// Exact schema projection, excluding the wage and its shadow. No ciphertext
// or legacy rate is selected by strict non-wage readers.
const BASE_COLUMNS=Object.freeze([
  'id','pay_run_id','staff_user_id','staff_label','regular_hours','overtime_hours','doubletime_hours',
  'regular_wages_cents','overtime_wages_cents','doubletime_wages_cents','wages_cents',
  'meal_break_premium_cents','predictability_premium_cents','unpriced_premium_hours',
  'gross_tips_cents','tip_out_cents','tip_in_cents','net_tips_cents','total_pay_cents',
  'location_id','carry_forward_source_run_id','carry_forward_kind','created_at',
]);
function unavailable(){
  const error=new Error('Payroll wage encryption unavailable; review required');
  error.code='payroll_wage_encryption_unavailable';
  error.statusCode=503;
  return error;
}
function canonicalWage(value){
  if(value===null)return null;
  if(typeof value!=='number'&&typeof value!=='string')throw unavailable();
  if(typeof value==='string'&&!/^-?(?:0|[1-9][0-9]*)$/.test(value))throw unavailable();
  const n=Number(value);
  if(!Number.isInteger(n)||n<MIN||n>MAX)throw unavailable();
  return n===0?0:n;
}
function binding(rowId){
  const s=typeof rowId==='bigint'||typeof rowId==='number'||typeof rowId==='string'?String(rowId):'';
  if(!/^-?(?:0|[1-9][0-9]{0,18})$/.test(s)||BigInt(s)<-9223372036854775808n||BigInt(s)>9223372036854775807n
    ||(typeof rowId==='number'&&!Number.isSafeInteger(rowId)))throw unavailable();
  return {...CONTEXT,rowId:s};
}
// Staged payroll reader/writer require a real dedicated active key, not
// a wrapped bootstrap key merely renamed or a reused KEK/legacy secret.
function explicitPayrollKey(env=process.env){
  try{
    const ring=loadKeyring(env),active=ring.activeByPurpose.get('payroll');
    if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId.includes('bootstrap'))throw unavailable();
    const kek=Buffer.from(env.OXSTEED_KEK.trim(),'hex');
    const legacy=env.ENCRYPTION_KEY?(/^[a-f0-9]{64}$/i.test(env.ENCRYPTION_KEY.trim())?Buffer.from(env.ENCRYPTION_KEY.trim(),'hex'):null):null;
    if((env.ENCRYPTION_KEY&&!legacy)||(legacy&&legacy.equals(kek))||active.dek.equals(kek)||active.dek.equals(deriveBootstrapDek(kek,'payroll'))
      ||(legacy&&(active.dek.equals(legacy)||active.dek.equals(deriveBootstrapDek(legacy,'payroll')))))throw unavailable();
    const unique=new Set();
    for(const record of ring.keys.values()){
      const material=record.dek.toString('hex');
      if(unique.has(material))throw unavailable();
      unique.add(material);
    }
    return active.keyId;
  }catch(_){throw unavailable();}
}
function encryptHourlyWage(rowId,value,env=process.env){
  const wage=canonicalWage(value);
  const active=explicitPayrollKey(env);
  try{const result=encryptValue(PREFIX+(wage===null?'null':String(wage)),binding(rowId),env);
    if(classifyCiphertext(result).keyId!==active)throw unavailable();return result;}
  catch(_){throw unavailable();}
}
function decryptHourlyWage(rowId,ciphertext,env=process.env){
  explicitPayrollKey(env);
  try{
    if(classifyCiphertext(ciphertext).format!=='v2')throw unavailable();
    const payload=decryptValue(ciphertext,binding(rowId),env);
    if(!payload.startsWith(PREFIX))throw unavailable();
    const stored=payload.slice(PREFIX.length);
    if(stored==='null')return null;
    const n=canonicalWage(stored);
    if(String(n)!==stored)throw unavailable();
    return n;
  }catch(_){throw unavailable();}
}
function payRunLineProjection(alias='',{includeWage=true,strict=activation.strictRead}={}){
  if(alias&&!/^[a-z][a-z0-9_]*$/.test(alias))throw unavailable();
  const prefix=alias?alias+'.':'';
  // Source-off path preserves the old schema/query until gate release.
  if(includeWage&&!strict)return prefix+'*';
  const fields=[...BASE_COLUMNS,...(includeWage?[COLUMN]:[])];
  return fields.map(c=>prefix+c).join(', ');
}
function hydratePayRunLine(row,{strict=activation.strictRead,env=process.env}={}){
  if(!row)return row;
  const {[COLUMN]:ciphertext,...result}=row;
  if(strict){
    // No legacy fallback, including authenticated NULL. The caller uses
    // the exact same numeric/null interface and existing financial guards.
    result.hourly_wage_cents=decryptHourlyWage(row.id,ciphertext,env);
  }
  return result;
}
function hydratePayRunLines(rows,options){
  return rows.map(row=>hydratePayRunLine(row,options));
}
async function stagePayRunLineWage(client,value,{dualWrite=activation.dualWrite,env=process.env}={}){
  if(!dualWrite)return null;
  // Authenticate configuration before sequence allocation. A failed write
  // may leave a normal sequence gap; no line or payroll mutation follows.
  explicitPayrollKey(env);
  canonicalWage(value);
  const {rows:[row]}=await client.query("SELECT nextval(pg_get_serial_sequence('public.restaurant_pay_run_lines','id'))::text AS id");
  return {id:binding(row?.id).rowId,ciphertext:encryptHourlyWage(row.id,value,env)};
}
async function assertPayRunWageIntegrity(client,payRunId,{strict=activation.strictRead,env=process.env}={}){
  if(!strict)return;
  // Even an empty run must not establish false readiness without the key.
  explicitPayrollKey(env);
  // Caller already locks the exact parent run. Share-lock the immutable
  // line rows so a ciphertext rotation cannot race this approval/release.
  // Retained plaintext is the canonical migration source; authentication
  // alone cannot detect a valid-AAD but stale or wrong wage. Use it only
  // for exact signed-int/null congruence, never as a read fallback or DTO.
  // Plaintext retirement requires a separate reviewed integrity protocol.
  const {rows}=await client.query(`SELECT id,hourly_wage_cents,${COLUMN} FROM restaurant_pay_run_lines WHERE pay_run_id=$1 ORDER BY id FOR SHARE`,[payRunId]);
  for(const row of rows){
    const encrypted=decryptHourlyWage(row.id,row[COLUMN],env);
    if(encrypted!==canonicalWage(row.hourly_wage_cents))throw unavailable();
  }
}
module.exports={COLUMN,CONTEXT,BASE_COLUMNS,canonicalWage,explicitPayrollKey,encryptHourlyWage,decryptHourlyWage,
  payRunLineProjection,hydratePayRunLine,hydratePayRunLines,stagePayRunLineWage,assertPayRunWageIntegrity};

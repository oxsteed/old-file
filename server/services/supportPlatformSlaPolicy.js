'use strict';
const pool=require('../db');
const AppError=require('../utils/appError');
const {withTransaction}=require('../utils/transaction');
const {logAdminAction}=require('./auditService');
const AREAS=Object.freeze(['money_credit','jobs_bookings','food_restaurant','business','account_verification','logistics_stations','technical','safety','other']);
const PRIORITIES=Object.freeze(['urgent','high','normal','low']);
const FIELDS=['claimMinutes','firstResponseMinutes','resolutionHours'];
const bounds={claimMinutes:[1,10080],firstResponseMinutes:[1,10080],resolutionHours:[1,8760]};
const fail=(error,status=400,code='invalid_sla_policy')=>{throw new AppError(error,status,code);};
function validateKey(area,priority){
  if(!AREAS.includes(area)||!PRIORITIES.includes(priority))fail('Unknown SLA department or priority.');
}
function validateValues(area,priority,body){
  if(FIELDS.some(k=>!Number.isSafeInteger(body[k])||body[k]<bounds[k][0]||body[k]>bounds[k][1]))fail('Enter whole numbers within SLA policy limits.');
  if(body.claimMinutes>body.firstResponseMinutes||body.firstResponseMinutes>body.resolutionHours*60)fail('Claim must precede first response and first response must precede resolution.');
  if(area==='safety'&&(body.claimMinutes>120||(priority==='urgent'&&body.firstResponseMinutes>60)||(priority==='high'&&body.firstResponseMinutes>120)))fail('Safety claim, urgent and high response deadlines must retain their caps.');
}
async function policyGrid(db=pool){
  const {rows}=await db.query(`SELECT a.area,p.priority,
    o.claim_minutes AS override_claim_minutes,o.first_response_minutes AS override_first_response_minutes,
    o.resolution_hours AS override_resolution_hours,to_char(o.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS version,
    r.claim_minutes,r.first_response_minutes,r.resolution_hours,
    b.claim_minutes AS baseline_claim_minutes,b.first_response_minutes AS baseline_first_response_minutes,b.resolution_hours AS baseline_resolution_hours
    FROM unnest($1::text[]) WITH ORDINALITY a(area,n)
    CROSS JOIN unnest($2::text[]) WITH ORDINALITY p(priority,n)
    CROSS JOIN LATERAL support_sla_policy(NULL::integer,a.area,a.area,p.priority) r
    CROSS JOIN LATERAL support_sla_policy(NULL::integer,a.area,a.area,p.priority,true) b
    LEFT JOIN support_platform_sla_overrides o ON o.area=a.area AND o.priority=p.priority
    ORDER BY a.n,p.n`,[AREAS,PRIORITIES]);
  if(rows.length!==AREAS.length*PRIORITIES.length)fail('SLA policy resolver unavailable.',503,'sla_policy_unavailable');
  return rows.map(row=>({
    area:row.area,priority:row.priority,version:row.version??null,
    source:row.version?'override':'legacy',
    effective:{claimMinutes:row.claim_minutes,firstResponseMinutes:row.first_response_minutes,resolutionHours:row.resolution_hours},
    baseline:{claimMinutes:row.baseline_claim_minutes,firstResponseMinutes:row.baseline_first_response_minutes,resolutionHours:row.baseline_resolution_hours},
    override:row.version?{claimMinutes:row.override_claim_minutes,firstResponseMinutes:row.override_first_response_minutes,resolutionHours:row.override_resolution_hours}:null,
  }));
}
async function changePolicy(req,area,priority,body,db=pool){
  validateKey(area,priority);
  const allowed=['confirm','expectedVersion','expectedBaseline','reset',...FIELDS];
  if(!body||Object.keys(body).some(k=>!allowed.includes(k))||body.confirm!==true||!Object.hasOwn(body,'expectedVersion')||
    (body.expectedVersion!==null&&(typeof body.expectedVersion!=='string'||body.expectedVersion.length>80||!Number.isFinite(Date.parse(body.expectedVersion))))||
    (body.reset!==undefined&&typeof body.reset!=='boolean'))fail('Confirm the exact reviewed SLA policy.');
  if(body.reset===true){
    if(FIELDS.some(k=>Object.hasOwn(body,k))||body.expectedVersion===null||
      !body.expectedBaseline||typeof body.expectedBaseline!=='object'||Object.keys(body.expectedBaseline).length!==FIELDS.length||
      FIELDS.some(k=>!Number.isSafeInteger(body.expectedBaseline[k])))fail('An existing override and exact reviewed baseline are required to reset.');
  }else{
    if(Object.hasOwn(body,'expectedBaseline'))fail('Baseline confirmation applies only to reset.');
    validateValues(area,priority,body);
  }
  return withTransaction(db,async client=>{
    const {rows:[prior]}=await client.query(`SELECT area,priority,claim_minutes,first_response_minutes,resolution_hours,to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS version
      FROM support_platform_sla_overrides WHERE area=$1 AND priority=$2 FOR UPDATE`,[area,priority]);
    if((prior?.version??null)!==body.expectedVersion)fail('SLA policy changed. Reload before saving.',409,'sla_policy_changed');
    const {rows:[baseline]}=await client.query('SELECT claim_minutes,first_response_minutes,resolution_hours FROM support_sla_policy(NULL::integer,$1,$1,$2,true)',[area,priority]);
    if(!Number.isSafeInteger(baseline?.first_response_minutes)||!Number.isSafeInteger(baseline?.claim_minutes)||!Number.isSafeInteger(baseline?.resolution_hours))
      fail('SLA policy resolver unavailable.',503,'sla_policy_unavailable');
    const actualBaseline={claimMinutes:baseline.claim_minutes,firstResponseMinutes:baseline.first_response_minutes,resolutionHours:baseline.resolution_hours};
    let result;
    if(body.reset===true){
      if(FIELDS.some(k=>body.expectedBaseline[k]!==actualBaseline[k]))fail('Baseline policy changed. Reload before resetting.',409,'sla_policy_changed');
      result=await client.query('DELETE FROM support_platform_sla_overrides WHERE area=$1 AND priority=$2 RETURNING area,priority',[area,priority]);
    }else{
      if(body.firstResponseMinutes>baseline.first_response_minutes)fail('First response cannot exceed the existing published baseline.',400,'sla_public_promise');
      const values=[area,priority,body.claimMinutes,body.firstResponseMinutes,body.resolutionHours];
      result=prior?await client.query(`UPDATE support_platform_sla_overrides
        SET claim_minutes=$3,first_response_minutes=$4,resolution_hours=$5,updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 microsecond')
        WHERE area=$1 AND priority=$2 RETURNING area,priority,claim_minutes,first_response_minutes,resolution_hours,to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS version`,values):
        await client.query(`INSERT INTO support_platform_sla_overrides(area,priority,claim_minutes,first_response_minutes,resolution_hours)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(area,priority) DO NOTHING
        RETURNING area,priority,claim_minutes,first_response_minutes,resolution_hours,to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS version`,values);
    }
    if(result.rowCount!==1)fail('SLA policy changed. Reload before saving.',409,'sla_policy_changed');
    await logAdminAction({adminId:req.user.id,action:body.reset===true?'support_sla_policy_reset':'support_sla_policy_updated',
      targetType:'support_sla_policy',targetKey:`${area}:${priority}`,description:'Explicit new-case SLA policy change',
      before:prior||null,after:body.reset===true?{area,priority,source:'legacy',baseline:actualBaseline}:result.rows[0],req,client,throwOnError:true,orderedClock:true});
    return result.rows[0];
  },'support_platform_sla_policy_change');
}
module.exports={AREAS,PRIORITIES,bounds,policyGrid,changePolicy,validateValues};

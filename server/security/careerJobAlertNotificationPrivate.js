'use strict';
const {MARKER,encryptStrictJsonbPayload,decryptStrictJsonbPayload}=require('./jsonbStrictEncryption');
const STAGE_CAREER_JOB_ALERT_PRIVATE=false;
const TYPE='career_job_alert';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=()=>new Error('Career job alert private snapshot unavailable');
const ok=value=>{if(!value)throw fail();};
function id(value){
 ok(typeof value==='string'||(typeof value==='number'&&Number.isSafeInteger(value))||typeof value==='bigint');
 const s=String(value);ok(/^[1-9][0-9]{0,18}$/.test(s)&&BigInt(s)<=9223372036854775807n);return s;
}
function text(value,max){ok(typeof value==='string'&&value.length>0&&value.length<=max&&!value.includes('\0')&&Buffer.from(value,'utf8').toString('utf8')===value);return value;}
function object(value,keys){return value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));}
function validate(row){
 ok(row.type===TYPE&&typeof row.user_id==='string'&&UUID.test(row.user_id));
 const key=text(row.delivery_key,240).split(':');ok(key.length===3&&key[0]===TYPE);
 const alertId=id(key[1]),openings=key[2].split('-').map(id);ok(openings.length>=1&&openings.length<=10&&new Set(openings).size===openings.length);
 const expected=openings.length===1?'/careers/'+openings[0]:'/careers?alert='+alertId;
 ok(row.action_url===expected);
 ok(object(row.data,['params','careers'])&&row.data.careers===true&&object(row.data.params,['alertName','count','firstTitle','employerName']));
 const p=row.data.params;
 ok(Number.isSafeInteger(p.count)&&p.count===openings.length);
 // Other rendered fields remain independently classified debt; accept only
 // this producer's string/null shape, never arbitrary nested parameters.
 ok((p.firstTitle===null||typeof p.firstTitle==='string')&&(p.employerName===null||typeof p.employerName==='string'));
 return {alertId,alertName:text(p.alertName,80),title:text(row.title,255)};
}
function context(row,column){
 ok(column==='alert_name_encrypted'||column==='title_encrypted');
 return {table:'public.career_job_alert_notification_private',column,
   rowId:JSON.stringify([id(row.id),row.user_id.toLowerCase(),row.type,row.delivery_key])};
}
function seal(row,env=process.env){
 const {alertName,title}=validate(row);
 return {alert_name_encrypted:encryptStrictJsonbPayload({content:alertName},context(row,'alert_name_encrypted'),env).content[MARKER],
   title_encrypted:encryptStrictJsonbPayload({content:title},context(row,'title_encrypted'),env).content[MARKER]};
}
function open(row,shadow,env=process.env){
 try{
  validate(row);
  return {alertName:text(decryptStrictJsonbPayload({content:{[MARKER]:shadow.alert_name_encrypted}},context(row,'alert_name_encrypted'),env).content,80),
   title:text(decryptStrictJsonbPayload({content:{[MARKER]:shadow.title_encrypted}},context(row,'title_encrypted'),env).content,255)};
 }catch{throw fail();}
}
function parity(row,shadow,env){const expected=validate(row),actual=open(row,shadow,env);return expected.alertName===actual.alertName&&expected.title===actual.title;}
const LEGACY_INSERT=`INSERT INTO notifications (user_id, type, title, body, data, action_url, delivery_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (delivery_key) WHERE delivery_key IS NOT NULL DO NOTHING`;
async function insertStaged(client,values,env=process.env){
 const [user_id,type,title,,dataText,action_url,delivery_key]=values;
 let data;try{data=JSON.parse(dataText);}catch{throw fail();}
 const initial={user_id,type,title,data,action_url,delivery_key};
 const proof=validate(initial);
 // Require explicit keys before a sequence is used: no noncanonical source
 // or missing key attempts can allocate a notification ID.
 seal({...initial,id:'1'},env);
 const {rows:[identity]}=await client.query("SELECT nextval(pg_get_serial_sequence('public.notifications','id'))::text AS id");
 const row={...initial,id:id(identity?.id)},shadow=seal(row,env);ok(parity(row,shadow,env));
 // Single atomic SQL statement for even pool-owned callers; never insert a
 // shadow for a replay (including an existing legacy row). Source ownership
 // and exact current alert name are locked; changed/deleted source fails closed.
 const result=await client.query(`WITH eligible AS MATERIALIZED (
      SELECT u.id AS user_id FROM public.users u JOIN public.career_job_alerts a ON a.user_id=u.id
       WHERE u.id=$1 AND a.id=$11::bigint AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL
         AND convert_to(a.name,'UTF8')=convert_to($12::text,'UTF8') FOR SHARE OF u,a
    ), inserted AS (
      INSERT INTO public.notifications(id,user_id,type,title,body,data,action_url,delivery_key)
      SELECT $8::bigint,user_id,$2,$3,$4,$5::jsonb,$6,$7 FROM eligible
      ON CONFLICT (delivery_key) WHERE delivery_key IS NOT NULL DO NOTHING RETURNING id
    ), shadow AS (
      INSERT INTO public.career_job_alert_notification_private(notification_id,alert_name_encrypted,title_encrypted)
      SELECT id,$9,$10 FROM inserted RETURNING notification_id
    )
    SELECT (SELECT count(*)::int FROM eligible) AS eligible,(SELECT count(*)::int FROM inserted) AS inserted,
           (SELECT count(*)::int FROM shadow) AS sealed`,
    [...values,row.id,shadow.alert_name_encrypted,shadow.title_encrypted,proof.alertId,proof.alertName]);
 const receipt=result.rows[0];ok(receipt?.eligible===1&&[0,1].includes(receipt.inserted)&&receipt.sealed===receipt.inserted);
 return {rowCount:receipt.inserted};
}
async function insertCareerNotification(client,values){
 if(!STAGE_CAREER_JOB_ALERT_PRIVATE||values[1]!==TYPE)return client.query(LEGACY_INSERT,values);
 return insertStaged(client,values);
}
module.exports={STAGE_CAREER_JOB_ALERT_PRIVATE,insertCareerNotification,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({insertStaged,seal,open,parity,validate})}:{})};

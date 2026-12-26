// Interprets only the documented public app probe DTOs. A failed browser
// request is not independent evidence of a global service outage.
export const STATUS_FRESH_MS=3*60*1000;
export function classifyStatus(response,payload,expectedComponent=null){
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return 'unknown';
  if(expectedComponent&&payload.component!==expectedComponent)return 'unknown';
  const status=typeof payload.status==='string'?payload.status.toLowerCase():'';
  if(status==='unknown')return 'unknown';
  if(status==='degraded')return 'degraded';
  if(status==='critical')return 'outage';
  return response.ok&&['ok','healthy','operational'].includes(status)?'operational':'unknown';
}
export function currentStatus(check,now){
  if(!check.checkedAt)return {...check,status:'checking'};
  if(now-Date.parse(check.checkedAt)>STATUS_FRESH_MS)return {...check,status:'unknown',stale:true};
  return check;
}
export function overallStatus(checks){
  if(checks.some(c=>c.critical&&c.status==='outage'))return 'outage';
  if(checks.some(c=>c.status==='degraded'||c.status==='outage'))return 'degraded';
  if(checks.some(c=>c.status==='checking'))return 'checking';
  if(!checks.length||checks.some(c=>c.status!=='operational'))return 'unknown';
  return 'operational';
}

// Business schedules are wall-clock intervals in the business's IANA zone,
// not the browser or database session timezone. Ambiguous/nonexistent times
// are never silently shifted to another instant.
const { AppError } = require('../utils/apiError');
function localStamp(date, zone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
  }).formatToParts(new Date(date)).map(x=>[x.type,x.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}
function localInstant(value,zone) {
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value||'')) throw new AppError('Invalid local time',400,'invalid_local_time');
  const stamp=value.length===16?value+':00':value, target=Date.parse(stamp+'Z');
  if(!Number.isFinite(target))throw new AppError('Invalid local time',400,'invalid_local_time');
  // Sample offsets around the requested day, then round-trip each candidate.
  const offsets=new Set();
  for(const h of [-36,-24,-12,0,12,24,36]){
    const sample=target+h*3600000;
    offsets.add(Date.parse(localStamp(sample,zone)+'Z')-sample);
  }
  const matches=[...offsets].map(offset=>target-offset).filter(ms=>localStamp(ms,zone)===stamp);
  if(matches.length!==1)throw new AppError('Local time is ambiguous or does not exist in the business timezone',400,'invalid_local_time');
  return new Date(matches[0]);
}
module.exports={localStamp,localInstant};

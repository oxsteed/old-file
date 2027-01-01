export function calendarZone(zone){
 try{if(zone)new Intl.DateTimeFormat('en',{timeZone:zone}).format();return zone||'UTC';}catch{return 'UTC';}
}
export function wallInput(instant,zone){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:calendarZone(zone),year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(instant)).map(v=>[v.type,v.value]));
 return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
// A UTC Date is used only as a civil-date grid value; never as the actual instant.
export const civilDate=(instant,zone)=>new Date(wallInput(instant,zone).slice(0,10)+'T00:00:00Z');
export const dayKey=civil=>civil.toISOString().slice(0,10);
export function wallInstant(value,zone,{allowAmbiguous=false}={}){
 const local=value.length===10?value+'T00:00':value;
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local))throw new Error('Invalid local time');
 const wall=Date.parse(local+':00Z');
 if(!Number.isFinite(wall)||new Date(wall).toISOString().slice(0,16)!==local)throw new Error('Invalid local time');
 const offsets=new Set([-36,-24,-12,0,12,24,36].map(h=>{
  const instant=wall+h*3600000;return Date.parse(wallInput(instant,zone)+':00Z')-instant;
 }));
 const choices=[...offsets].map(offset=>wall-offset).filter(instant=>wallInput(instant,zone)===local).sort((a,b)=>a-b);
 if(!choices.length||(!allowAmbiguous&&choices.length!==1))throw new Error('Invalid or ambiguous local time');
 return new Date(choices[0]).toISOString();
}
export const civilBoundary=(civil,zone)=>new Date(wallInstant(dayKey(civil),zone,{allowAmbiguous:true}));

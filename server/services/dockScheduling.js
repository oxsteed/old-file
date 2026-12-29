'use strict';

const {withTransaction} = require('../utils/transaction');
const {shape,uuid,code,choice,fail} = require('./warehouseCustodyInput');
const {day} = require('./warehouseClientInput');
const capabilities = ['ambient','chilled','frozen','liftgate','oversize'];
function requireValue(ok) {
  if (!ok) fail('dock_input');
}
function integer(value,min,max,step=1) {
  requireValue(Number.isInteger(value) && value>=min && value<=max && value%step===0);
  return value;
}
function unique(rows,key) {
  requireValue(new Set(rows.map(row=>row[key])).size===rows.length);
  return rows;
}
function list(values,limit,map,min=1) {
  requireValue(Array.isArray(values) && values.length>=min && values.length<=limit);
  return values.map(map);
}
function features(values) {
  const result = list(values,5,v=>choice(v,capabilities));
  requireValue(new Set(result).size===result.length);
  return result.sort();
}
const optional = id => id===null ? null : uuid(id);
function instant(value) {
  requireValue(typeof value==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:00(?:\.000)?(?:Z|\+00:00)$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,16)===value.slice(0,16));
  return new Date(value).toISOString();
}

function plan(v) {
  shape(v,['kind','requestId','revision','zone','first','until','concurrent','labor','hours','doors','loads','blackouts']);
  requireValue(typeof v.zone==='string' && v.zone.length<=64 && (v.zone==='UTC'
    || /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){1,2}$/.test(v.zone)));
  try { new Intl.DateTimeFormat('en',{timeZone:v.zone}); } catch { fail('dock_zone'); }
  const first=day(v.first), until=day(v.until);
  requireValue(until>first && Date.parse(until)-Date.parse(first)<=366*86400000);
  const doors=unique(list(v.doors,32,row=>{
    shape(row,['code','capabilities']);
    return {code:code(row.code),capabilities:features(row.capabilities)};
  }),'code');
  const labor=integer(v.labor,1,500);
  const hours=unique(list(v.hours,7,row=>{
    shape(row,['weekday','opens','closes']);
    return {weekday:integer(row.weekday,1,7),opens:integer(row.opens,0,1425,15),closes:integer(row.closes,row.opens+15,1440,15)};
  }),'weekday');
  const loads=unique(list(v.loads,32,row=>{
    shape(row,['code','flow','needs','minutes','workers','lead']);
    const needs=features(row.needs);
    requireValue(doors.some(d=>needs.every(k=>d.capabilities.includes(k))) && hours.some(h=>h.closes-h.opens>=row.minutes));
    return {code:code(row.code),flow:choice(row.flow,['inbound','outbound']),needs,
      minutes:integer(row.minutes,15,720,15),workers:integer(row.workers,1,labor),lead:integer(row.lead,0,43200)};
  }),'code');
  const blackouts=list(v.blackouts,100,row=>{
    shape(row,['door','start','end']);
    const door=row.door===null?null:code(row.door),start=instant(row.start),end=instant(row.end);
    requireValue(start<end && (door===null || doors.some(d=>d.code===door)));
    return {door,start,end};
  },0);
  return {kind:v.kind,requestId:uuid(v.requestId),revision:integer(v.revision,0,2147483646),zone:v.zone,
    first,until,concurrent:integer(v.concurrent,1,doors.length),labor,doors,hours,loads,blackouts};
}
function command(v,mode) {
  const kind=choice(v?.kind,['publish','book','reschedule','cancel','reassign']);
  if ((mode==='carrier' && ['publish','reassign'].includes(kind)) ||
    (mode==='operator' && ['book','reschedule'].includes(kind))) fail('permission',403);
  if (kind==='publish') return plan(v);
  const placement=kind==='cancel' ? [] : ['day','load','planId','door','start'];
  shape(v,['kind','requestId',...placement,...(kind==='book'?['windowId']:['appointmentId','expected'])]);
  const identity = kind==='book' ? {windowId:optional(v.windowId)}
    : {appointmentId:uuid(v.appointmentId),expected:uuid(v.expected)};
  const common={kind,requestId:uuid(v.requestId),...identity};
  if (kind==='cancel') return common;
  return {...common,day:day(v.day),load:code(v.load),planId:uuid(v.planId),door:code(v.door),start:instant(v.start)};
}

function args(actor) {
  requireValue(typeof actor.country==='string' && /^[A-Z]{2}$/.test(actor.country));
  return [uuid(actor.userId),actor.country,choice(actor.mode,['operator','carrier'])];
}
function read(pool,fn) {
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return fn(db);
  },'dock_read');
}
function listGrants(pool,actor) {
  return read(pool,async db=>(await db.query('SELECT * FROM dock_list($1,$2,$3)',args(actor))).rows);
}
function board(pool,actor,id,v) {
  shape(v,['day']);
  return read(pool,async db=>(await db.query('SELECT dock_board($1,$2,$3,$4,$5) AS data',
    [...args(actor),uuid(id),day(v.day)])).rows[0].data);
}
// Floor visibility is not an arrival/occupancy sensor. The status describes
// a reserved time window relative to the database clock, not physical custody.
function floorSnapshot(board, observedAt) {
  const at=new Date(observedAt);
  if (!board || observedAt==null || !Number.isFinite(at.getTime()) || !Array.isArray(board.doors) ||
    !board.doors.every(door=>typeof door==='string') || !Array.isArray(board.appointments))
    fail('floor_unavailable',503);
  const appointments=board.appointments.map(row=>{
    if (!row) fail('floor_unavailable',503);
    const start=new Date(row.start),end=new Date(row.end);
    if (typeof row.start!=='string' || typeof row.end!=='string' ||
      !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end<=start ||
      typeof row.door!=='string' || typeof row.load!=='string') fail('floor_unavailable',503);
    return {door:row.door,load:row.load,start:start.toISOString(),end:end.toISOString(),
      window:at<start?'upcoming':at<end?'reserved':'elapsed'};
  });
  return {id:board.id,day:board.day,zone:board.zone,asOf:at.toISOString(),hasPlan:!!board.planId,
    doors:[...new Set([...board.doors,...appointments.map(row=>row.door)])].sort(),appointments};
}
function floor(pool,actor,id,v) {
  shape(v,[]);
  if (actor.mode!=='operator') fail('permission',403);
  const params=[...args(actor),uuid(id)];
  return read(pool,async db=>{
    // Existing restricted routines and a single repeatable-read transaction:
    // resolve exactly this grant and sample today's local date on the server.
    // No direct table privilege or production schema change is introduced.
    const {rows}=await db.query(`WITH sampled AS MATERIALIZED (SELECT clock_timestamp() AS observed_at),
      scope AS MATERIALIZED (SELECT id,zone FROM dock_list($1,$2,$3) WHERE id=$4)
      SELECT sampled.observed_at,
        dock_board($1,$2,$3,$4,(sampled.observed_at AT TIME ZONE coalesce(scope.zone,'UTC'))::date) AS data
      FROM sampled CROSS JOIN scope`,params);
    if (rows.length!==1) throw Object.assign(Error('unavailable scope'),{constraint:'dock_denied',code:'23514'});
    return floorSnapshot(rows[0].data,rows[0].observed_at);
  });
}
function slots(pool,actor,id,v) {
  shape(v,['day','load','appointmentId','windowId']);
  const params=[...args(actor),uuid(id),day(v.day),code(v.load),optional(v.appointmentId),optional(v.windowId)];
  return read(pool,async db=>(await db.query('SELECT dock_availability($1,$2,$3,$4,$5,$6,$7,$8) AS data',params)).rows[0].data);
}
function execute(pool,actor,id,v) {
  const params=[...args(actor),uuid(id),JSON.stringify(command(v,actor.mode))];
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    const {rows}=await db.query('SELECT * FROM dock_execute($1,$2,$3,$4,$5)',params);
    const ack=rows[0];
    if (rows.length!==1 || typeof ack.replay!=='boolean') fail('changed',409);
    return {eventId:uuid(ack.event_id),appointmentId:optional(ack.booking_id),replay:ack.replay};
  },'dock_schedule');
}

module.exports={listGrants,board,floor,slots,execute,command,floorSnapshot};

'use strict';
const ENABLED=false,MAX=2000;
const cols=Object.freeze(['event_id','line_id','sku_id','kind','occurred_utc','book_delta','reserve_delta']);
const kinds=new Set(['receive','putaway','transfer','reserve','unreserve','pick','adjust','ship','inspect','hold','release','pack','stage','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework']);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const date=/^\d{4}-\d{2}-\d{2}$/;
const time=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const number=/^(0|-?[1-9][0-9]{0,19})$/;
const fail=()=>Object.assign(Error('Warehouse audit unavailable'),{code:'wms_audit_unavailable'});
const need=x=>{if(!x)throw fail();};
function validDate(v){return typeof v==='string'&&date.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;}
function period(body){
 need(body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).length===2&&Object.hasOwn(body,'fromDay')&&Object.hasOwn(body,'untilDay'));
 const {fromDay,untilDay}=body;
 need(validDate(fromDay)&&validDate(untilDay)&&fromDay<untilDay&&(Date.parse(untilDay)-Date.parse(fromDay))/86400000<=31);
 return {fromDay,untilDay};
}
function render(rows,fromDay,untilDay){
 need(Array.isArray(rows)&&rows.length<=MAX);
 const pairs=new Set(),lines=[cols.join(',')];
 for(const row of rows){
  need(row&&Object.keys(row).length===cols.length&&cols.every(k=>Object.hasOwn(row,k))
   &&[row.event_id,row.line_id,row.sku_id].every(v=>typeof v==='string'&&uuid.test(v))
   &&kinds.has(row.kind)&&typeof row.occurred_utc==='string'&&time.test(row.occurred_utc)
   &&Number.isFinite(Date.parse(row.occurred_utc))&&validDate(row.occurred_utc.slice(0,10))&&row.occurred_utc.slice(0,10)>=fromDay&&row.occurred_utc.slice(0,10)<untilDay
   &&[row.book_delta,row.reserve_delta].every(v=>typeof v==='string'&&number.test(v)));
  const pair=row.event_id+'/'+row.line_id;need(!pairs.has(pair));pairs.add(pair);
  // Fixed value grammar only; no labels/notes/contact or spreadsheet
  // formula strings, quoted arbitrary text, global sequence or actor ID.
  lines.push(cols.map(k=>row[k]).join(','));
 }
 return Buffer.from(lines.join('\r\n')+'\r\n','utf8');
}
function createFixture(pool){
 need(process.env.NODE_ENV==='test'&&typeof pool?.connect==='function');
 const snapshot=async(fn)=>{
  const db=await pool.connect();
  try{await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const result=await fn(db);await db.query('COMMIT');return result;}
  catch(e){await db.query('ROLLBACK').catch(()=>{});throw fail();}finally{db.release();}
 };
 return async(actor,custodyId,body)=>{
  const range=period(body);
  need(typeof custodyId==='string'&&uuid.test(custodyId)&&typeof actor?.userId==='string'&&uuid.test(actor.userId)&&typeof actor.country==='string'&&/^[A-Z]{2}$/.test(actor.country));
  const scope=[actor.userId,actor.country,custodyId];
  const rows=await snapshot(async db=>(await db.query('SELECT * FROM wms_client_audit_stage.export($1,$2,$3,$4,$5)',[...scope,range.fromDay,range.untilDay])).rows);
  const data=render(rows,range.fromDay,range.untilDay);
  try{
   // No persisted download URL or detached job; recheck current access in
   // a NEW dedicated read-only snapshot before any bytes leave memory.
   const allowed=await snapshot(async db=>(await db.query('SELECT wms_client_audit_stage.check_access($1,$2,$3) ok',scope)).rows[0]?.ok);
   need(allowed===true);
   return {bytes:data,rows:rows.length,headers:{'Cache-Control':'private, no-store','Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="warehouse-audit.csv"','X-Content-Type-Options':'nosniff'}};
  }catch(e){data.fill(0);throw fail();}
 };
}
module.exports=Object.freeze({ENABLED,create:()=>{throw fail();},...(process.env.NODE_ENV==='test'?{testOnly:{createFixture,render,period}}:{})});

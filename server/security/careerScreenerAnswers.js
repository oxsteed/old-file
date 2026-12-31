'use strict';

// One family only: confirmed application answers. The workflow's separate
// screener_passed column remains operational, and no activation is shipped.
const { types: { isProxy } } = require('node:util');
const { MARKER, encryptStrictJsonbPayload, decryptStrictJsonbPayload } = require('./jsonbStrictEncryption');
const { keyringStatus, classifyCiphertext } = require('../utils/encryptionKeyring');
const WRITE_ACTIVE = false, STRICT_READ_ACTIVE = false, BACKFILL_ACTIVE = false;
const FIELDS = ['question_id','preset_code','prompt','answer_type','answer','dealbreaker'];
const TYPES = ['yes_no','number','choice','text'];
const fail = () => new Error('Invalid or unauthenticated career screener answers');
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
function id(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw fail();
  if (typeof value !== 'string' && typeof value !== 'number') throw fail();
  const s=String(value);
  if (!/^[1-9][0-9]{0,18}$/.test(s) || BigInt(s)>9223372036854775807n) throw fail();
  return s;
}
const context=rowId=>({table:'public.career_applications',column:'screener_answers',rowId:id(rowId)});
function valueOf(o,k) {
  const d=Object.getOwnPropertyDescriptor(o,k);
  if (!d || !d.enumerable || !own(d,'value')) throw fail();
  return d.value;
}
function plainObject(o) {
  return !isProxy(o) && o!==null && typeof o==='object' && Object.getPrototypeOf(o)===Object.prototype;
}
function array(o,max) {
  if (isProxy(o) || !Array.isArray(o) || Object.getPrototypeOf(o)!==Array.prototype ||
      o.length>max || Reflect.ownKeys(o).length!==o.length+1) throw fail();
  return Array.from({length:o.length},(_,i)=>valueOf(o,String(i)));
}
function text(v,max) {
  if (typeof v!=='string' || v.length>max || v.includes('\0') || Buffer.from(v,'utf8').toString('utf8')!==v) throw fail();
  return v;
}
// Explicit schema: encrypt the whole answer snapshot as canonical JSON text
// in the classified content key. No arbitrary nested JSON, marker, secret
// keys, accessor, proxy or inherited serializer can hide inside that string.
function normalize(value) {
  return array(value,10).map(record=>{
    if (!plainObject(record) || Reflect.ownKeys(record).length!==FIELDS.length) throw fail();
    const v=Object.fromEntries(FIELDS.map(k=>[k,valueOf(record,k)]));
    id(v.question_id);
    if (v.preset_code!==null) text(v.preset_code,80);
    text(v.prompt,300);
    if (!TYPES.includes(v.answer_type) || typeof v.dealbreaker!=='boolean') throw fail();
    const a=v.answer;
    if (isProxy(a)) throw fail();
    if (a!==null) {
      if (v.answer_type==='yes_no' && typeof a!=='boolean') throw fail();
      if (v.answer_type==='number' && (typeof a!=='number'||!Number.isFinite(a)||a<0||a>80||Object.is(a,-0))) throw fail();
      if (v.answer_type==='text') text(a,1000);
      if (v.answer_type==='choice') {
        if (Array.isArray(a)) {
          if (v.preset_code!=='shift_availability') throw fail();
          v.answer=array(a,10).map(entry=>text(entry,80));
        } else text(a,80);
      }
    }
    return v;
  });
}
function encode(value,rowId,env=process.env) {
  if (value===null) return null;
  return encryptStrictJsonbPayload({content:JSON.stringify(normalize(value))},context(rowId),env);
}
function isWrapper(value) {
  if (isProxy(value)) throw fail();
  return value && typeof value==='object' && !Array.isArray(value) && own(value,'content');
}
function decode(value,rowId,{strict=false,env=process.env}={}) {
  // Historical null remains absence, not an invented answer.
  if (value===null || value===undefined) return value;
  if (!isWrapper(value)) {
    if (strict) throw fail();
    return value; // byte-compatible legacy shape until independently verified
  }
  try {
    if (!plainObject(value) || Reflect.ownKeys(value).length!==1) throw fail();
    const marker=valueOf(value,'content');
    if (!plainObject(marker) || Reflect.ownKeys(marker).length!==1 || typeof valueOf(marker,MARKER)!=='string') throw fail();
    const decoded=decryptStrictJsonbPayload(value,context(rowId),env);
    if (typeof decoded.content!=='string') throw fail();
    return normalize(JSON.parse(decoded.content));
  } catch { throw fail(); }
}
const writeAnswers=(value,rowId)=>WRITE_ACTIVE?encode(value,rowId):value;
const readAnswers=(value,rowId)=>decode(value,rowId,{strict:STRICT_READ_ACTIVE});
async function planOpeningBackfill(db,{openingId,afterId=null,limit=50,apply=false,env=process.env}={}) {
  const opening=id(openingId), cursor=afterId===null?null:id(afterId);
  if (!Number.isSafeInteger(limit)||limit<1||limit>200) throw fail();
  // Prove the explicit keyring using the actual strict codec before query.
  encode([], '1', env);
  const activeKeyId=keyringStatus(env).activeKeyIds.jsonb;
  const {rows}=await db.query(
    'SELECT id::text AS id, screener_answers FROM career_applications WHERE opening_id=$1 AND ($2::bigint IS NULL OR id>$2::bigint) ORDER BY id LIMIT $3',
    [opening,cursor,limit]);
  const report={scanned:rows.length,absent:0,active:0,retired:0,pending:0,quarantined:0,converted:0,raced:0,
    activeKeyId,nextId:rows.length===limit?id(rows.at(-1).id):null};
  for(const row of rows) {
    const old=row.screener_answers;
    if(old===null){report.absent++;continue;}
    let encoded;
    try {
      if(isWrapper(old)) {
        decode(old,row.id,{strict:true,env});
        const key=classifyCiphertext(old.content[MARKER]).keyId;
        if(key===activeKeyId) report.active++; else report.retired++;
        continue;
      }
      encoded=encode(old,row.id,env);
    } catch {report.quarantined++;continue;}
    report.pending++;
    if(!apply) continue;
    const changed=await db.query(
      'UPDATE career_applications SET screener_answers=$3::jsonb WHERE id=$1 AND opening_id=$2 AND screener_answers=$4::jsonb',
      [id(row.id),opening,JSON.stringify(encoded),JSON.stringify(old)]);
    if(changed.rowCount===1) report.converted++; else report.raced++;
  }
  return report;
}
async function backfillOpeningAnswers(db,options) {
  if(!BACKFILL_ACTIVE) throw new Error('Career screener backfill is inactive');
  return planOpeningBackfill(db,options);
}
module.exports={WRITE_ACTIVE,STRICT_READ_ACTIVE,BACKFILL_ACTIVE,writeAnswers,readAnswers,backfillOpeningAnswers,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({encode,decode,normalize,planOpeningBackfill})}:{})};

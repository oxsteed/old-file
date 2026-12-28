'use strict';

const {performance}=require('node:perf_hooks');
const activation=require('./sanctionsListBirthDatesActivation');
const {prepareKeys,parseArray,MAX_BYTES,MAX_CIPHER_BYTES}=require('./sanctionsMatchBirthDatesEncryption');
const {_internals}=require('../utils/encryptionKeyring');
const PREFIX='sanctions-list-birth-dates:pg-text-array:v1:';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SPECS=Object.freeze({
  custom:Object.freeze({table:'credit_sanctions_custom_entries',shadow:'credit_sanctions_custom_birth_dates_private',idType:'uuid'}),
  list:Object.freeze({table:'credit_sanctions_list_entries',shadow:'credit_sanctions_list_birth_dates_private',idType:'bigint'}),
});
const failure=()=>new Error('Sanctions list birth-date encryption unavailable');
const assert=value=>{if(!value)throw failure();};
function family(kind){assert(Object.hasOwn(SPECS,kind));return SPECS[kind];}
function uuid(value){assert(typeof value==='string'&&UUID.test(value));return value.toLowerCase();}
function bigint(value){
  if(typeof value==='number')assert(Number.isSafeInteger(value));
  const id=String(value);assert(/^(0|-?[1-9][0-9]{0,18})$/.test(id));const n=BigInt(id);
  assert(n>=-(1n<<63n)&&n<=(1n<<63n)-1n);return id;
}
function idFor(kind,value){return family(kind).idType==='uuid'?uuid(value):bigint(value);}
function scope(kind,row){
  const id=idFor(kind,row.id);
  if(kind==='custom')return [id];
  assert(typeof row.source_id==='string'&&row.source_id.length<=40&&row.source_id.length>0);
  return [id,row.source_id,uuid(row.version_id)];
}
function context(kind,row){return {purpose:'identity',table:family(kind).shadow,column:'birth_dates_encrypted',rowId:JSON.stringify(scope(kind,row))};}
function canonical(s,length){
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;
  const b=Buffer.from(s,'base64url');return b.toString('base64url')===s&&(length===undefined||b.length===length);
}
function decode(kind,row,envelope,keys){
  try{
    assert(typeof envelope==='string'&&Buffer.byteLength(envelope,'utf8')<=MAX_CIPHER_BYTES);
    const p=envelope.split('.');
    assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&canonical(p[2],12)&&canonical(p[3])&&canonical(p[4],16));
    assert(keys.ring.keys.get(p[1])?.purpose==='identity');
    const plain=_internals.decryptWithKeyring(keys.ring,envelope,context(kind,row),keys.env);
    assert(plain.startsWith(PREFIX));const exact=JSON.parse(plain.slice(PREFIX.length));
    assert(PREFIX+JSON.stringify(exact)===plain);
    return {exact,value:parseArray(exact),current:p[1]===keys.activeKeyId};
  }catch{throw failure();}
}
function encode(kind,row,exact,keys){
  try{
    parseArray(exact);
    const envelope=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(exact),context(kind,row));
    assert(decode(kind,row,envelope,keys).exact===exact);return envelope;
  }catch{throw failure();}
}
const CUSTOM_COLUMNS='entry_type, primary_name, aliases, countries, birth_dates, legal_basis, source_reference, added_by, approved_by';
const CUSTOM_VALUES='$1, $2, $3, $4, $5, $6, $7, $8, $9';
async function addCustom(client,params){
  if(!activation.dualWrite){
    assert(!activation.strictRead);
    const {rows}=await client.query(`INSERT INTO credit_sanctions_custom_entries (${CUSTOM_COLUMNS})
      VALUES (${CUSTOM_VALUES}) RETURNING id`,params);return rows[0];
  }
  try{
    const keys=prepareKeys();
    const {rows}=await client.query(`SELECT gen_random_uuid()::text AS id,
      CASE WHEN octet_length(($1::text[])::text)<=${MAX_BYTES} THEN ($1::text[])::text END AS exact`,[params[4]]);
    assert(rows.length===1);
    const row=rows[0],envelope=encode('custom',row,row.exact,keys);
    const result=await client.query(`WITH inserted AS (
      INSERT INTO credit_sanctions_custom_entries (id,${CUSTOM_COLUMNS})
      VALUES ($10::uuid,$1,$2,$3,$4,$5::text[],$6,$7,$8,$9) RETURNING id
    ) INSERT INTO public.${SPECS.custom.shadow}(entry_id,birth_dates_encrypted)
      SELECT id,$11 FROM inserted RETURNING entry_id AS id`,
      [...params.slice(0,4),row.exact,...params.slice(5),uuid(row.id),envelope]);
    assert(result.rows.length===1&&result.rows[0].id===row.id);return result.rows[0];
  }catch{throw failure();}
}
// Called only inside ingestParsed's existing locked source replacement
// transaction. Stage chunks remain bounded; legacy batch shape is unchanged.
const STAGE_CHUNK=50;
const STAGED_RETURNING=`id,external_id,source_id,version_id,CASE WHEN octet_length(birth_dates::text)<=${MAX_BYTES} THEN birth_dates::text END AS "__exact_birth_dates"`;
async function stageListRows(client,rows,sourceId,versionId,expectedCount,keys){
  try{
    assert(activation.dualWrite&&rows.length===expectedCount&&rows.length<=STAGE_CHUNK);
    const ids=new Set();
    const payload=rows.map(row=>{
      assert(row.source_id===sourceId&&uuid(row.version_id)===uuid(versionId));const id=bigint(row.id);
      assert(!ids.has(id));ids.add(id);
      return {entry_id:id,birth_dates_encrypted:encode('list',row,row.__exact_birth_dates,keys)};
    });
    if(!payload.length)return;
    const stored=await client.query(`INSERT INTO public.${SPECS.list.shadow}(entry_id,birth_dates_encrypted)
      SELECT e.entry_id,e.birth_dates_encrypted FROM jsonb_to_recordset($1::jsonb) AS e(entry_id bigint,birth_dates_encrypted text)
      RETURNING entry_id::text AS id`,[JSON.stringify(payload)]);
    assert(stored.rows.length===ids.size&&stored.rows.every(r=>ids.delete(bigint(r.id)))&&ids.size===0);
  }catch{throw failure();}
}
function stageKeys(){
  assert(!activation.strictRead||activation.dualWrite);
  if(activation.dualWrite){try{return prepareKeys();}catch{throw failure();}}
  return null;
}
const SHADOW=`CASE WHEN octet_length(bd.birth_dates_encrypted)<=${MAX_CIPHER_BYTES} THEN bd.birth_dates_encrypted END AS "__birth_dates_encrypted"`;
const CUSTOM_FIELDS='e.id,e.entry_type,e.primary_name,e.aliases,e.countries,e.legal_basis,e.source_reference,e.added_by,e.approved_by,e.created_at,e.removed_at,e.removed_by,e.removal_approved_by,e.removal_reason';
const CUSTOM_JOIN=`LEFT JOIN public.${SPECS.custom.shadow} bd ON bd.entry_id=e.id`;
const LIST_JOIN=`LEFT JOIN public.${SPECS.list.shadow} bd ON bd.entry_id=e.id`;
function strictKeys(){assert(activation.strictRead&&activation.dualWrite);try{return prepareKeys();}catch{throw failure();}}
async function readCustom(client,{activeOnly=false}={}){
  if(!activation.strictRead){
    const {rows}=await client.query(activeOnly?'SELECT * FROM credit_sanctions_custom_entries WHERE removed_at IS NULL ORDER BY created_at':'SELECT * FROM credit_sanctions_custom_entries ORDER BY created_at DESC LIMIT 500');return rows;
  }
  const keys=strictKeys();
  const {rows}=await client.query(`SELECT ${CUSTOM_FIELDS},${SHADOW} FROM credit_sanctions_custom_entries e ${CUSTOM_JOIN}
    ${activeOnly?'WHERE e.removed_at IS NULL ORDER BY e.created_at':'ORDER BY e.created_at DESC LIMIT 500'}`);
  return rows.map(row=>{
    const out={...row,birth_dates:decode('custom',row,row.__birth_dates_encrypted,keys).value};delete out.__birth_dates_encrypted;return out;
  });
}
// The scoring loop and its accepted result order/limits never depend on dates.
// Authenticate exactly returned winners, after the same score/rank algorithm.
function hydrateWinners(winners,rowsByKey){
  const keys=strictKeys();
  return winners.map(winner=>{
    const row=rowsByKey.get(`${winner.sourceId}:${winner.externalId}`);
    assert(row&&row.source_id===winner.sourceId&&row.__entry_source===winner.sourceId&&uuid(row.version_id)===uuid(winner.versionId)&&bigint(row.entry_id)===bigint(winner.entryId));
    return {...winner,birthDates:decode('list',{id:row.entry_id,source_id:row.__entry_source,version_id:row.version_id},row.__birth_dates_encrypted,keys).value};
  });
}
const COUNTS=['missing','invalid','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function selectSource(kind){
  family(kind);return `e.id::text AS id,${kind==='list'?'e.source_id,e.version_id::text AS version_id,':''}
    CASE WHEN octet_length(e.birth_dates::text)<=${MAX_BYTES} THEN e.birth_dates::text END AS exact,
    octet_length(e.birth_dates::text)>${MAX_BYTES} AS oversized,
    bd.entry_id::text AS shadow_id,
    CASE WHEN octet_length(bd.birth_dates_encrypted)<=${MAX_CIPHER_BYTES} THEN bd.birth_dates_encrypted END AS envelope,
    COALESCE(octet_length(bd.birth_dates_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS cipher_oversized`;
}
function classify(kind,row,keys){
  try{
    scope(kind,row);
    if(row.oversized||row.cipher_oversized)return 'oversized';
    parseArray(row.exact);
    if(row.shadow_id===null){assert(row.envelope===null);return 'missing';}
    assert(idFor(kind,row.shadow_id)===idFor(kind,row.id));
    const decoded=decode(kind,row,row.envelope,keys);
    if(decoded.exact!==row.exact)return 'mismatch';
    return decoded.current?'authenticatedCurrent':'authenticatedRetired';
  }catch{return 'invalid';}
}
async function validateSchema(client,kind){
  const {table,shadow,idType}=family(kind),source='public.'+table,privateTable='public.'+shadow;
  const {rows}=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='${source}'::regclass AND i.indisprimary`);
  assert(rows.length===1&&rows[0].name==='id'&&rows[0].type===idType);
  const columns=await client.query(`SELECT attname,format_type(atttypid,atttypmod) AS type,attnotnull AS required
    FROM pg_attribute WHERE attrelid='${source}'::regclass AND attname IN ('birth_dates','source_id','version_id') AND NOT attisdropped`);
  assert(columns.rows.some(r=>r.attname==='birth_dates'&&r.type==='text[]'&&r.required===true));
  if(kind==='list')assert(columns.rows.some(r=>r.attname==='source_id'&&r.type==='character varying(40)'&&r.required===true)
    &&columns.rows.some(r=>r.attname==='version_id'&&r.type==='uuid'&&r.required===true));
  const sidecar=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
    EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
      AND c.confrelid='${source}'::regclass AND c.convalidated AND c.confdeltype='c'
      AND c.conkey=ARRAY[a.attnum]::smallint[]
      AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='${privateTable}'::regclass AND i.indisprimary`);
  assert(sidecar.rows.length===1&&sidecar.rows[0].name==='entry_id'&&sidecar.rows[0].type===idType&&sidecar.rows[0].fk===true);
  const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children FROM pg_class c
    WHERE c.oid IN ('${source}'::regclass,'${privateTable}'::regclass)`);
  assert(relation.rows.length===2&&relation.rows.every(row=>row.relkind==='r'&&row.children===false));
}
function bound(value,cap){assert(Number.isSafeInteger(value)&&value>=1&&value<=cap);}
async function verify(client,kind,{env=process.env,batchSize=10,maxRows=50000,maxDurationMs=120000}={}){
  const {table,shadow,idType}=family(kind),keys=prepareKeys(env);
  bound(batchSize,25);bound(maxRows,50000);bound(maxDurationMs,120000);
  const report={evidenceMode:'sanctions-list-birth-dates-sidecar-only',family:kind,keyMode:keys.ring.mode,activeKeyId:keys.activeKeyId,checked:0,complete:false,ready:false,...counters()};
  const deadline=performance.now()+maxDurationMs;let began=false,after=null;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    const {rows:posture}=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    assert(posture.length===1&&posture[0].isolation==='repeatable read'&&posture[0].read_only==='on'&&posture[0].row_security==='off');
    await validateSchema(client,kind);
    // No filter on removed custom entries: retained records must be covered.
    while(performance.now()<deadline){
      const take=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(`SELECT ${selectSource(kind)} FROM public.${table} e LEFT JOIN public.${shadow} bd ON bd.entry_id=e.id
        WHERE ($1::${idType} IS NULL OR e.id>$1::${idType}) ORDER BY e.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        report[classify(kind,row,keys)]++;report.checked++;after=idFor(kind,row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query(`SELECT COUNT(*)::text AS n FROM public.${shadow} bd LEFT JOIN public.${table} e ON e.id=bd.entry_id WHERE e.id IS NULL`);
    report.orphan=orphan.rows[0].n;
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.ready=report.complete&&report.orphan==='0'&&report.authenticatedCurrent===report.checked;return report;
}
async function repairBatch(client,kind,{env=process.env,mode='apply',limit=10}={}){
  assert(['apply','rotate'].includes(mode));bound(limit,25);
  const {table,shadow,idType}=family(kind),keys=prepareKeys(env),result={mode,family:kind,activeKeyId:keys.activeKeyId,checked:0,changed:0,skipped:0,invalid:0};
  let began=false;
  try{
    await client.query('BEGIN');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');await validateSchema(client,kind);
    const predicate=mode==='apply'?'bd.entry_id IS NULL':"bd.entry_id IS NOT NULL AND bd.birth_dates_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const {rows:ids}=await client.query(`SELECT e.id::text AS id FROM public.${table} e LEFT JOIN public.${shadow} bd ON bd.entry_id=e.id
      WHERE ${predicate} ORDER BY e.id LIMIT $1 FOR UPDATE OF e SKIP LOCKED`,mode==='apply'?[limit]:[limit,keys.activeKeyId]);
    for(const {id} of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${selectSource(kind)} FROM public.${table} e LEFT JOIN public.${shadow} bd ON bd.entry_id=e.id WHERE e.id=$1::${idType}`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],state=classify(kind,row,keys);
      if((mode==='apply'&&state!=='missing')||(mode==='rotate'&&state!=='authenticatedRetired')){
        if(state==='authenticatedCurrent')result.skipped++;else result.invalid++;continue;
      }
      const envelope=encode(kind,row,row.exact,keys),params=[idFor(kind,row.id),envelope,row.exact,...(kind==='list'?[row.source_id,row.version_id]:[])];
      const where=`e.id=$1::${idType} AND e.birth_dates IS NOT DISTINCT FROM $3::text[]${kind==='list'?' AND e.source_id=$4 AND e.version_id=$5::uuid':''}`;
      const changed=mode==='apply'
        ?await client.query(`INSERT INTO public.${shadow}(entry_id,birth_dates_encrypted)
          SELECT e.id,$2 FROM public.${table} e WHERE ${where} ON CONFLICT DO NOTHING RETURNING entry_id::text AS id,birth_dates_encrypted`,params)
        :await client.query(`UPDATE public.${shadow} bd SET birth_dates_encrypted=$2 FROM public.${table} e
          WHERE bd.entry_id=e.id AND ${where} AND bd.birth_dates_encrypted=$${params.length+1} RETURNING bd.entry_id::text AS id,bd.birth_dates_encrypted`,[...params,row.envelope]);
      if(changed.rows.length!==1){result.skipped++;continue;}
      assert(changed.rows[0].id===idFor(kind,row.id));
      const checked=decode(kind,row,changed.rows[0].birth_dates_encrypted,keys);assert(checked.current&&checked.exact===row.exact);
      result.changed++;
    }
    await client.query('COMMIT');began=false;return result;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
}
async function runOwnerMaintenance({pool,kind,mode='verify',options}={}){
  family(kind);assert(activation.ownerMaintenance&&['verify','apply','rotate'].includes(mode));
  if(mode!=='verify')assert(activation.dualWrite);
  prepareKeys();
  const db=pool||require('../db'),client=await db.connect();
  try{return mode==='verify'?await verify(client,kind,options):await repairBatch(client,kind,{...options,mode});}
  finally{client.release();}
}
module.exports={addCustom,stageKeys,stageListRows,STAGE_CHUNK,STAGED_RETURNING,readCustom,hydrateWinners,SHADOW,LIST_JOIN,encode,decode,verify,repairBatch,runOwnerMaintenance};

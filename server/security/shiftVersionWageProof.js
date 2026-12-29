'use strict';

const {performance}=require('node:perf_hooks');
const {createHash}=require('node:crypto');
// Exact deployed function bodies from canonical migration 20261222210000.
// A changed capture/immutability rule needs explicit review before proof.
const TRIGGER_BODY_SHA256=Object.freeze({"capture_business_staff_shift_version": "06abd30e5afbab9a055f59eb64b0c53b345909d8ecbebf64dcb54e1cbfad17de", "reject_shift_version_update": "561516777f371ad3f7708e17c095fab4b543969f17a3e49afb9dbec2f1428d4d"});
const activation=require('./shiftVersionWageActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX='shift-version-wage:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=8*MAX_BYTES+4096;
const failure=()=>new Error('Shift version wage encryption unavailable');
function assert(value){if(!value)throw failure();}
function canonicalSegment(s,length){
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;
  const b=Buffer.from(s,'base64url');
  return b.toString('base64url')===s&&(length===undefined||b.length===length);
}
function prepareKeys(env=process.env){
  try{
    const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
    const ring=loadKeyring(pinned),active=ring.activeByPurpose.get('payroll');
    assert(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
    const kek=Buffer.from(pinned.OXSTEED_KEK.trim(),'hex');
    const legacy=pinned.ENCRYPTION_KEY?(/^[0-9a-f]{64}$/i.test(pinned.ENCRYPTION_KEY.trim())?Buffer.from(pinned.ENCRYPTION_KEY.trim(),'hex'):null):null;
    assert((!pinned.ENCRYPTION_KEY||legacy)&&(!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)&&
      !active.dek.equals(deriveBootstrapDek(kek,'payroll'))&&(!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,'payroll')))));
    const distinct=new Set();
    for(const entry of ring.keys.values()){
      const hex=entry.dek.toString('hex');assert(!distinct.has(hex));distinct.add(hex);
    }
    const raw=JSON.parse(pinned.OXSTEED_DEK_KEYRING);
    for(const record of Array.isArray(raw)?raw:raw.keys){
      const p=record.wrapped.split('.');
      assert(p.length===4&&p[0]==='w1'&&canonicalSegment(p[1],12)&&canonicalSegment(p[2],32)&&canonicalSegment(p[3],16));
    }
    return {ring,activeKeyId:active.keyId,env:pinned};
  }catch{throw failure();}
}
function recordId(value){
  assert(typeof value==='string'&&/^(0|-?[1-9][0-9]{0,18})$/.test(value));
  const n=BigInt(value);assert(n>=-9223372036854775808n&&n<=9223372036854775807n);
  return value;
}
const TIME_FIELDS=Object.freeze(['published_at','cancelled_at','captured_at']);
const TEXT_FIELDS=Object.freeze(['source','shift_date','start_time','end_time','role_label','shift_fingerprint','currency_code','jurisdiction_code','rule_snapshot']);
function validText(value){return typeof value==='string'&&!value.includes('\0')&&Buffer.byteLength(value,'utf8')<=MAX_BYTES&&Buffer.from(value,'utf8').toString('utf8')===value;}
function context(row){
  assert(row&&typeof row.user_id==='string'&&UUID.test(row.user_id)&&row.scopeMatched===true&&
    typeof row.business_id==='number'&&Number.isInteger(row.business_id)&&row.business_id>=-2147483648&&row.business_id<=2147483647&&
    Number.isInteger(row.version_number)&&row.version_number>0&&row.version_number<=2147483647&&
    ['published','edited','cancelled','reassigned','backfill'].includes(row.source)&&
    typeof row.shift_fingerprint==='string'&&/^[a-f0-9]{64}$/.test(row.shift_fingerprint)&&
    typeof row.shift_date==='string'&&/^[0-9]{4,6}-[0-9]{2}-[0-9]{2}(?: BC)?$/.test(row.shift_date)&&
    ['start_time','end_time'].every(field=>typeof row[field]==='string'&&/^\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(row[field]))&&
    validText(row.rule_snapshot)&&['role_label','currency_code','jurisdiction_code'].every(field=>row[field]===null||validText(row[field]))&&!row.contextOversized);
  const times=TIME_FIELDS.map(field=>{
    const value=row[field];assert(field!=='captured_at'&&value===null||typeof value==='string'&&/^-?[0-9]+(?:\.[0-9]{1,6})?$/.test(value)&&value.length<=40);
    return [field,'timestamptz-epoch',value];
  });
  const nullableId=v=>v===null?null:recordId(v);
  return {purpose:'payroll',table:'business_shift_version_wage_private',column:'hourly_wage_cents_encrypted',
    rowId:JSON.stringify(['shift-version-wage-proof-v1',recordId(row.id),String(row.business_id),nullableId(row.restaurant_id),
      nullableId(row.location_id),recordId(row.shift_id),row.user_id,row.version_number,times,TEXT_FIELDS.map(field=>[field,row[field]])])};
}
function validRate(value){
  return value===null||typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=2147483647&&!Object.is(value,-0);
}
function encode(row,keys){
  assert(validRate(row.hourly_wage_cents));
  const envelope=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(row.hourly_wage_cents),context(row));
  assert(read(row,envelope,keys).value===row.hourly_wage_cents);
  return envelope;
}
function read(row,envelope,keys){
  assert(typeof envelope==='string'&&Buffer.byteLength(envelope,'utf8')<=MAX_CIPHER_BYTES);
  const p=envelope.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&
    canonicalSegment(p[2],12)&&canonicalSegment(p[3])&&canonicalSegment(p[4],16));
  const key=keys.ring.keys.get(p[1]);assert(key&&key.purpose==='payroll');
  const plain=_internals.decryptWithKeyring(keys.ring,envelope,context(row),keys.env);
  assert(plain.startsWith(PREFIX));
  const value=JSON.parse(plain.slice(PREFIX.length));
  assert(validRate(value)&&PREFIX+JSON.stringify(value)===plain);
  return {value,keyId:p[1],current:p[1]===keys.activeKeyId};
}
// Existing wage evidence is captured by a database trigger for every
// publication/edit/reassignment/cancellation, not a reviewed app writer.
// Do not rewrite its immutable source or distribute a key to the database.
function activationReady(){return false;}
const COUNTS=['missing','invalid','ownerless','scopeMismatch','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function inspect(row,keys){
  const out=counters();
  if(!row||typeof row.id!=='string'){out.invalid++;return out;}
  try{recordId(row.id);}catch{out.invalid++;return out;}
  if(!row.user_id){out.ownerless++;return out;}
  if(row.scopeMatched!==true){out.scopeMismatch++;return out;}
  if(row.cipherOversized||row.contextOversized){out.oversized++;return out;}
  if(!validRate(row.hourly_wage_cents)){out.invalid++;return out;}
  try{context(row);}catch{out.invalid++;return out;}
  if(row.hourly_wage_cents_encrypted===null){out.missing++;return out;}
  try{
    const proof=read(row,row.hourly_wage_cents_encrypted,keys);
    if(proof.value!==row.hourly_wage_cents){out.mismatch++;return out;}
    out[proof.current?'authenticatedCurrent':'authenticatedRetired']++;
  }catch{out.invalid++;}
  return out;
}
// Match the immutable version's recorded subject and tenant; a current
// shift may legitimately have a different assignee/store after reassign.
const SCOPE_MATCH=`EXISTS(SELECT 1 FROM public.business_staff_shifts s JOIN public.businesses b ON b.id=s.business_id
  JOIN public.users u ON u.id=w.user_id WHERE s.id=w.shift_id AND s.business_id=w.business_id)
  AND (w.restaurant_id IS NULL AND w.location_id IS NULL OR
    EXISTS(SELECT 1 FROM public.food_restaurants r WHERE r.id=w.restaurant_id AND r.business_id=w.business_id
      AND (w.location_id IS NULL OR EXISTS(SELECT 1 FROM public.restaurant_locations l WHERE l.restaurant_id=r.id AND l.id=w.location_id))))`;
const PROJECTION=`w.id::text AS id,w.business_id,w.restaurant_id::text AS restaurant_id,w.location_id::text AS location_id,w.shift_id::text AS shift_id,
  w.user_id::text AS user_id,w.version_number,(${SCOPE_MATCH}) AS "scopeMatched",w.hourly_wage_cents,
  ${TIME_FIELDS.map(field=>`extract(epoch FROM w.${field})::text AS ${field}`).join(',')},
  ${TEXT_FIELDS.map(field=>`CASE WHEN octet_length(w.${field}::text)<=${MAX_BYTES} THEN w.${field}::text END AS ${field}`).join(',')},
  (${TEXT_FIELDS.map(field=>`COALESCE(octet_length(w.${field}::text)>${MAX_BYTES},FALSE)`).join(' OR ')}) AS "contextOversized",
  CASE WHEN octet_length(p.hourly_wage_cents_encrypted)<=${MAX_CIPHER_BYTES} THEN p.hourly_wage_cents_encrypted END AS hourly_wage_cents_encrypted,
  COALESCE(octet_length(p.hourly_wage_cents_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS "cipherOversized"`;
const FROM='FROM public.business_staff_shift_versions w LEFT JOIN public.business_shift_version_wage_private p ON p.version_id=w.id';
function safeBound(value,cap){assert(Number.isSafeInteger(value)&&value>=1&&value<=cap);return value;}
async function validateSchema(client){
    const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.business_staff_shift_versions'::regclass AND i.indisprimary`);
    assert(pk.rows.length===1&&pk.rows[0].name==='id'&&pk.rows[0].type==='bigint');
    const sidecar=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
      EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
        AND c.confrelid='public.business_staff_shift_versions'::regclass AND c.convalidated AND c.confdeltype='c'
        AND c.conkey=ARRAY[a.attnum]::smallint[]
        AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.business_shift_version_wage_private'::regclass AND i.indisprimary`);
    assert(sidecar.rows.length===1&&sidecar.rows[0].name==='version_id'&&sidecar.rows[0].type==='bigint'&&sidecar.rows[0].fk===true);
    const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children
      FROM pg_class c WHERE c.oid IN ('public.business_staff_shift_versions'::regclass,'public.business_shift_version_wage_private'::regclass)`);
    assert(relation.rows.length===2&&relation.rows.every(row=>row.relkind==='r'&&row.children===false));
    const columns=await client.query(`SELECT attname AS name,atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.business_staff_shift_versions'::regclass AND NOT attisdropped
      AND attname IN ('business_id','restaurant_id','location_id','shift_id','user_id','version_number','hourly_wage_cents',
      'source','shift_date','start_time','end_time','role_label','shift_fingerprint','currency_code','jurisdiction_code','rule_snapshot',
      'published_at','cancelled_at','captured_at')`);
    const byName=Object.fromEntries(columns.rows.map(r=>[r.name,r]));
    assert(columns.rows.length===19&&byName.business_id.type==='integer'&&byName.user_id.type==='uuid'&&
      ['restaurant_id','location_id','shift_id'].every(k=>byName[k].type==='bigint')&&byName.version_number.type==='integer'&&
      byName.hourly_wage_cents.type==='integer'&&byName.shift_date.type==='date'&&
      ['start_time','end_time'].every(k=>byName[k].type==='time without time zone')&&byName.rule_snapshot.type==='jsonb'&&byName.rule_snapshot.required&&
      TIME_FIELDS.every(k=>byName[k].type==='timestamp with time zone')&&
      ['source','role_label','shift_fingerprint','currency_code','jurisdiction_code'].every(k=>['character varying','text'].includes(byName[k].type)));
    const fks=await client.query(`SELECT source.attname AS source,c.confrelid::regclass::text AS target,dest.attname AS dest,c.confdeltype::text AS action
      FROM pg_constraint c JOIN pg_attribute source ON source.attrelid=c.conrelid AND c.conkey=ARRAY[source.attnum]::smallint[]
      JOIN pg_attribute dest ON dest.attrelid=c.confrelid AND c.confkey=ARRAY[dest.attnum]::smallint[]
      WHERE c.conrelid='public.business_staff_shift_versions'::regclass AND c.contype='f' AND c.convalidated
        AND source.attname IN ('business_id','restaurant_id','shift_id','user_id')`);
    const expected={business_id:['businesses','c'],restaurant_id:['food_restaurants','c'],shift_id:['business_staff_shifts','c'],user_id:['users','n']};
    assert(fks.rows.length===4&&fks.rows.every(f=>expected[f.source]&&[expected[f.source][0],'public.'+expected[f.source][0]].includes(f.target)&&f.dest==='id'&&f.action===expected[f.source][1]));
    const cipherColumn=await client.query(`SELECT atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.business_shift_version_wage_private'::regclass
      AND attname='hourly_wage_cents_encrypted' AND NOT attisdropped`);
    assert(cipherColumn.rows.length===1&&cipherColumn.rows[0].type==='text'&&cipherColumn.rows[0].required);
    const triggers=await client.query(`SELECT t.tgenabled,t.tgtype::int AS type,t.tgname,p.proname,p.prosrc,p.pronamespace::regnamespace::text AS namespace,t.tgattr::text AS columns
      FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE
        (t.tgrelid='public.business_staff_shift_versions'::regclass AND t.tgname='trg_shift_versions_immutable')
        OR (t.tgrelid='public.business_staff_shifts'::regclass AND t.tgname='trg_capture_shift_version')`);
    assert(triggers.rows.length===2&&triggers.rows.every(t=>['O','A'].includes(t.tgenabled)&&t.namespace==='public'&&t.columns===''&&typeof t.prosrc==='string'&&createHash('sha256').update(t.prosrc).digest('hex')===TRIGGER_BODY_SHA256[t.proname])&&
      triggers.rows.some(t=>t.tgname==='trg_shift_versions_immutable'&&t.type===19&&t.proname==='reject_shift_version_update')&&
      triggers.rows.some(t=>t.tgname==='trg_capture_shift_version'&&t.type===21&&t.proname==='capture_business_staff_shift_version'));

}
async function verify(client,{env=process.env,batchSize=5,maxRows=20000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);
  safeBound(batchSize,25);safeBound(maxRows,20000);safeBound(maxDurationMs,120000);
  const report={evidenceMode:'shift-version-wage-sidecar-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,coverageComplete:false,activationReady:false,...counters()};
  const deadline=performance.now()+maxDurationMs;
  let began=false,after=null;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    await client.query("SET LOCAL DateStyle = 'ISO, YMD'");
    const posture=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    assert(posture.rows.length===1&&posture.rows[0].isolation==='repeatable read'&&posture.rows[0].read_only==='on'&&posture.rows[0].row_security==='off');
    await validateSchema(client);
    while(performance.now()<deadline){
      const take=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(
        `SELECT ${PROJECTION} ${FROM}
         WHERE ($1::bigint IS NULL OR w.id>$1::bigint) ORDER BY w.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const counts=inspect(row,keys);for(const key of COUNTS)report[key]+=counts[key];
        report.checked++;after=recordId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query('SELECT COUNT(*)::int AS n FROM public.business_shift_version_wage_private p LEFT JOIN public.business_staff_shift_versions w ON w.id=p.version_id WHERE w.id IS NULL');
    report.orphan=Number(orphan.rows[0].n);
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.coverageComplete=report.complete&&report.orphan===0&&report.authenticatedCurrent===report.checked;
  return report;
}
// Run bounded owner-only missing-sidecar or retired-key repair in one
// transaction, taking parent row locks first, then projecting exact source
// and old sidecar. No original shift version field is ever modified.
async function repairBatch(client,{env=process.env,mode='apply',limit=10}={}){
  assert(['apply','rotate'].includes(mode));safeBound(limit,25);
  const keys=prepareKeys(env),result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,skipped:0,invalid:0};
  let began=false;
  try{
    await client.query('BEGIN');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    await client.query("SET LOCAL DateStyle = 'ISO, YMD'");
    await validateSchema(client);
    const predicate=mode==='apply'?'p.version_id IS NULL':"p.version_id IS NOT NULL AND p.hourly_wage_cents_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const params=mode==='apply'?[limit]:[limit,keys.activeKeyId];
    const {rows:ids}=await client.query(`SELECT w.id::text AS id FROM public.business_staff_shift_versions w
      LEFT JOIN public.business_shift_version_wage_private p ON p.version_id=w.id WHERE ${predicate} ORDER BY w.id LIMIT $1 FOR UPDATE OF w SKIP LOCKED`,params);
    for(const {id}of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${PROJECTION} ${FROM} WHERE w.id=$1::bigint`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],classified=inspect(row,keys);
      if((mode==='apply'&&!classified.missing)||(mode==='rotate'&&!classified.authenticatedRetired)){
        if(classified.authenticatedCurrent)result.skipped++;else result.invalid++;
        continue;
      }
      const cipher=encode(row,keys);
      // Parent lock plus exact source CAS; rotation also matches old
      // shadow. No legal timestamps, status or retained content changed.
      const params=[recordId(row.id),cipher,row.hourly_wage_cents,row.user_id,row.business_id,row.restaurant_id,row.location_id,row.shift_id,row.version_number];
      const clauses=['w.id=$1::bigint','w.hourly_wage_cents IS NOT DISTINCT FROM $3::integer','w.user_id IS NOT DISTINCT FROM $4::uuid',
        'w.business_id IS NOT DISTINCT FROM $5::integer','w.restaurant_id IS NOT DISTINCT FROM $6::bigint','w.location_id IS NOT DISTINCT FROM $7::bigint',
        'w.shift_id IS NOT DISTINCT FROM $8::bigint','w.version_number IS NOT DISTINCT FROM $9::integer'];
      for(const field of TIME_FIELDS){
        params.push(row[field]);clauses.push(`extract(epoch FROM w.${field})::text IS NOT DISTINCT FROM $${params.length}::text`);
      }
      for(const field of TEXT_FIELDS){
        params.push(row[field]);clauses.push(`w.${field}::text COLLATE "C" IS NOT DISTINCT FROM $${params.length}::text COLLATE "C"`);
      }
      clauses.push(`(${SCOPE_MATCH})`);const where=clauses.join(' AND ');
      const change=mode==='apply'
        ? await client.query(`INSERT INTO public.business_shift_version_wage_private(version_id,hourly_wage_cents_encrypted)
            SELECT w.id,$2 FROM public.business_staff_shift_versions w WHERE ${where} ON CONFLICT DO NOTHING RETURNING hourly_wage_cents_encrypted`,params)
        : await client.query(`UPDATE public.business_shift_version_wage_private p SET hourly_wage_cents_encrypted=$2 FROM public.business_staff_shift_versions w
            WHERE p.version_id=w.id AND ${where} AND p.hourly_wage_cents_encrypted COLLATE "C" IS NOT DISTINCT FROM $${params.length+1}::text COLLATE "C" RETURNING p.hourly_wage_cents_encrypted`,
            [...params,row.hourly_wage_cents_encrypted]);
      if(change.rows.length!==1){result.skipped++;continue;}
      assert(change.rows[0].hourly_wage_cents_encrypted===cipher&&read(row,cipher,keys).value===row.hourly_wage_cents);
      result.changed++;
    }
    await client.query('COMMIT');began=false;
    return result;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
}
async function runOwnerMaintenance({pool,mode='verify',options}={}){
  assert(activation.ownerMaintenance&&mode==='verify');
  prepareKeys(process.env);const client=await (pool||require('../db')).connect();
  try{return await verify(client,{...options,env:process.env});}
  finally{client.release();}
}
module.exports={prepareKeys,runOwnerMaintenance,activationReady,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verify,repairBatch,encode,read,inspect})}:{})};

'use strict';

const {performance}=require('node:perf_hooks');
const activation=require('./restaurantLocationRateActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX='restaurant-location-rate:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=8*MAX_BYTES+4096;
const failure=()=>new Error('Restaurant location rate encryption unavailable');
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
function context(row){
  assert(row&&typeof row.member_id==='string'&&UUID.test(row.member_id)&&row.scopeMatched===true&&
    typeof row.business_id==='number'&&Number.isInteger(row.business_id)&&row.business_id>=-2147483648&&row.business_id<=2147483647&&
    (row.pay_rate_period===null||['hour','week','month','year'].includes(row.pay_rate_period)));
  return {purpose:'payroll',table:'restaurant_location_rate_private',column:'pay_rate_cents_encrypted',
    rowId:JSON.stringify(['restaurant-location-rate-proof-v1',recordId(row.id),String(row.business_id),recordId(row.restaurant_id),
      recordId(row.location_id),recordId(row.membership_id),row.member_id,row.pay_rate_period])};
}
function validRate(value){
  return value===null||typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=2147483647&&!Object.is(value,-0);
}
function encode(row,keys){
  assert(validRate(row.pay_rate_cents));
  const envelope=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(row.pay_rate_cents),context(row));
  assert(read(row,envelope,keys).value===row.pay_rate_cents);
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
// Two reviewed assignment producers, both default-null. Caller owns the
// existing transaction/savepoint. Never manufacture a non-null store wage.
const LEGACY_SQL=Object.freeze({
  replace:`INSERT INTO restaurant_location_memberships
             (restaurant_id, location_id, membership_id, role_override, status, created_by)
           VALUES ($1, $2, $3, $4, 'active', $5)`,
  onboarding:`INSERT INTO restaurant_location_memberships (restaurant_id, location_id, membership_id, status, created_by)
       VALUES ($1, $2, $3, 'active', $4)
       ON CONFLICT DO NOTHING`
});
function safeId(value){
  assert(typeof value==='string'||typeof value==='bigint'||Number.isSafeInteger(value));
  return recordId(String(value));
}
function activationReady(){return false;}
async function insertLocationAssignment(client,format,params){
  assert(Object.hasOwn(LEGACY_SQL,format)&&Array.isArray(params)&&params.length===(format==='replace'?5:4));
  const sql=LEGACY_SQL[format];
  if(!activation.dualWrite)return client.query(sql,params);
  try{
    const keys=prepareKeys();
    const inserted=await client.query(sql+' RETURNING id::text AS id',params);
    if(format==='onboarding'&&inserted.rows.length===0)return inserted;
    assert(inserted.rows.length===1);
    const {rows}=await client.query(`SELECT ${PROJECTION} ${FROM}
      WHERE w.id=$1::bigint AND w.restaurant_id=$2::bigint AND w.location_id=$3::bigint AND w.membership_id=$4::bigint`,
      [safeId(inserted.rows[0].id),safeId(params[0]),safeId(params[1]),safeId(params[2])]);
    assert(rows.length===1&&inspect(rows[0],keys).missing===1&&rows[0].pay_rate_cents===null&&rows[0].pay_rate_period===null);
    const row=rows[0],cipher=encode(row,keys);
    const result=await client.query('INSERT INTO public.restaurant_location_rate_private(assignment_id,pay_rate_cents_encrypted) VALUES($1,$2) RETURNING pay_rate_cents_encrypted',[row.id,cipher]);
    assert(result.rows.length===1&&result.rows[0].pay_rate_cents_encrypted===cipher&&read(row,cipher,keys).value===row.pay_rate_cents);
    return inserted;
  }catch{throw failure();}
}
const COUNTS=['missing','invalid','ownerless','scopeMismatch','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function inspect(row,keys){
  const out=counters();
  if(!row||typeof row.id!=='string'){out.invalid++;return out;}
  try{recordId(row.id);}catch{out.invalid++;return out;}
  if(!row.member_id){out.ownerless++;return out;}
  if(row.scopeMatched!==true){out.scopeMismatch++;return out;}
  if(row.cipherOversized){out.oversized++;return out;}
  if(!validRate(row.pay_rate_cents)){out.invalid++;return out;}
  try{context(row);}catch{out.invalid++;return out;}
  if(row.pay_rate_cents_encrypted===null){out.missing++;return out;}
  try{
    const proof=read(row,row.pay_rate_cents_encrypted,keys);
    if(proof.value!==row.pay_rate_cents){out.mismatch++;return out;}
    out[proof.current?'authenticatedCurrent':'authenticatedRetired']++;
  }catch{out.invalid++;}
  return out;
}
const SCOPE_MATCH=`EXISTS(SELECT 1 FROM public.business_members bm
  JOIN public.food_restaurants fr ON fr.business_id=bm.business_id AND fr.id=w.restaurant_id
  JOIN public.restaurant_locations rl ON rl.restaurant_id=fr.id AND rl.id=w.location_id
  JOIN public.users u ON u.id=bm.member_id WHERE bm.id=w.membership_id)`;
const PROJECTION=`w.id::text AS id,w.restaurant_id::text AS restaurant_id,w.location_id::text AS location_id,w.membership_id::text AS membership_id,
  bm.business_id,bm.member_id::text AS member_id,${SCOPE_MATCH} AS "scopeMatched",w.pay_rate_period,w.pay_rate_cents,
  CASE WHEN octet_length(p.pay_rate_cents_encrypted)<=${MAX_CIPHER_BYTES} THEN p.pay_rate_cents_encrypted END AS pay_rate_cents_encrypted,
  COALESCE(octet_length(p.pay_rate_cents_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS "cipherOversized"`;
const FROM='FROM public.restaurant_location_memberships w LEFT JOIN public.business_members bm ON bm.id=w.membership_id LEFT JOIN public.restaurant_location_rate_private p ON p.assignment_id=w.id';
function safeBound(value,cap){assert(Number.isSafeInteger(value)&&value>=1&&value<=cap);return value;}
async function validateSchema(client){
    const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.restaurant_location_memberships'::regclass AND i.indisprimary`);
    assert(pk.rows.length===1&&pk.rows[0].name==='id'&&pk.rows[0].type==='bigint');
    const sidecar=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
      EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
        AND c.confrelid='public.restaurant_location_memberships'::regclass AND c.convalidated AND c.confdeltype='c'
        AND c.conkey=ARRAY[a.attnum]::smallint[]
        AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.restaurant_location_rate_private'::regclass AND i.indisprimary`);
    assert(sidecar.rows.length===1&&sidecar.rows[0].name==='assignment_id'&&sidecar.rows[0].type==='bigint'&&sidecar.rows[0].fk===true);
    const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children
      FROM pg_class c WHERE c.oid IN ('public.restaurant_location_memberships'::regclass,'public.restaurant_location_rate_private'::regclass)`);
    assert(relation.rows.length===2&&relation.rows.every(row=>row.relkind==='r'&&row.children===false));
    const columns=await client.query(`SELECT attname AS name,atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.restaurant_location_memberships'::regclass AND NOT attisdropped
      AND attname IN ('restaurant_id','location_id','membership_id','pay_rate_cents','pay_rate_period')`);
    const byName=Object.fromEntries(columns.rows.map(r=>[r.name,r]));
    assert(columns.rows.length===5&&['restaurant_id','location_id','membership_id'].every(k=>byName[k].type==='bigint'&&byName[k].required)&&
      byName.pay_rate_cents.type==='integer'&&['character varying','text'].includes(byName.pay_rate_period.type));
    const fks=await client.query(`SELECT
      EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.restaurant_location_memberships'::regclass AND c.contype='f' AND c.convalidated AND c.confdeltype='c' AND c.confrelid='public.business_members'::regclass
      AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='membership_id')]::smallint[]
      AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS member_fk,
      EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.restaurant_location_memberships'::regclass AND c.contype='f' AND c.convalidated AND c.confdeltype='c' AND c.confrelid='public.restaurant_locations'::regclass
      AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='restaurant_id'),(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='location_id')]::smallint[]
      AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='restaurant_id'),(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS location_fk`);
    assert(fks.rows.length===1&&fks.rows[0].member_fk===true&&fks.rows[0].location_fk===true);
    const cipherColumn=await client.query(`SELECT atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.restaurant_location_rate_private'::regclass
      AND attname='pay_rate_cents_encrypted' AND NOT attisdropped`);
    assert(cipherColumn.rows.length===1&&cipherColumn.rows[0].type==='text'&&cipherColumn.rows[0].required);
    const trigger=await client.query(`SELECT t.tgenabled,t.tgtype::int AS type,p.proname,p.prosecdef,
      p.pronamespace::regnamespace::text AS namespace, t.tgattr::text AS columns
      FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.restaurant_location_memberships'::regclass AND t.tgname='trg_restaurant_location_rate_private_invalidate'`);
    assert(trigger.rows.length===1&&['O','A'].includes(trigger.rows[0].tgenabled)&&trigger.rows[0].type===17&&
      trigger.rows[0].proname==='invalidate_restaurant_location_rate_private'&&trigger.rows[0].prosecdef&&
      trigger.rows[0].namespace==='public'&&trigger.rows[0].columns==='');
}
async function verify(client,{env=process.env,batchSize=5,maxRows=20000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);
  safeBound(batchSize,25);safeBound(maxRows,20000);safeBound(maxDurationMs,120000);
  const report={evidenceMode:'restaurant-location-rate-sidecar-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,knownWriterCoverageComplete:false,coverageComplete:false,activationReady:false,...counters()};
  const deadline=performance.now()+maxDurationMs;
  let began=false,after=null;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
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
    const orphan=await client.query('SELECT COUNT(*)::int AS n FROM public.restaurant_location_rate_private p LEFT JOIN public.restaurant_location_memberships w ON w.id=p.assignment_id WHERE w.id IS NULL');
    report.orphan=Number(orphan.rows[0].n);
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.coverageComplete=report.complete&&report.orphan===0&&report.authenticatedCurrent===report.checked;
  return report;
}
// Run bounded owner-only missing-sidecar or retired-key repair in one
// transaction, taking parent row locks first, then projecting exact source
// and old sidecar. No original location rate field is ever modified.
async function repairBatch(client,{env=process.env,mode='apply',limit=10}={}){
  assert(['apply','rotate'].includes(mode));safeBound(limit,25);
  const keys=prepareKeys(env),result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,skipped:0,invalid:0};
  let began=false;
  try{
    await client.query('BEGIN');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    await validateSchema(client);
    const predicate=mode==='apply'?'p.assignment_id IS NULL':"p.assignment_id IS NOT NULL AND p.pay_rate_cents_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const params=mode==='apply'?[limit]:[limit,keys.activeKeyId];
    const {rows:ids}=await client.query(`SELECT w.id::text AS id FROM public.restaurant_location_memberships w
      LEFT JOIN public.restaurant_location_rate_private p ON p.assignment_id=w.id WHERE ${predicate} ORDER BY w.id LIMIT $1 FOR UPDATE OF w SKIP LOCKED`,params);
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
      const params=[recordId(row.id),cipher,row.pay_rate_cents,row.pay_rate_period,row.restaurant_id,row.location_id,row.membership_id,row.business_id,row.member_id];
      const where=`w.id=$1::bigint AND w.pay_rate_cents IS NOT DISTINCT FROM $3::integer
        AND w.pay_rate_period::text COLLATE "C" IS NOT DISTINCT FROM $4::text COLLATE "C"
        AND w.restaurant_id=$5::bigint AND w.location_id=$6::bigint AND w.membership_id=$7::bigint
        AND EXISTS(SELECT 1 FROM public.business_members bm WHERE bm.id=w.membership_id AND bm.business_id=$8::integer AND bm.member_id=$9::uuid)
        AND ${SCOPE_MATCH}`;
      const change=mode==='apply'
        ? await client.query(`INSERT INTO public.restaurant_location_rate_private(assignment_id,pay_rate_cents_encrypted)
            SELECT w.id,$2 FROM public.restaurant_location_memberships w WHERE ${where} ON CONFLICT DO NOTHING RETURNING pay_rate_cents_encrypted`,params)
        : await client.query(`UPDATE public.restaurant_location_rate_private p SET pay_rate_cents_encrypted=$2 FROM public.restaurant_location_memberships w
            WHERE p.assignment_id=w.id AND ${where} AND p.pay_rate_cents_encrypted COLLATE "C" IS NOT DISTINCT FROM $10::text COLLATE "C" RETURNING p.pay_rate_cents_encrypted`,
            [...params,row.pay_rate_cents_encrypted]);
      if(change.rows.length!==1){result.skipped++;continue;}
      assert(change.rows[0].pay_rate_cents_encrypted===cipher&&read(row,cipher,keys).value===row.pay_rate_cents);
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
module.exports={prepareKeys,insertLocationAssignment,runOwnerMaintenance,activationReady,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verify,repairBatch,encode,read,inspect})}:{})};

'use strict';
const crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const activation=require('./lastLoginIpActivation');
const failure=()=>new Error('Last login IP encryption unavailable');
const assert=v=>{if(!v)throw failure();};
const PURPOSE='address',PREFIX='user-last-login-ip:v1:',DOMAIN='oxsteed:user-last-login-ip:postgres-inet:v1\0';
const KEY_ID=/^[a-z][a-z0-9-]{1,63}$/,UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_CIPHER=4096;
function canonical(s,len){
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;
  const b=Buffer.from(s,'base64url');return b.toString('base64url')===s&&(len===undefined||b.length===len);
}
function hexKey(value){assert(typeof value==='string'&&/^[0-9a-f]{64}$/i.test(value.trim()));return Buffer.from(value.trim(),'hex');}
function prepareKeys(env=process.env){
  try{
    const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
    const ring=loadKeyring(pinned),active=ring.activeByPurpose.get(PURPOSE);
    assert(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
    const kek=hexKey(pinned.OXSTEED_KEK),legacy=pinned.ENCRYPTION_KEY?hexKey(pinned.ENCRYPTION_KEY):null;
    const index=hexKey(env.OXSTEED_LAST_LOGIN_IP_HMAC_KEY),indexId=env.OXSTEED_LAST_LOGIN_IP_HMAC_KEY_ID;
    assert(KEY_ID.test(indexId)&&!indexId.includes('bootstrap'));
    assert(!index.equals(kek)&&(!legacy||(!legacy.equals(kek)&&!index.equals(legacy)))&&!active.dek.equals(kek));
    assert(!index.equals(deriveBootstrapDek(kek,PURPOSE))&&(!legacy||!index.equals(deriveBootstrapDek(legacy,PURPOSE))));
    assert(!active.dek.equals(deriveBootstrapDek(kek,PURPOSE))&&(!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,PURPOSE)))));
    const distinct=new Set();
    for(const entry of ring.keys.values()){
      const hex=entry.dek.toString('hex');assert(!distinct.has(hex)&&!entry.dek.equals(index));distinct.add(hex);
    }
    for(const name of ['OXSTEED_BLIND_INDEX_KEY','OXSTEED_IP_HMAC_KEY','OXSTEED_ACCESS_GATE_IP_HMAC_KEY']){
      if(env[name])assert(!index.equals(hexKey(env[name])));
    }
    const raw=JSON.parse(pinned.OXSTEED_DEK_KEYRING);
    for(const record of Array.isArray(raw)?raw:raw.keys){
      const p=record.wrapped.split('.');assert(p.length===4&&p[0]==='w1'&&canonical(p[1],12)&&canonical(p[2],32)&&canonical(p[3],16));
    }
    return {ring,env:pinned,activeKeyId:active.keyId,index,indexId};
  }catch{throw failure();}
}
function ownerId(id){assert(typeof id==='string'&&UUID.test(id));return id;}
function ctx(id){return {purpose:PURPOSE,table:'user_last_login_ip_private',column:'ip_encrypted',rowId:ownerId(id)};}
// inet_send's fixed format encodes family, mask, inet/cidr flag, length, address.
// We never apply JS IP normalization. PG's inet_out is the actual wire display.
function validateValue(value){
  if(value===null)return true;
  if(!value||typeof value!=='object'||Object.keys(value).join(',')!=='display,equality')return false;
  if(typeof value.display!=='string'||value.display.length<1||value.display.length>64||!/^[0-9a-f:.\/]+$/i.test(value.display))return false;
  if(typeof value.equality!=='string'||!/^(?:[0-9a-f]{2})+$/.test(value.equality))return false;
  const b=Buffer.from(value.equality,'hex');
  return (b.length===8&&b[0]===2&&b[1]<=32&&b[2]===0&&b[3]===4)||
    (b.length===20&&b[0]===3&&b[1]<=128&&b[2]===0&&b[3]===16);
}
function sourceValue(row){
  const value=row.display===null&&row.equality===null?null:{display:row.display,equality:row.equality};
  assert(validateValue(value));return value;
}
function indexFor(value,keys){
  assert(validateValue(value));return value===null?null:crypto.createHmac('sha256',keys.index).update(DOMAIN).update(Buffer.from(value.equality,'hex')).digest('hex');
}
function encode(row,keys){
  const value=sourceValue(row);
  return {ip_encrypted:_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(value),ctx(row.id)),ip_bidx:indexFor(value,keys),ip_index_key_id:keys.indexId};
}
function authenticate(row,keys){
  assert(typeof row.ip_encrypted==='string'&&row.ip_encrypted.length<=MAX_CIPHER);
  const p=row.ip_encrypted.split('.');
  assert(p.length===5&&p[0]==='v2'&&KEY_ID.test(p[1])&&canonical(p[2],12)&&canonical(p[3])&&canonical(p[4],16));
  assert(keys.ring.keys.get(p[1])?.purpose===PURPOSE);
  const raw=_internals.decryptWithKeyring(keys.ring,row.ip_encrypted,ctx(row.id),keys.env);
  assert(raw.startsWith(PREFIX));const value=JSON.parse(raw.slice(PREFIX.length));
  assert(validateValue(value)&&PREFIX+JSON.stringify(value)===raw);
  return {value,current:p[1]===keys.activeKeyId};
}
function inspect(row,keys){
  if(row.oversized)return 'invalid';
  try{
    ownerId(row.id);const exact=sourceValue(row);
    if(row.sidecar_id===null)return 'missing';
    assert(row.sidecar_id===row.id);
    const proof=authenticate(row,keys);
    if(JSON.stringify(proof.value)!==JSON.stringify(exact))return 'mismatch';
    if(row.ip_index_key_id!==keys.indexId)return 'staleIndexGeneration';
    if(row.ip_bidx!==indexFor(proof.value,keys))return 'indexMismatch';
    return proof.current?'authenticatedCurrent':'authenticatedRetired';
  }catch{return 'invalid';}
}
const SOURCE_EXPR=`inet_out(u.last_login_ip)::text AS display,encode(inet_send(u.last_login_ip),'hex') AS equality`;
const SOURCE=`u.id::text AS id,${SOURCE_EXPR},u.last_login_at::text AS last_login_at,
  p.user_id::text AS sidecar_id,CASE WHEN octet_length(p.ip_encrypted)<=${MAX_CIPHER} THEN p.ip_encrypted END AS ip_encrypted,
  p.ip_bidx,p.ip_index_key_id,COALESCE(octet_length(p.ip_encrypted)>${MAX_CIPHER},false) AS oversized`;
// Transitional strict reads inspect only legacy presence, never the INET
// value. A missing shadow for exact NULL is legitimate until a future
// independently reviewed authenticated null-initialization/drop release.
function projection(alias='u'){
  assert(alias==='u');
  return `(${alias}.last_login_ip IS NULL) AS "__lip_source_null",
    lip.user_id::text AS "__lip_owner",CASE WHEN octet_length(lip.ip_encrypted)<=${MAX_CIPHER} THEN lip.ip_encrypted END AS "__lip_cipher",
    lip.ip_bidx AS "__lip_index",lip.ip_index_key_id AS "__lip_generation"`;
}
const strictJoin='LEFT JOIN public.user_last_login_ip_private lip ON lip.user_id=u.id';
function strictValue(row,keys){
  assert(row&&typeof row.__lip_source_null==='boolean');
  const id=ownerId(row.id);
  if(row.__lip_owner===null){
    assert(row.__lip_source_null&&row.__lip_cipher===null&&row.__lip_index===null&&row.__lip_generation===null);
    return {display:null,index:null};
  }
  assert(row.__lip_owner===id);
  const proof=authenticate({id,ip_encrypted:row.__lip_cipher},keys);
  assert(proof.current&&row.__lip_generation===keys.indexId&&(proof.value===null)===row.__lip_source_null);
  const index=indexFor(proof.value,keys);
  assert(index===row.__lip_index);
  return {display:proof.value===null?null:proof.value.display,index};
}
function strictKeys(){assert(activation.strictRead&&activation.dualWrite);return prepareKeys();}
function hydrateDisplays(rows){
  if(!activation.strictRead)return rows;
  const keys=strictKeys();
  return rows.map(row=>{
    const value=strictValue(row,keys),out={...row,last_login_ip:value.display};
    for(const key of ['__lip_source_null','__lip_owner','__lip_cipher','__lip_index','__lip_generation'])delete out[key];
    return out;
  });
}
function hydrateDisplay(row){return hydrateDisplays([row])[0];}
async function sameIpPair(client,buyerId,affiliateId){
  const keys=strictKeys();
  const ids=[buyerId,affiliateId].filter(x=>x!==null&&x!==undefined);
  ids.forEach(ownerId);
  const {rows}=await client.query(`SELECT u.id::text AS id,${projection()} FROM public.users u ${strictJoin}
    WHERE u.id=ANY($1::uuid[])`,[ids]);
  const map=new Map();
  for(const row of rows){
    assert(ids.includes(row.id)&&!map.has(row.id));
    map.set(row.id,strictValue(row,keys).index);
  }
  const a=map.get(buyerId),b=map.get(affiliateId);
  return Boolean(a&&b&&a===b);
}
// Exact PostgreSQL timestamp order, including sub-millisecond precision,
// infinities, nulls and canonical UUID ties. Only index/ID/timestamp are
// retained in the grouping map, never display or decrypted address data.
function orderTime(value){
  if(value===null)return {rank:3};
  if(value==='-infinity')return {rank:0};
  if(value==='infinity')return {rank:2};
  assert(typeof value==='string'&&/^-?\d+$/.test(value));return {rank:1,micros:BigInt(value)};
}
function compareMembers(a,b){
  const x=orderTime(a.time),y=orderTime(b.time);
  if(x.rank!==y.rank)return x.rank-y.rank;
  if(x.rank===1&&x.micros!==y.micros)return x.micros<y.micros?-1:1;
  return a.id===b.id?0:a.id<b.id?-1:1;
}
async function strictGroups(client,whereFragment,params,{batchSize=1000,maxRows=500000,maxDurationMs=120000}={}){
  const keys=strictKeys();bounds(batchSize,1000);bounds(maxRows,500000);bounds(maxDurationMs,120000);
  const {rows:posture}=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only");
  assert(posture.length===1&&posture[0].isolation==='repeatable read'&&posture[0].read_only==='on');
  await client.query("SET LOCAL statement_timeout = '5s'");
  const deadline=performance.now()+maxDurationMs,byKey=new Map();let after=null,checked=0;
  for(;;){
    assert(performance.now()<deadline);
    const take=Math.min(batchSize,maxRows-checked);
    const {rows}=await client.query(`SELECT u.id::text AS id,
      CASE WHEN u.created_at IS NULL THEN NULL WHEN u.created_at='infinity'::timestamptz THEN 'infinity'
        WHEN u.created_at='-infinity'::timestamptz THEN '-infinity'
        ELSE (extract(epoch FROM u.created_at)*1000000)::numeric(30,0)::text END AS sort_time,
      ${projection()} FROM public.users u ${strictJoin}
      WHERE (${whereFragment}) AND ($${params.length+1}::uuid IS NULL OR u.id>$${params.length+1}::uuid)
      ORDER BY u.id LIMIT $${params.length+2}`,[...params,after,take+1]);
    for(const row of rows.slice(0,take)){
      assert(performance.now()<deadline&&(!after||row.id>after));orderTime(row.sort_time);
      const {index}=strictValue(row,keys);
      if(index!==null){const group=byKey.get(index)||[];group.push({id:row.id,time:row.sort_time});byKey.set(index,group);}
      after=row.id;checked++;
    }
    assert(performance.now()<deadline);
    if(rows.length<=take)break;
    assert(checked<maxRows); // never return partial groups
  }
  return [...byKey.values()].filter(group=>group.length>1).map(group=>({user_ids:group.sort(compareMembers).map(x=>x.id)}));
}
async function writeLastLoginIp(db,ip,id,{touchTimestamp=false}={}){
  const update=touchTimestamp?'UPDATE users SET last_login_at = NOW(), last_login_ip = $1 WHERE id = $2':'UPDATE users SET last_login_ip = $1 WHERE id = $2';
  if(!activation.dualWrite)return db.query(update,[ip,id]);
  const keys=prepareKeys();ownerId(id);
  const client=await db.connect();let began=false;
  try{
    await client.query('BEGIN');began=true;
    // Same UPDATE and PostgreSQL coercion as the legacy writer. The parent
    // row stays locked through sidecar UPSERT; no separate JS interpretation.
    const {rows}=await client.query(update+` RETURNING id::text AS id,inet_out(last_login_ip)::text AS display,encode(inet_send(last_login_ip),'hex') AS equality`,[ip,id]);
    assert(rows.length<=1);
    if(rows.length){
      const row=rows[0];assert(row.id===id);
      const values=encode(row,keys);
      const saved=await client.query(`INSERT INTO public.user_last_login_ip_private(user_id,ip_encrypted,ip_bidx,ip_index_key_id)
        VALUES($1,$2,$3,$4) ON CONFLICT(user_id) DO UPDATE SET ip_encrypted=EXCLUDED.ip_encrypted,ip_bidx=EXCLUDED.ip_bidx,ip_index_key_id=EXCLUDED.ip_index_key_id
        RETURNING user_id::text AS sidecar_id,ip_encrypted,ip_bidx,ip_index_key_id`,[id,values.ip_encrypted,values.ip_bidx,values.ip_index_key_id]);
      assert(saved.rows.length===1&&inspect({...row,...saved.rows[0]},keys)==='authenticatedCurrent');
    }
    await client.query('COMMIT');began=false;return {rowCount:rows.length,rows:[]};
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  finally{client.release();}
}
async function schema(client){
  const pk=await client.query(`SELECT i.indrelid::regclass::text AS relation,a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indisprimary AND i.indrelid IN ('public.users'::regclass,'public.user_last_login_ip_private'::regclass)`);
  assert(pk.rows.length===2&&pk.rows.every(r=>r.type==='uuid')&&pk.rows.some(r=>r.name==='id')&&pk.rows.some(r=>r.name==='user_id'));
  const fk=await client.query(`SELECT count(*)::int AS n FROM pg_constraint c WHERE c.conrelid='public.user_last_login_ip_private'::regclass
    AND c.confrelid='public.users'::regclass AND c.contype='f' AND c.convalidated AND c.confdeltype='c'
    AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='user_id')]::smallint[]
    AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]`);
  assert(fk.rows[0].n===1);
  const rel=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children FROM pg_class c
    WHERE c.oid IN ('public.users'::regclass,'public.user_last_login_ip_private'::regclass)`);
  assert(rel.rows.length===2&&rel.rows.every(r=>r.relkind==='r'&&!r.children));
  const type=await client.query(`SELECT format_type(atttypid,atttypmod) AS type FROM pg_attribute WHERE attrelid='public.users'::regclass AND attname='last_login_ip' AND NOT attisdropped`);
  assert(type.rows.length===1&&type.rows[0].type==='inet');
  const trigger=await client.query(`SELECT count(*)::int AS n FROM pg_trigger t
    WHERE t.tgrelid='public.users'::regclass AND t.tgname='trg_user_last_login_ip_private_invalidate'
      AND NOT t.tgisinternal AND t.tgenabled IN ('O','A') AND t.tgtype=17
      AND t.tgfoid='public.invalidate_user_last_login_ip_private()'::regprocedure
      AND t.tgattr::text=(SELECT attnum::text FROM pg_attribute WHERE attrelid=t.tgrelid AND attname='last_login_ip')`);
  assert(trigger.rows[0].n===1);
}
function bounds(n,max){assert(Number.isSafeInteger(n)&&n>=1&&n<=max);}
const counts=['missing','invalid','mismatch','staleIndexGeneration','indexMismatch','authenticatedCurrent','authenticatedRetired'];
async function verify(client,{env=process.env,batchSize=50,maxRows=50000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);bounds(batchSize,100);bounds(maxRows,50000);bounds(maxDurationMs,120000);
  const report={evidenceMode:'last-login-ip-sidecar-only',activeKeyId:keys.activeKeyId,indexKeyId:keys.indexId,checked:0,nullSource:0,nonNullSource:0,legacyNullAbsent:0,authenticatedNullCurrent:0,authenticatedNonNullCurrent:0,complete:false,ready:false,...Object.fromEntries(counts.map(k=>[k,0]))};
  const deadline=performance.now()+maxDurationMs;let after=null,began=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');
    const {rows:posture}=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    assert(posture.length===1&&posture[0].isolation==='repeatable read'&&posture[0].read_only==='on'&&posture[0].row_security==='off');await schema(client);
    while(performance.now()<deadline){
      const take=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(`SELECT ${SOURCE} FROM public.users u LEFT JOIN public.user_last_login_ip_private p ON p.user_id=u.id
        WHERE ($1::uuid IS NULL OR u.id>$1::uuid) ORDER BY u.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const state=inspect(row,keys),isNull=row.display===null&&row.equality===null;
        report[state]++;report.checked++;
        report[isNull?'nullSource':'nonNullSource']++;
        if(isNull&&state==='missing')report.legacyNullAbsent++;
        else if(state==='authenticatedCurrent')report[isNull?'authenticatedNullCurrent':'authenticatedNonNullCurrent']++;
        after=ownerId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query('SELECT count(*)::int AS n FROM public.user_last_login_ip_private p LEFT JOIN public.users u ON u.id=p.user_id WHERE u.id IS NULL');report.orphan=orphan.rows[0].n;
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.ready=report.complete&&report.orphan===0&&report.checked===report.authenticatedCurrent;
  report.transitionalReady=report.complete&&report.orphan===0&&report.checked===report.legacyNullAbsent+report.authenticatedNullCurrent+report.authenticatedNonNullCurrent;
  return report;
}
async function repair(client,{env=process.env,mode='apply',limit=25}={}){
  const keys=prepareKeys(env);bounds(limit,25);assert(['apply','rotate'].includes(mode));
  const result={mode,activeKeyId:keys.activeKeyId,indexKeyId:keys.indexId,checked:0,changed:0,invalid:0,skipped:0};let began=false;
  try{
    await client.query('BEGIN');began=true;await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');await schema(client);
    const predicate=mode==='apply'?'p.user_id IS NULL':"p.user_id IS NOT NULL AND p.ip_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const {rows:ids}=await client.query(`SELECT u.id::text AS id FROM public.users u LEFT JOIN public.user_last_login_ip_private p ON p.user_id=u.id
      WHERE ${predicate} ORDER BY u.id LIMIT $1 FOR UPDATE OF u SKIP LOCKED`,mode==='apply'?[limit]:[limit,keys.activeKeyId]);
    for(const {id}of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${SOURCE} FROM public.users u LEFT JOIN public.user_last_login_ip_private p ON p.user_id=u.id WHERE u.id=$1`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],state=inspect(row,keys);
      if(state!==(mode==='apply'?'missing':'authenticatedRetired')){if(state==='authenticatedCurrent')result.skipped++;else result.invalid++;continue;}
      const value=encode(row,keys);
      const params=[id,value.ip_encrypted,value.ip_bidx,value.ip_index_key_id,row.display,row.equality,row.last_login_at];
      const where=`u.id=$1::uuid AND inet_out(u.last_login_ip)::text IS NOT DISTINCT FROM $5 AND encode(inet_send(u.last_login_ip),'hex') IS NOT DISTINCT FROM $6
        AND u.last_login_at::text IS NOT DISTINCT FROM $7`;
      const changed=mode==='apply'?await client.query(`INSERT INTO public.user_last_login_ip_private(user_id,ip_encrypted,ip_bidx,ip_index_key_id)
        SELECT u.id,$2,$3,$4 FROM public.users u WHERE ${where} ON CONFLICT DO NOTHING RETURNING user_id::text AS sidecar_id,ip_encrypted,ip_bidx,ip_index_key_id`,params):
        await client.query(`UPDATE public.user_last_login_ip_private p SET ip_encrypted=$2,ip_bidx=$3,ip_index_key_id=$4 FROM public.users u
          WHERE p.user_id=u.id AND ${where} AND p.ip_encrypted=$8 AND p.ip_bidx IS NOT DISTINCT FROM $9 AND p.ip_index_key_id=$10
          RETURNING p.user_id::text AS sidecar_id,p.ip_encrypted,p.ip_bidx,p.ip_index_key_id`,[...params,row.ip_encrypted,row.ip_bidx,row.ip_index_key_id]);
      if(changed.rows.length!==1){result.skipped++;continue;}
      assert(inspect({...row,...changed.rows[0]},keys)==='authenticatedCurrent');result.changed++;
    }
    await client.query('COMMIT');began=false;return result;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
}
async function runOwnerMaintenance({pool,mode='verify',options}={}){
  assert(activation.ownerMaintenance&&['verify','apply','rotate'].includes(mode));
  if(mode!=='verify')assert(activation.dualWrite);
  prepareKeys();const client=await(pool||require('../db')).connect();
  try{return mode==='verify'?await verify(client,{...options,env:process.env}):await repair(client,{...options,env:process.env,mode});}
  finally{client.release();}
}
module.exports={writeLastLoginIp,runOwnerMaintenance,projection,strictJoin,hydrateDisplay,hydrateDisplays,sameIpPair,strictGroups,...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({prepareKeys,sourceValue,encode,authenticate,inspect,verify,repair,strictValue})}:{})};

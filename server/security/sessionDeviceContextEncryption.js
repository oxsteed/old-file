'use strict';
const crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const activation=require('./sessionDeviceContextActivation');
const failure=()=>new Error('Session device context encryption unavailable');
const assert=v=>{if(!v)throw failure();};
const PURPOSE='address',PREFIX='session-device-context:v1:',DOMAIN='oxsteed:session-device:sql-concat:v1\0';
const KEY_ID=/^[a-z][a-z0-9-]{1,63}$/,UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_TEXT=65536,MAX_CIPHER=16*MAX_TEXT+8192;
const FIELDS=['ip_address','user_agent','device_info'];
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
    const index=hexKey(env.OXSTEED_SESSION_DEVICE_HMAC_KEY),indexId=env.OXSTEED_SESSION_DEVICE_HMAC_KEY_ID;
    assert(typeof indexId==='string'&&KEY_ID.test(indexId)&&!indexId.includes('bootstrap'));
    assert(!index.equals(kek)&&(!legacy||(!legacy.equals(kek)&&!index.equals(legacy)))&&!active.dek.equals(kek));
    assert(!index.equals(deriveBootstrapDek(kek,PURPOSE))&&(!legacy||!index.equals(deriveBootstrapDek(legacy,PURPOSE))));
    assert(!active.dek.equals(deriveBootstrapDek(kek,PURPOSE))&&(!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,PURPOSE)))));
    const distinct=new Set();
    for(const entry of ring.keys.values()){
      const hex=entry.dek.toString('hex');assert(!distinct.has(hex)&&!entry.dek.equals(index));distinct.add(hex);
    }
    for(const name of ['OXSTEED_BLIND_INDEX_KEY','OXSTEED_IP_HMAC_KEY','OXSTEED_ACCESS_GATE_IP_HMAC_KEY','OXSTEED_LAST_LOGIN_IP_HMAC_KEY']){
      if(env[name])assert(!index.equals(hexKey(env[name])));
    }
    const raw=JSON.parse(pinned.OXSTEED_DEK_KEYRING);
    for(const record of Array.isArray(raw)?raw:raw.keys){
      const p=record.wrapped.split('.');assert(p.length===4&&p[0]==='w1'&&canonical(p[1],12)&&canonical(p[2],32)&&canonical(p[3],16));
    }
    return {ring,env:pinned,activeKeyId:active.keyId,index,indexId};
  }catch{throw failure();}
}
function ownerId(value){assert(typeof value==='string'&&UUID.test(value));return value;}
function sessionId(value){
  assert(typeof value==='string'||Number.isSafeInteger(value));
  const str=String(value);assert(/^(0|-?[1-9][0-9]{0,9})$/.test(str));
  const n=Number(str);assert(Number.isSafeInteger(n)&&n>=-2147483648&&n<=2147483647);return str;
}
function ctx(row){return {purpose:PURPOSE,table:'session_device_context_private',column:'context_encrypted',rowId:JSON.stringify([sessionId(row.id),ownerId(row.user_id)])};}
function validValue(value){
  return value&&typeof value==='object'&&Object.keys(value).join(',')===FIELDS.join(',')&&FIELDS.every(f=>{
    const v=value[f];return v===null||(typeof v==='string'&&!v.includes('\0')&&Buffer.byteLength(v,'utf8')<=MAX_TEXT&&
      Buffer.from(v,'utf8').toString('utf8')===v&&(f!=='ip_address'||[...v].length<=45));
  });
}
// Exact existing SQL concatenation. No normalization, trim, delimiter
// escaping, family conversion, or UA/device fallback change. SQL NULL IP
// has no AML fingerprint; an empty non-NULL IP is still eligible.
function equality(value){
  assert(validValue(value));return value.ip_address===null?null:Buffer.from((value.ip_address??'')+'|'+(value.user_agent??value.device_info??''),'utf8');
}
function sourceValue(row){
  assert(!row.sourceOversized);
  const value={ip_address:row.ip_address,user_agent:row.user_agent,device_info:row.device_info};assert(validValue(value));
  const bytes=equality(value);assert(row.equality_hex===(bytes===null?null:bytes.toString('hex')));return value;
}
function indexFor(value,keys){const bytes=equality(value);return bytes===null?null:crypto.createHmac('sha256',keys.index).update(DOMAIN).update(bytes).digest('hex');}
function encode(row,keys){
  const value=sourceValue(row);
  return {context_encrypted:_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(value),ctx(row)),device_bidx:indexFor(value,keys),device_index_key_id:keys.indexId};
}
function authenticate(row,keys){
  assert(typeof row.context_encrypted==='string'&&row.context_encrypted.length<=MAX_CIPHER);
  const p=row.context_encrypted.split('.');
  assert(p.length===5&&p[0]==='v2'&&KEY_ID.test(p[1])&&canonical(p[2],12)&&canonical(p[3])&&canonical(p[4],16));
  assert(keys.ring.keys.get(p[1])?.purpose===PURPOSE);
  const raw=_internals.decryptWithKeyring(keys.ring,row.context_encrypted,ctx(row),keys.env);
  assert(raw.startsWith(PREFIX));const value=JSON.parse(raw.slice(PREFIX.length));
  assert(validValue(value)&&PREFIX+JSON.stringify(value)===raw);
  return {value,current:p[1]===keys.activeKeyId};
}
function inspect(row,keys){
  if(row.user_id===null)return 'ownerless';
  if(row.sourceOversized||row.cipherOversized)return 'oversized';
  try{
    sessionId(row.id);ownerId(row.user_id);const exact=sourceValue(row);
    if(row.sidecar_id===null)return 'missing';
    assert(row.sidecar_id===sessionId(row.id));
    const proof=authenticate(row,keys);
    if(JSON.stringify(proof.value)!==JSON.stringify(exact))return 'mismatch';
    if(row.device_index_key_id!==keys.indexId)return 'staleIndexGeneration';
    if(row.device_bidx!==indexFor(proof.value,keys))return 'indexMismatch';
    return proof.current?'authenticatedCurrent':'authenticatedRetired';
  }catch{return 'invalid';}
}
// Transitional reads never project legacy context values. A genuinely
// blank session may lack a sidecar only while all three source NULL
// predicates are true. Present shadows must always authenticate.
const strictProjection=`s.user_id::text AS "__ctx_owner",p.session_id::text AS "__ctx_sidecar_id",
  (s.ip_address IS NULL) AS "__ctx_ip_null",(s.user_agent IS NULL) AS "__ctx_ua_null",(s.device_info IS NULL) AS "__ctx_device_null",
  CASE WHEN octet_length(p.context_encrypted)<=${MAX_CIPHER} THEN p.context_encrypted END AS "__ctx_cipher",
  p.device_bidx AS "__ctx_index",p.device_index_key_id AS "__ctx_generation"`;
const strictJoin='LEFT JOIN public.session_device_context_private p ON p.session_id=s.id';
function strictValue(row,keys,expectedOwner){
  const owner=ownerId(row.__ctx_owner),id=sessionId(row.id);
  if(expectedOwner!==undefined)assert(typeof expectedOwner==='string'&&owner===ownerId(expectedOwner.toLowerCase()));
  const presence=[row.__ctx_ip_null,row.__ctx_ua_null,row.__ctx_device_null];
  assert(presence.every(x=>typeof x==='boolean'));
  if(row.__ctx_sidecar_id===null){
    assert(presence.every(x=>x===true)&&row.__ctx_cipher===null&&row.__ctx_index===null&&row.__ctx_generation===null);
    return {ip_address:null,user_agent:null,device_info:null};
  }
  assert(row.__ctx_sidecar_id===id);
  const proof=authenticate({id,user_id:owner,context_encrypted:row.__ctx_cipher},keys);
  assert(proof.current&&row.__ctx_generation===keys.indexId&&FIELDS.every((f,i)=>(proof.value[f]===null)===presence[i]));
  assert(indexFor(proof.value,keys)===row.__ctx_index);
  return proof.value;
}
function hydrateDisplays(rows,expectedOwner){
  if(!activation.strictDisplay)return rows;
  assert(activation.dualWrite);
  const keys=prepareKeys();assert(typeof expectedOwner==='string');ownerId(expectedOwner.toLowerCase());
  return rows.map(row=>{
    const v=strictValue(row,keys,expectedOwner),out={...row,ip_address:v.ip_address,user_agent:v.user_agent??v.device_info};
    for(const key of ['__ctx_owner','__ctx_sidecar_id','__ctx_ip_null','__ctx_ua_null','__ctx_device_null','__ctx_cipher','__ctx_index','__ctx_generation'])delete out[key];
    return out;
  });
}
// Same scope, exact legacy digest and threshold as the SQL monitoring rule.
// HMAC is independently recomputed for proof; legacy MD5 is used transiently
// only to preserve historical AML grouping and existing evidence/dedupe keys.
// No partial group can reach the caller before the complete snapshot succeeds.
async function strictDeviceGroups(source,{batchSize=25,maxRows=500000,maxDurationMs=120000,minUsers=3}={}){
  let client,began=false;
  try{
    assert(activation.strictAml&&activation.dualWrite&&source&&typeof source.connect==='function'&&minUsers===3);
    const keys=prepareKeys();bounds(batchSize,25);bounds(maxRows,500000);bounds(maxDurationMs,120000);
    client=await source.connect();assert(client&&typeof client.query==='function'&&typeof client.release==='function');
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    const {rows:posture}=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('server_encoding') AS encoding");
    assert(posture.length===1&&posture[0].isolation==='repeatable read'&&posture[0].read_only==='on'&&posture[0].encoding==='UTF8');
    const deadline=performance.now()+maxDurationMs,byFingerprint=new Map();let after=null,checked=0;
    for(;;){
      assert(performance.now()<deadline);
      const take=Math.min(batchSize,maxRows-checked);
      const {rows}=await client.query(`WITH payers AS (
          SELECT DISTINCT user_id FROM credit_cashout_requests WHERE created_at >= NOW() - INTERVAL '30 days'
        )
        SELECT s.id,${strictProjection}
          FROM public.sessions s JOIN payers payer ON payer.user_id=s.user_id
          ${strictJoin}
         WHERE s.created_at >= NOW() - INTERVAL '30 days' AND s.ip_address IS NOT NULL
           AND ($1::integer IS NULL OR s.id>$1::integer)
         ORDER BY s.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        assert(performance.now()<deadline);
        const id=sessionId(row.id);assert(after===null||Number(id)>Number(after));
        const value=strictValue(row,keys);
        const bytes=equality(value);assert(bytes!==null);
        const fingerprint=crypto.createHash('md5').update(bytes).digest('hex');
        const group=byFingerprint.get(fingerprint)||new Set();group.add(ownerId(row.__ctx_owner));byFingerprint.set(fingerprint,group);
        checked++;after=id;
      }
      assert(performance.now()<deadline);
      if(rows.length<=take)break;
      assert(checked<maxRows);
    }
    const result=[...byFingerprint.entries()].filter(([,users])=>users.size>=minUsers)
      .map(([fingerprint,users])=>({fingerprint,users:[...users].sort()})).sort((a,b)=>a.fingerprint<b.fingerprint?-1:a.fingerprint>b.fingerprint?1:0);
    await client.query('COMMIT');began=false;return result;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  finally{if(client&&typeof client.release==='function')client.release();}
}
function sourceProjection(alias=''){
  const a=alias?alias+'.':'';
  const large=`COALESCE(${FIELDS.map(f=>`octet_length(${a+f})>${MAX_TEXT}`).join(' OR ')},false)`;
  return `${a}id::text AS id,${a}user_id::text AS user_id,${a}created_at::text AS created_at,${a}last_used_at::text AS last_used_at,
    ${FIELDS.map(f=>`CASE WHEN octet_length(${a+f})<=${MAX_TEXT} THEN ${a+f} END AS ${f}`).join(',')},
    ${large} AS "sourceOversized",
    CASE WHEN ${a}ip_address IS NOT NULL AND NOT ${large}
      THEN encode(convert_to(COALESCE(${a}ip_address,'') || '|' || COALESCE(${a}user_agent,${a}device_info,''),'UTF8'),'hex') END AS equality_hex`;
}
const SOURCE=`${sourceProjection('s')},p.session_id::text AS sidecar_id,
  CASE WHEN octet_length(p.context_encrypted)<=${MAX_CIPHER} THEN p.context_encrypted END AS context_encrypted,
  p.device_bidx,p.device_index_key_id,COALESCE(octet_length(p.context_encrypted)>${MAX_CIPHER},false) AS "cipherOversized"`;
const UPDATE=`UPDATE sessions
          SET last_used_at = NOW(),
              ip_address = COALESCE($2, ip_address),
              user_agent = COALESCE($3, user_agent)
        WHERE refresh_token = $1`;
async function writeContext(db,hashedRefresh,ip,userAgent){
  const params=[hashedRefresh,ip,userAgent];
  if(!activation.dualWrite)return db.query(UPDATE,params);
  const keys=prepareKeys();const client=await db.connect();let began=false;
  try{
    await client.query('BEGIN');began=true;
    const {rows}=await client.query(UPDATE+` RETURNING ${sourceProjection()}`,params);
    // Ambiguous historical hash matches and ownerless rows are not safe
    // to bind. Roll back metadata only; caller's established catch is nonfatal.
    assert(rows.length<=1);
    if(rows.length){
      const row=rows[0];ownerId(row.user_id);const id=sessionId(row.id),values=encode(row,keys);
      const saved=await client.query(`INSERT INTO public.session_device_context_private(session_id,context_encrypted,device_bidx,device_index_key_id)
        VALUES($1,$2,$3,$4) ON CONFLICT(session_id) DO UPDATE SET context_encrypted=EXCLUDED.context_encrypted,device_bidx=EXCLUDED.device_bidx,device_index_key_id=EXCLUDED.device_index_key_id
        RETURNING session_id::text AS sidecar_id,context_encrypted,device_bidx,device_index_key_id`,[id,values.context_encrypted,values.device_bidx,values.device_index_key_id]);
      assert(saved.rows.length===1&&inspect({...row,...saved.rows[0]},keys)==='authenticatedCurrent');
    }
    await client.query('COMMIT');began=false;return {rowCount:rows.length,rows:[]};
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  finally{client.release();}
}
async function schema(client){
  const pk=await client.query(`SELECT i.indrelid::regclass::text AS relation,a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indisprimary AND i.indrelid IN ('public.sessions'::regclass,'public.session_device_context_private'::regclass)`);
  assert(pk.rows.length===2&&pk.rows.every(r=>r.type==='integer')&&pk.rows.some(r=>r.name==='id')&&pk.rows.some(r=>r.name==='session_id'));
  const fk=await client.query(`SELECT count(*)::int AS n FROM pg_constraint c WHERE c.conrelid='public.session_device_context_private'::regclass
    AND c.confrelid='public.sessions'::regclass AND c.contype='f' AND c.convalidated AND c.confdeltype='c'
    AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='session_id')]::smallint[]
    AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]`);
  assert(fk.rows[0].n===1);
  const rel=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children FROM pg_class c
    WHERE c.oid IN ('public.sessions'::regclass,'public.session_device_context_private'::regclass)`);
  assert(rel.rows.length===2&&rel.rows.every(r=>r.relkind==='r'&&!r.children));
  const type=await client.query(`SELECT attname AS name,format_type(atttypid,atttypmod) AS type FROM pg_attribute
    WHERE attrelid='public.sessions'::regclass AND attname IN ('user_id','ip_address','user_agent','device_info') AND NOT attisdropped`);
  const types=Object.fromEntries(type.rows.map(r=>[r.name,r.type]));
  assert(type.rows.length===4&&types.user_id==='uuid'&&types.ip_address==='character varying(45)'&&types.user_agent==='text'&&types.device_info==='text');
  const trigger=await client.query(`SELECT count(*)::int AS n FROM pg_trigger t
    WHERE t.tgrelid='public.sessions'::regclass AND t.tgname='trg_session_device_context_private_invalidate'
      AND NOT t.tgisinternal AND t.tgenabled IN ('O','A') AND t.tgtype=17
      AND t.tgfoid='public.invalidate_session_device_context_private()'::regprocedure
      AND ARRAY(SELECT x FROM unnest(t.tgattr::smallint[]) x ORDER BY x)=
        ARRAY(SELECT attnum FROM pg_attribute WHERE attrelid=t.tgrelid AND attname IN ('user_id','ip_address','user_agent','device_info') ORDER BY attnum)`);
  assert(trigger.rows[0].n===1);
}
function bounds(n,max){assert(Number.isSafeInteger(n)&&n>=1&&n<=max);}
const counts=['missing','invalid','ownerless','oversized','mismatch','staleIndexGeneration','indexMismatch','authenticatedCurrent','authenticatedRetired'];
async function verify(client,{env=process.env,batchSize=10,maxRows=50000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);bounds(batchSize,25);bounds(maxRows,50000);bounds(maxDurationMs,120000);
  const report={evidenceMode:'session-device-context-sidecar-only',activeKeyId:keys.activeKeyId,indexKeyId:keys.indexId,checked:0,allNullSource:0,legacyAllNullAbsent:0,complete:false,ready:false,...Object.fromEntries(counts.map(k=>[k,0]))};
  const deadline=performance.now()+maxDurationMs;let after=null,began=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');
    const {rows:posture}=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    assert(posture.length===1&&posture[0].isolation==='repeatable read'&&posture[0].read_only==='on'&&posture[0].row_security==='off');await schema(client);
    while(performance.now()<deadline){
      const take=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(`SELECT ${SOURCE} FROM public.sessions s LEFT JOIN public.session_device_context_private p ON p.session_id=s.id
        WHERE ($1::integer IS NULL OR s.id>$1::integer) ORDER BY s.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const state=inspect(row,keys);report[state]++;report.checked++;
        if(!row.sourceOversized&&FIELDS.every(f=>row[f]===null)){
          report.allNullSource++;if(state==='missing')report.legacyAllNullAbsent++;
        }
        after=sessionId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query('SELECT count(*)::int AS n FROM public.session_device_context_private p LEFT JOIN public.sessions s ON s.id=p.session_id WHERE s.id IS NULL');report.orphan=orphan.rows[0].n;
    // Count only, never return token hashes. Existing writer matches every
    // status by refresh hash, so duplicate groups are a writer-readiness blocker.
    const duplicates=await client.query('SELECT count(*)::int AS n FROM (SELECT 1 FROM public.sessions GROUP BY refresh_token HAVING count(*)>1) d');
    report.ambiguousRefreshGroups=duplicates.rows[0].n;
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.ready=report.complete&&report.orphan===0&&report.ambiguousRefreshGroups===0&&report.checked===report.authenticatedCurrent;
  report.transitionalReady=report.complete&&report.orphan===0&&report.ambiguousRefreshGroups===0&&report.checked===report.authenticatedCurrent+report.legacyAllNullAbsent;
  return report;
}
async function repair(client,{env=process.env,mode='apply',limit=10}={}){
  const keys=prepareKeys(env);bounds(limit,25);assert(['apply','rotate'].includes(mode));
  const result={mode,activeKeyId:keys.activeKeyId,indexKeyId:keys.indexId,checked:0,changed:0,invalid:0,skipped:0};let began=false;
  try{
    await client.query('BEGIN');began=true;await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');await schema(client);
    const predicate=mode==='apply'?'p.session_id IS NULL':"p.session_id IS NOT NULL AND p.context_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const {rows:ids}=await client.query(`SELECT s.id::text AS id FROM public.sessions s LEFT JOIN public.session_device_context_private p ON p.session_id=s.id
      WHERE ${predicate} ORDER BY s.id LIMIT $1 FOR UPDATE OF s SKIP LOCKED`,mode==='apply'?[limit]:[limit,keys.activeKeyId]);
    for(const {id}of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${SOURCE} FROM public.sessions s LEFT JOIN public.session_device_context_private p ON p.session_id=s.id WHERE s.id=$1`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],state=inspect(row,keys);
      if(state!==(mode==='apply'?'missing':'authenticatedRetired')){if(state==='authenticatedCurrent')result.skipped++;else result.invalid++;continue;}
      const v=encode(row,keys);
      const params=[id,v.context_encrypted,v.device_bidx,v.device_index_key_id,row.user_id,row.ip_address,row.user_agent,row.device_info,row.created_at,row.last_used_at];
      const where=`s.id=$1::integer AND s.user_id IS NOT DISTINCT FROM $5::uuid AND convert_to(s.ip_address,'UTF8') IS NOT DISTINCT FROM convert_to($6::text,'UTF8')
        AND convert_to(s.user_agent,'UTF8') IS NOT DISTINCT FROM convert_to($7::text,'UTF8') AND convert_to(s.device_info,'UTF8') IS NOT DISTINCT FROM convert_to($8::text,'UTF8')
        AND s.created_at::text IS NOT DISTINCT FROM $9 AND s.last_used_at::text IS NOT DISTINCT FROM $10`;
      const changed=mode==='apply'?await client.query(`INSERT INTO public.session_device_context_private(session_id,context_encrypted,device_bidx,device_index_key_id)
        SELECT s.id,$2,$3,$4 FROM public.sessions s WHERE ${where} ON CONFLICT DO NOTHING
        RETURNING session_id::text AS sidecar_id,context_encrypted,device_bidx,device_index_key_id`,params):
        await client.query(`UPDATE public.session_device_context_private p SET context_encrypted=$2,device_bidx=$3,device_index_key_id=$4 FROM public.sessions s
          WHERE p.session_id=s.id AND ${where} AND convert_to(p.context_encrypted,'UTF8')=convert_to($11::text,'UTF8') AND convert_to(p.device_bidx,'UTF8') IS NOT DISTINCT FROM convert_to($12::text,'UTF8') AND convert_to(p.device_index_key_id,'UTF8')=convert_to($13::text,'UTF8')
          RETURNING p.session_id::text AS sidecar_id,p.context_encrypted,p.device_bidx,p.device_index_key_id`,[...params,row.context_encrypted,row.device_bidx,row.device_index_key_id]);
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
module.exports={writeContext,runOwnerMaintenance,strictProjection,strictJoin,hydrateDisplays,strictDeviceGroups,...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({prepareKeys,sourceValue,encode,authenticate,inspect,verify,repair,equality,strictValue})}:{})};

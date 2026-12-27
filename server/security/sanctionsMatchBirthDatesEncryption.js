'use strict';

const {performance}=require('node:perf_hooks');
const {types}=require('pg');
const activation=require('./sanctionsMatchBirthDatesActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const TABLE='public.credit_sanctions_screening_matches';
const SIDECAR='public.credit_sanctions_match_birth_dates_private';
const PREFIX='sanctions-match-birth-dates:pg-text-array:v1:';
const MAX_BYTES=1024*1024,MAX_CIPHER_BYTES=6*MAX_BYTES+4096;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const failure=()=>new Error('Sanctions match evidence encryption unavailable');
const assert=value=>{if(!value)throw failure();};
function canonical(s,length){
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;
  const b=Buffer.from(s,'base64url');
  return b.toString('base64url')===s&&(length===undefined||b.length===length);
}
function prepareKeys(env=process.env){
  try{
    const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
    const ring=loadKeyring(pinned),active=ring.activeByPurpose.get('identity');
    assert(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
    const kek=Buffer.from(pinned.OXSTEED_KEK.trim(),'hex');
    const legacy=pinned.ENCRYPTION_KEY?(/^[0-9a-f]{64}$/i.test(pinned.ENCRYPTION_KEY.trim())?Buffer.from(pinned.ENCRYPTION_KEY.trim(),'hex'):null):null;
    assert((!pinned.ENCRYPTION_KEY||legacy)&&(!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)
      &&!active.dek.equals(deriveBootstrapDek(kek,'identity'))&&(!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,'identity')))));
    const distinct=new Set();
    for(const key of ring.keys.values()){const hex=key.dek.toString('hex');assert(!distinct.has(hex));distinct.add(hex);}
    const raw=JSON.parse(pinned.OXSTEED_DEK_KEYRING);
    for(const record of Array.isArray(raw)?raw:raw.keys){
      const p=record.wrapped.split('.');assert(p.length===4&&p[0]==='w1'&&canonical(p[1],12)&&canonical(p[2],32)&&canonical(p[3],16));
    }
    return {ring,activeKeyId:active.keyId,env:pinned};
  }catch{throw failure();}
}
function matchId(value){
  if(typeof value==='number')assert(Number.isSafeInteger(value));
  const s=String(value);assert(/^(0|-?[1-9][0-9]{0,18})$/.test(s));
  const n=BigInt(s);assert(n>=-(1n<<63n)&&n<=(1n<<63n)-1n);return s;
}
function context(row){
  assert(row&&typeof row.screening_id==='string'&&UUID.test(row.screening_id));
  return {purpose:'identity',table:'credit_sanctions_match_birth_dates_private',column:'birth_dates_encrypted',rowId:JSON.stringify([matchId(row.id),row.screening_id.toLowerCase()])};
}
// PostgreSQL's canonical text representation preserves dimensions, lower
// bounds, quoted literal "NULL", null elements and nested empty strings. The
// application's DTO has always used pg's TEXT[] type parser (which returns
// arrays, not dimension metadata). Validate grammar before that same parser.
function parseArray(s){
  try{
    assert(typeof s==='string'&&!s.includes('\0')&&Buffer.byteLength(s,'utf8')<=MAX_BYTES&&Buffer.from(s,'utf8').toString('utf8')===s);
    let i=0;const dims=[];
    const dimension=/\[(-?\d+):(-?\d+)\]/y;
    while(s[i]==='['){
      dimension.lastIndex=i;const m=dimension.exec(s);assert(m&&dims.length<6);
      const lo=Number(m[1]),hi=Number(m[2]);assert(Number.isSafeInteger(lo)&&Number.isSafeInteger(hi)&&lo>=-2147483648&&hi<=2147483647&&hi>=lo);
      dims.push(hi-lo+1);i=dimension.lastIndex;
    }
    if(dims.length){assert(s[i]==='=');i++;}
    const atom=/"(?:[^"\\]|\\[\s\S])*"|[^\t\n\v\f\r {},"\\]+/y;
    function group(depth){
      assert(depth<=6&&s[i++]==='{');
      if(s[i]==='}'){i++;return [0];}
      let count=0,child=null,nested=s[i]==='{';
      for(;;){
        assert((s[i]==='{')===nested);
        if(nested){const shape=group(depth+1);assert(!child||JSON.stringify(child)===JSON.stringify(shape));child=shape;}
        else{atom.lastIndex=i;const m=atom.exec(s);assert(m);i=atom.lastIndex;}
        count++;if(s[i]==='}'){i++;break;}assert(s[i++]===',');
      }
      return [count,...(child||[])];
    }
    const shape=group(1);assert(i===s.length&&(!dims.length||JSON.stringify(dims)===JSON.stringify(shape)));
    const result=types.getTypeParser(1009)(s);assert(Array.isArray(result));return result;
  }catch{throw failure();}
}
function decode(row,envelope,keys){
  try{
    assert(typeof envelope==='string'&&Buffer.byteLength(envelope,'utf8')<=MAX_CIPHER_BYTES);
    const p=envelope.split('.');assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&canonical(p[2],12)&&canonical(p[3])&&canonical(p[4],16));
    assert(keys.ring.keys.get(p[1])?.purpose==='identity');
    const plain=_internals.decryptWithKeyring(keys.ring,envelope,context(row),keys.env);
    assert(plain.startsWith(PREFIX));const exact=JSON.parse(plain.slice(PREFIX.length));
    assert(PREFIX+JSON.stringify(exact)===plain);
    return {exact,value:parseArray(exact),current:p[1]===keys.activeKeyId};
  }catch{throw failure();}
}
function encode(row,exact,keys){
  parseArray(exact);const envelope=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(exact),context(row));
  assert(decode(row,envelope,keys).exact===exact);return envelope;
}
const COLUMNS='screening_id, source_id, version_id, entry_id, external_id, query_name, matched_name, score, entry_type, programs, countries, birth_dates';
const VALUES='$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12';
async function recordMatch(client,params){
  if(!activation.dualWrite){
    assert(!activation.strictRead);
    await client.query(`INSERT INTO credit_sanctions_screening_matches (${COLUMNS}) VALUES (${VALUES})`,params);return;
  }
  try {
  const keys=prepareKeys();
  // nextval is exact text, not a JS number. The SELECT consumes a sequence
  // value but commits no evidence. One following statement publishes both
  // source and authenticated shadow, even on the autocommit counterparty pool.
  const {rows}=await client.query(`SELECT nextval(pg_get_serial_sequence('${TABLE}','id'))::text AS id,
     CASE WHEN octet_length(($1::text[])::text)<=${MAX_BYTES} THEN ($1::text[])::text END AS exact`,[params[11]]);
  assert(rows.length===1);const row={id:rows[0].id,screening_id:params[0]},exact=rows[0].exact;
  const envelope=encode(row,exact,keys);
  // Use the actual canonical value in the INSERT, so the source and encrypted
  // value cannot drift due to a JS input mutation between async statements.
  const result=await client.query(`WITH inserted AS (
      INSERT INTO credit_sanctions_screening_matches (id, ${COLUMNS})
      VALUES ($13::bigint, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::text[])
      RETURNING id)
    INSERT INTO ${SIDECAR}(match_id,birth_dates_encrypted)
    SELECT id,$14 FROM inserted RETURNING match_id::text AS id`,[...params.slice(0,11),exact,matchId(row.id),envelope]);
  assert(result.rows.length===1&&result.rows[0].id===matchId(row.id));
  }catch{throw failure();}
}
const SHADOW=`CASE WHEN octet_length(p.birth_dates_encrypted)<=${MAX_CIPHER_BYTES} THEN p.birth_dates_encrypted END AS "__birth_dates_encrypted"`;
const JOIN=`LEFT JOIN ${SIDECAR} p ON p.match_id=m.id`;
const LIST_FIELDS='m.id,m.screening_id,m.source_id,m.version_id,m.entry_id,m.external_id,m.query_name,m.matched_name,m.score,m.entry_type,m.programs,m.countries,m.created_at';
function hydrate(rows,screeningId,{detail=false}={}){
  assert(activation.strictRead&&activation.dualWrite&&typeof screeningId==='string'&&UUID.test(screeningId));
  const keys=prepareKeys();
  return rows.map(row=>{
    const actual=detail?row.__screening_id:row.screening_id;
    assert(typeof actual==='string'&&actual.toLowerCase()===screeningId.toLowerCase());
    const {value}=decode({id:row.id,screening_id:actual},row.__birth_dates_encrypted,keys);
    const out={...row,birth_dates:value};delete out.__birth_dates_encrypted;delete out.__screening_id;return out;
  });
}
const SOURCE=`m.id::text AS id,m.screening_id::text AS screening_id,
  CASE WHEN octet_length(m.birth_dates::text)<=${MAX_BYTES} THEN m.birth_dates::text END AS exact,
  octet_length(m.birth_dates::text)>${MAX_BYTES} AS oversized,
  p.match_id::text AS shadow_id,
  CASE WHEN octet_length(p.birth_dates_encrypted)<=${MAX_CIPHER_BYTES} THEN p.birth_dates_encrypted END AS envelope,
  COALESCE(octet_length(p.birth_dates_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS cipher_oversized`;
const COUNTS=['missing','invalid','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function classify(row,keys){
  try{
    context(row);
    if(row.oversized||row.cipher_oversized)return 'oversized';
    parseArray(row.exact);
    if(row.shadow_id===null){assert(row.envelope===null);return 'missing';}
    assert(matchId(row.shadow_id)===matchId(row.id));
    const decoded=decode(row,row.envelope,keys);
    if(decoded.exact!==row.exact)return 'mismatch';
    return decoded.current?'authenticatedCurrent':'authenticatedRetired';
  }catch{return 'invalid';}
}
async function validateSchema(client){
  const {rows}=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='${TABLE}'::regclass AND i.indisprimary`);
  assert(rows.length===1&&rows[0].name==='id'&&rows[0].type==='bigint');
  const source=await client.query(`SELECT attname,format_type(atttypid,atttypmod) AS type,attnotnull AS required
    FROM pg_attribute WHERE attrelid='${TABLE}'::regclass AND attname IN ('birth_dates','screening_id') AND NOT attisdropped`);
  assert(source.rows.length===2&&source.rows.some(r=>r.attname==='birth_dates'&&r.type==='text[]'&&r.required===true)
    &&source.rows.some(r=>r.attname==='screening_id'&&r.type==='uuid'&&r.required===true));
  const sidecar=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
    EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
      AND c.confrelid='${TABLE}'::regclass AND c.convalidated AND c.confdeltype='c'
      AND c.conkey=ARRAY[a.attnum]::smallint[]
      AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='${SIDECAR}'::regclass AND i.indisprimary`);
  assert(sidecar.rows.length===1&&sidecar.rows[0].name==='match_id'&&sidecar.rows[0].type==='bigint'&&sidecar.rows[0].fk===true);
  const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children FROM pg_class c
    WHERE c.oid IN ('${TABLE}'::regclass,'${SIDECAR}'::regclass)`);
  assert(relation.rows.length===2&&relation.rows.every(row=>row.relkind==='r'&&row.children===false));
}
function bound(value,cap){assert(Number.isSafeInteger(value)&&value>=1&&value<=cap);}
async function verify(client,{env=process.env,batchSize=10,maxRows=50000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);bound(batchSize,25);bound(maxRows,50000);bound(maxDurationMs,120000);
  const report={evidenceMode:'sanctions-match-birth-dates-sidecar-only',keyMode:keys.ring.mode,activeKeyId:keys.activeKeyId,checked:0,complete:false,ready:false,...counters()};
  const deadline=performance.now()+maxDurationMs;let began=false,after=null;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    const {rows:posture}=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    assert(posture.length===1&&posture[0].isolation==='repeatable read'&&posture[0].read_only==='on'&&posture[0].row_security==='off');
    await validateSchema(client);
    while(performance.now()<deadline){
      const take=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(`SELECT ${SOURCE} FROM ${TABLE} m LEFT JOIN ${SIDECAR} p ON p.match_id=m.id
        WHERE ($1::bigint IS NULL OR m.id>$1::bigint) ORDER BY m.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        report[classify(row,keys)]++;report.checked++;after=matchId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query(`SELECT COUNT(*)::text AS n FROM ${SIDECAR} p LEFT JOIN ${TABLE} m ON m.id=p.match_id WHERE m.id IS NULL`);
    report.orphan=orphan.rows[0].n;
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.ready=report.complete&&report.orphan==='0'&&report.authenticatedCurrent===report.checked;
  return report;
}
async function repairBatch(client,{env=process.env,mode='apply',limit=10}={}){
  assert(['apply','rotate'].includes(mode));bound(limit,25);
  const keys=prepareKeys(env),result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,skipped:0,invalid:0};
  let began=false;
  try{
    await client.query('BEGIN');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    await validateSchema(client);
    const predicate=mode==='apply'?'p.match_id IS NULL':"p.match_id IS NOT NULL AND p.birth_dates_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const {rows:ids}=await client.query(`SELECT m.id::text AS id FROM ${TABLE} m LEFT JOIN ${SIDECAR} p ON p.match_id=m.id
       WHERE ${predicate} ORDER BY m.id LIMIT $1 FOR UPDATE OF m SKIP LOCKED`,mode==='apply'?[limit]:[limit,keys.activeKeyId]);
    for(const {id} of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${SOURCE} FROM ${TABLE} m LEFT JOIN ${SIDECAR} p ON p.match_id=m.id WHERE m.id=$1::bigint`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],state=classify(row,keys);
      if((mode==='apply'&&state!=='missing')||(mode==='rotate'&&state!=='authenticatedRetired')){
        if(state==='authenticatedCurrent')result.skipped++;else result.invalid++;continue;
      }
      const envelope=encode(row,row.exact,keys),params=[matchId(row.id),envelope,row.screening_id,row.exact];
      const where='m.id=$1::bigint AND m.screening_id=$3::uuid AND m.birth_dates IS NOT DISTINCT FROM $4::text[]';
      const changed=mode==='apply'
        ?await client.query(`INSERT INTO ${SIDECAR}(match_id,birth_dates_encrypted) SELECT m.id,$2 FROM ${TABLE} m WHERE ${where}
          ON CONFLICT DO NOTHING RETURNING match_id::text AS id,birth_dates_encrypted`,params)
        :await client.query(`UPDATE ${SIDECAR} p SET birth_dates_encrypted=$2 FROM ${TABLE} m
          WHERE p.match_id=m.id AND ${where} AND p.birth_dates_encrypted=$5 RETURNING p.match_id::text AS id,p.birth_dates_encrypted`,[...params,row.envelope]);
      if(changed.rows.length!==1){result.skipped++;continue;}
      assert(changed.rows[0].id===matchId(row.id));
      const checked=decode(row,changed.rows[0].birth_dates_encrypted,keys);assert(checked.current&&checked.exact===row.exact);
      result.changed++;
    }
    await client.query('COMMIT');began=false;return result;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
}
async function runOwnerMaintenance({pool,mode='verify',options}={}){
  assert(activation.ownerMaintenance&&['verify','apply','rotate'].includes(mode));
  if(mode!=='verify')assert(activation.dualWrite);
  prepareKeys();
  const db=pool||require('../db'),client=await db.connect();
  try{return mode==='verify'?await verify(client,options):await repairBatch(client,{...options,mode});}
  finally{client.release();}
}
module.exports={recordMatch,hydrate,prepareKeys,parseArray,encode,decode,SHADOW,JOIN,LIST_FIELDS,MAX_BYTES,MAX_CIPHER_BYTES,verify,repairBatch,runOwnerMaintenance};

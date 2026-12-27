'use strict';
const {performance}=require('node:perf_hooks');
const activation=require('./tradesDiagnosticAddressActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const {AppError}=require('../middleware/errorHandler');
const PREFIX='trades-diagnostic-service-address:v1:';
const TABLE='public.trades_diagnostic_requests',SHADOW_TABLE='public.trades_diagnostic_address_private';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MAX_BYTES=65536,MAX_CIPHER_BYTES=8*MAX_BYTES+4096;
function failure(){return new AppError('Diagnostic request address unavailable',503,'trades_diagnostic_address_unavailable');}
function assert(value){if(!value)throw failure();}
function canonical(s,length){
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;
  const b=Buffer.from(s,'base64url');return b.toString('base64url')===s&&(length===undefined||b.length===length);
}
function prepareKeys(env=process.env){
  try{
    const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
    const ring=loadKeyring(pinned),active=ring.activeByPurpose.get('address');
    assert(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
    const kek=Buffer.from(pinned.OXSTEED_KEK.trim(),'hex'),legacy=pinned.ENCRYPTION_KEY?(/^[0-9a-f]{64}$/i.test(pinned.ENCRYPTION_KEY.trim())?Buffer.from(pinned.ENCRYPTION_KEY.trim(),'hex'):null):null;
    assert((!pinned.ENCRYPTION_KEY||legacy)&&(!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)&&
      !active.dek.equals(deriveBootstrapDek(kek,'address'))&&(!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,'address')))));
    const distinct=new Set();
    for(const key of ring.keys.values()){const hex=key.dek.toString('hex');assert(!distinct.has(hex));distinct.add(hex);}
    const raw=JSON.parse(pinned.OXSTEED_DEK_KEYRING);
    for(const record of Array.isArray(raw)?raw:raw.keys){const p=record.wrapped.split('.');assert(p.length===4&&p[0]==='w1'&&canonical(p[1],12)&&canonical(p[2],32)&&canonical(p[3],16));}
    return {ring,activeKeyId:active.keyId,env:pinned};
  }catch{throw failure();}
}
function uuid(value){assert(typeof value==='string'&&UUID.test(value));return value.toLowerCase();}
function business(value){
  if(typeof value==='number')assert(Number.isSafeInteger(value));
  const s=String(value);assert(/^(0|-?[1-9][0-9]{0,9})$/.test(s));const n=BigInt(s);
  assert(n>=-2147483648n&&n<=2147483647n);return s;
}
function context(row){return {purpose:'address',table:'trades_diagnostic_address_private',column:'service_address_encrypted',rowId:JSON.stringify([uuid(row.id),business(row.business_id)])};}
function validateValue(value){assert(value===null||(typeof value==='string'&&!value.includes('\0')&&Buffer.byteLength(value,'utf8')<=MAX_BYTES&&Buffer.from(value,'utf8').toString('utf8')===value));}
function decode(row,envelope,keys){
  try{
    assert(typeof envelope==='string'&&Buffer.byteLength(envelope,'utf8')<=MAX_CIPHER_BYTES);
    const p=envelope.split('.');assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&canonical(p[2],12)&&canonical(p[3])&&canonical(p[4],16)&&keys.ring.keys.get(p[1])?.purpose==='address');
    const plain=_internals.decryptWithKeyring(keys.ring,envelope,context(row),keys.env);
    assert(plain.startsWith(PREFIX));const value=JSON.parse(plain.slice(PREFIX.length));
    validateValue(value);assert(PREFIX+JSON.stringify(value)===plain);
    return {value,current:keys.activeKeyId===p[1]};
  }catch{throw failure();}
}
function encode(row,value,keys){
  validateValue(value);const envelope=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(value),context(row));
  assert(decode(row,envelope,keys).value===value);return envelope;
}
function stageKeys(){assert(!activation.strictRead||activation.dualWrite);return activation.dualWrite?prepareKeys():null;}
function strictKeys(){assert(activation.dualWrite&&activation.strictRead);return prepareKeys();}
// Exact original migration projection excluding only the staged field; no
// other table or request/owner identifiers are removed from the existing DTO.
const FIELDS='id,business_id,requester_id,assigned_helper_id,linked_quote_id,status,workflow_stage,request_channel,template_slug,urgency,issue_type,title,description,contact_name,contact_email,contact_phone,preferred_times,asset_label,asset_year,vin,mileage,safety_sensitive,symptoms_started_at,current_status_note,internal_notes,photo_urls,template_intake,diagnostic_fee_cents,estimated_repair_cents,sla_target_at,follow_up_due_at,scheduled_start_at,scheduled_end_at,created_at,updated_at';
const PROJECTION=FIELDS.split(',').map(f=>'d.'+f).join(',');
const JOIN=`LEFT JOIN ${SHADOW_TABLE} p ON p.diagnostic_request_id=d.id`;
const SHADOW=`CASE WHEN octet_length(p.service_address_encrypted)<=${MAX_CIPHER_BYTES} THEN p.service_address_encrypted END AS "__service_address_encrypted"`;
const ORDER=`ORDER BY CASE status WHEN 'new' THEN 1 WHEN 'triaged' THEN 2 WHEN 'scheduled' THEN 3 WHEN 'diagnosing' THEN 4 WHEN 'quoted' THEN 5 ELSE 6 END,created_at DESC LIMIT 100`;
function hydrate(row,businessId,keys,requestId){
  assert(row&&business(row.business_id)===business(businessId)&&(!requestId||uuid(row.id)===uuid(requestId)));
  const proof=decode(row,row.__service_address_encrypted,keys);
  const out={...row,service_address:proof.value};delete out.__service_address_encrypted;delete out.__legacy_address;return out;
}
async function persistCreated(client,row,businessId,keys){
  try{
    assert(activation.dualWrite&&row&&business(row.business_id)===business(businessId)&&Object.hasOwn(row,'__legacy_address'));
    // Writer-only source RETURNING captures exact stored PostgreSQL TEXT
    // (including UTF-8 canonicalization), before COMMIT or notification.
    const envelope=encode(row,row.__legacy_address,keys);
    const {rows}=await client.query(`INSERT INTO ${SHADOW_TABLE}(diagnostic_request_id,service_address_encrypted)
      VALUES($1,$2) RETURNING diagnostic_request_id AS id,service_address_encrypted AS "__service_address_encrypted"`,[uuid(row.id),envelope]);
    assert(rows.length===1&&uuid(rows[0].id)===uuid(row.id));
    const out=hydrate({...row,__service_address_encrypted:rows[0].__service_address_encrypted},businessId,keys,row.id);
    assert(out.service_address===row.__legacy_address);return out;
  }catch{throw failure();}
}
async function listStrict(client,businessId){
  const keys=strictKeys();
  const {rows}=await client.query(`SELECT ${PROJECTION},${SHADOW} FROM ${TABLE} d ${JOIN}
    WHERE d.business_id=$1 ${ORDER}`,[businessId]);
  return {rows:rows.map(row=>hydrate(row,businessId,keys))};
}
async function getStrict(client,businessId,requestId,{lock=false}={}){
  const keys=strictKeys();
  const {rows}=await client.query(`SELECT ${PROJECTION},${SHADOW} FROM ${TABLE} d ${JOIN}
    WHERE d.id=$1 AND d.business_id=$2${lock?' FOR UPDATE OF d':''}`,[requestId,businessId]);
  if(!rows.length)return null;
  assert(rows.length===1);return hydrate(rows[0],businessId,keys,requestId);
}
const SOURCE=`d.id,d.business_id,CASE WHEN octet_length(d.service_address)<=${MAX_BYTES} THEN d.service_address END AS value,
  COALESCE(octet_length(d.service_address)>${MAX_BYTES},FALSE) AS oversized,p.diagnostic_request_id AS shadow_id,
  CASE WHEN octet_length(p.service_address_encrypted)<=${MAX_CIPHER_BYTES} THEN p.service_address_encrypted END AS envelope,
  COALESCE(octet_length(p.service_address_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS cipher_oversized`;
const COUNTS=['missing','invalid','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function classify(row,keys){
  try{
    context(row);
    if(row.oversized||row.cipher_oversized)return 'oversized';
    validateValue(row.value);
    if(row.shadow_id===null){assert(row.envelope===null);return 'missing';}
    assert(uuid(row.shadow_id)===uuid(row.id));
    const proof=decode(row,row.envelope,keys);
    if(proof.value!==row.value)return 'mismatch';return proof.current?'authenticatedCurrent':'authenticatedRetired';
  }catch{return 'invalid';}
}
async function validateSchema(client){
  const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='${TABLE}'::regclass AND i.indisprimary`);
  assert(pk.rows.length===1&&pk.rows[0].name==='id'&&pk.rows[0].type==='uuid');
  const source=await client.query(`SELECT attname,format_type(atttypid,atttypmod) AS type,attnotnull AS required
    FROM pg_attribute WHERE attrelid='${TABLE}'::regclass AND attname IN ('service_address','business_id','requester_id') AND NOT attisdropped`);
  assert(source.rows.length===3&&source.rows.some(r=>r.attname==='service_address'&&r.type==='text'&&r.required===false)&&source.rows.some(r=>r.attname==='business_id'&&r.type==='integer'&&r.required===true)&&source.rows.some(r=>r.attname==='requester_id'&&r.type==='uuid'&&r.required===false));
  const sidecar=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
    EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
      AND c.confrelid='${TABLE}'::regclass AND c.convalidated AND c.confdeltype='c'
      AND c.conkey=ARRAY[a.attnum]::smallint[]
      AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='${SHADOW_TABLE}'::regclass AND i.indisprimary`);
  assert(sidecar.rows.length===1&&sidecar.rows[0].name==='diagnostic_request_id'&&sidecar.rows[0].type==='uuid'&&sidecar.rows[0].fk===true);
  const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children FROM pg_class c
    WHERE c.oid IN ('${TABLE}'::regclass,'${SHADOW_TABLE}'::regclass)`);
  assert(relation.rows.length===2&&relation.rows.every(r=>r.relkind==='r'&&r.children===false));
}
function bound(value,cap){assert(Number.isSafeInteger(value)&&value>=1&&value<=cap);}
async function verify(client,{env=process.env,batchSize=10,maxRows=50000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);bound(batchSize,25);bound(maxRows,50000);bound(maxDurationMs,120000);
  const report={evidenceMode:'trades-diagnostic-address-sidecar-only',keyMode:keys.ring.mode,activeKeyId:keys.activeKeyId,checked:0,complete:false,ready:false,...counters()};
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
      const {rows}=await client.query(`SELECT ${SOURCE} FROM ${TABLE} d ${JOIN}
         WHERE ($1::uuid IS NULL OR d.id>$1::uuid) ORDER BY d.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        report[classify(row,keys)]++;report.checked++;after=uuid(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query(`SELECT COUNT(*)::text AS n FROM ${SHADOW_TABLE} p LEFT JOIN ${TABLE} d ON d.id=p.diagnostic_request_id WHERE d.id IS NULL`);
    report.orphan=orphan.rows[0].n;await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.ready=report.complete&&report.orphan==='0'&&report.authenticatedCurrent===report.checked;return report;
}
async function repairBatch(client,{env=process.env,mode='apply',limit=10}={}){
  assert(['apply','rotate'].includes(mode));bound(limit,25);
  const keys=prepareKeys(env),result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,skipped:0,invalid:0};
  let began=false;
  try{
    await client.query('BEGIN');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');
    await validateSchema(client);
    const predicate=mode==='apply'?'p.diagnostic_request_id IS NULL':"p.diagnostic_request_id IS NOT NULL AND p.service_address_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const {rows:ids}=await client.query(`SELECT d.id FROM ${TABLE} d ${JOIN}
      WHERE ${predicate} ORDER BY d.id LIMIT $1 FOR UPDATE OF d SKIP LOCKED`,mode==='apply'?[limit]:[limit,keys.activeKeyId]);
    for(const {id} of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${SOURCE} FROM ${TABLE} d ${JOIN} WHERE d.id=$1::uuid`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],state=classify(row,keys);
      if((mode==='apply'&&state!=='missing')||(mode==='rotate'&&state!=='authenticatedRetired')){
        if(state==='authenticatedCurrent')result.skipped++;else result.invalid++;continue;
      }
      const envelope=encode(row,row.value,keys),params=[uuid(row.id),envelope,business(row.business_id),row.value];
      const where='d.id=$1::uuid AND d.business_id=$3::integer AND d.service_address IS NOT DISTINCT FROM $4::text';
      const changed=mode==='apply'
        ?await client.query(`INSERT INTO ${SHADOW_TABLE}(diagnostic_request_id,service_address_encrypted)
          SELECT d.id,$2 FROM ${TABLE} d WHERE ${where} ON CONFLICT DO NOTHING RETURNING diagnostic_request_id AS id,service_address_encrypted`,params)
        :await client.query(`UPDATE ${SHADOW_TABLE} p SET service_address_encrypted=$2 FROM ${TABLE} d
          WHERE p.diagnostic_request_id=d.id AND ${where} AND p.service_address_encrypted=$5 RETURNING p.diagnostic_request_id AS id,p.service_address_encrypted`,[...params,row.envelope]);
      if(changed.rows.length!==1){result.skipped++;continue;}
      assert(uuid(changed.rows[0].id)===uuid(row.id));
      const checked=decode(row,changed.rows[0].service_address_encrypted,keys);assert(checked.current&&checked.value===row.value);
      result.changed++;
    }
    await client.query('COMMIT');began=false;return result;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
}
async function runOwnerMaintenance({pool,mode='verify',options}={}){
  assert(activation.ownerMaintenance&&['verify','apply','rotate'].includes(mode));
  if(mode!=='verify')assert(activation.dualWrite);
  prepareKeys();const db=pool||require('../db'),client=await db.connect();
  try{return mode==='verify'?await verify(client,options):await repairBatch(client,{...options,mode});}
  finally{client.release();}
}
module.exports={stageKeys,persistCreated,listStrict,getStrict,FIELDS,prepareKeys,encode,decode,verify,repairBatch,runOwnerMaintenance};

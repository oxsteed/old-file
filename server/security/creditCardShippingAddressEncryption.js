'use strict';
const {performance}=require('node:perf_hooks');
const activation=require('./creditCardShippingAddressActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX='credit-card-shipping-jsonb:v1:';
const TABLE='credit_card_shipping_address_private';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=8*MAX_BYTES+4096;
const failure=()=>new Error('Credit card shipping address shadow unavailable');
function assert(value){if(!value)throw failure();}
function canonicalSegment(s,length){
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;
  const b=Buffer.from(s,'base64url');
  return b.toString('base64url')===s&&(length===undefined||b.length===length);
}
function prepareKeys(env=process.env){
  try{
    const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
    const ring=loadKeyring(pinned),active=ring.activeByPurpose.get('address');
    assert(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
    const kek=Buffer.from(pinned.OXSTEED_KEK.trim(),'hex');
    const legacy=pinned.ENCRYPTION_KEY?(/^[0-9a-f]{64}$/i.test(pinned.ENCRYPTION_KEY.trim())?Buffer.from(pinned.ENCRYPTION_KEY.trim(),'hex'):null):null;
    assert((!pinned.ENCRYPTION_KEY||legacy)&&(!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)&&
      !active.dek.equals(deriveBootstrapDek(kek,'address'))&&(!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,'address')))));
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
function id(value){assert(typeof value==='string'&&UUID.test(value));return value;}
function ctx(row){
  return {purpose:'address',table:TABLE,column:'shipping_address_encrypted',
    rowId:JSON.stringify(['credit-card-shipping-jsonb-v1',id(row.id),id(row.customer_id)])};
}
// The canonical PostgreSQL JSONB text is opaque, never round-tripped through
// JS JSON parse/stringify (which would lose large numeric precision). The
// envelope's JSON string escapes only the original exact text. SQL NULL is
// represented by absence of a shadow; JSON null has text "null" and a shadow.
function valid(raw){return typeof raw==='string'&&!raw.includes('\0')&&Buffer.byteLength(raw,'utf8')<=MAX_BYTES&&Buffer.from(raw,'utf8').toString('utf8')===raw;}
function read(row,cipher,keys){
  assert(typeof cipher==='string'&&Buffer.byteLength(cipher,'utf8')<=MAX_CIPHER_BYTES);
  const p=cipher.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&canonicalSegment(p[2],12)&&canonicalSegment(p[3])&&canonicalSegment(p[4],16));
  assert(keys.ring.keys.get(p[1])?.purpose==='address');
  const plain=_internals.decryptWithKeyring(keys.ring,cipher,ctx(row),keys.env);
  assert(plain.startsWith(PREFIX));
  const payload=JSON.parse(plain.slice(PREFIX.length));
  assert(Array.isArray(payload)&&payload.length===2&&payload[0]==='jsonb-text'&&valid(payload[1])&&PREFIX+JSON.stringify(payload)===plain);
  return {raw:payload[1],current:p[1]===keys.activeKeyId};
}
function encode(row,keys){
  assert(!row.oversized&&valid(row.raw));
  const cipher=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(['jsonb-text',row.raw]),ctx(row));
  assert(read(row,cipher,keys).raw===row.raw);
  return cipher;
}
const SOURCE=`c.id::text AS id,c.customer_id::text AS customer_id,
  c.shipping_address IS NULL AS "sqlNull",
  CASE WHEN octet_length(c.shipping_address::text)<=${MAX_BYTES} THEN c.shipping_address::text END AS raw,
  COALESCE(octet_length(c.shipping_address::text)>${MAX_BYTES},false) AS oversized,
  p.card_id::text AS shadow_id,
  CASE WHEN octet_length(p.shipping_address_encrypted)<=${MAX_CIPHER_BYTES} THEN p.shipping_address_encrypted END AS shipping_address_encrypted,
  COALESCE(octet_length(p.shipping_address_encrypted)>${MAX_CIPHER_BYTES},false) AS "cipherOversized"`;
const FROM='FROM public.oxsteed_credit_cards c LEFT JOIN public.credit_card_shipping_address_private p ON p.card_id=c.id';
function inspect(row,keys){
  if(row.oversized||row.cipherOversized)return 'oversized';
  try{
    ctx(row);
    if(row.sqlNull)return row.raw===null&&row.shadow_id===null?'sqlNullWithoutShadow':'invalid';
    assert(row.sqlNull===false&&valid(row.raw));
    if(row.shadow_id===null)return 'missing';
    assert(row.shadow_id===row.id);
    const proof=read(row,row.shipping_address_encrypted,keys);
    return proof.raw!==row.raw?'mismatch':proof.current?'authenticatedCurrent':'authenticatedRetired';
  }catch{return 'invalid';}
}
function prepareWriter(){return activation.dualWrite?prepareKeys():null;}
async function persistAfterInsert(client,cardId,customerId,keys){
  if(!keys)return;
  try{
    assert(activation.dualWrite);
    const {rows}=await client.query(`SELECT ${SOURCE} ${FROM} WHERE c.id=$1::uuid AND c.customer_id=$2::uuid`,[id(cardId),id(String(customerId).toLowerCase())]);
    assert(rows.length===1&&inspect(rows[0],keys)==='missing');
    const row=rows[0],cipher=encode(row,keys);
    const saved=await client.query(`INSERT INTO public.${TABLE}(card_id,shipping_address_encrypted)
      VALUES($1,$2) RETURNING card_id::text AS shadow_id,shipping_address_encrypted`,[row.id,cipher]);
    assert(saved.rows.length===1&&inspect({...row,...saved.rows[0]},keys)==='authenticatedCurrent');
  }catch{throw failure();}
}
const counters=()=>({missing:0,invalid:0,oversized:0,mismatch:0,authenticatedCurrent:0,authenticatedRetired:0,sqlNullWithoutShadow:0});
function bound(n,cap){assert(Number.isSafeInteger(n)&&n>=1&&n<=cap);}
async function validateSchema(client){
  const mode=await client.query("SELECT current_setting('session_replication_role')='origin' AS origin, current_setting('row_security')='off' AS rls_off");
  assert(mode.rows.length===1&&mode.rows[0].origin===true&&mode.rows[0].rls_off===true);
  const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.oxsteed_credit_cards'::regclass AND i.indisprimary`);
  assert(pk.rows.length===1&&pk.rows[0].name==='id'&&pk.rows[0].type==='uuid');
  const side=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
    EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
      AND c.confrelid='public.oxsteed_credit_cards'::regclass AND c.convalidated AND c.confdeltype='c'
      AND c.conkey=ARRAY[a.attnum]::smallint[]
      AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.credit_card_shipping_address_private'::regclass AND i.indisprimary`);
  assert(side.rows.length===1&&side.rows[0].name==='card_id'&&side.rows[0].type==='uuid'&&side.rows[0].fk===true);
  const cols=await client.query(`SELECT attname AS name,format_type(atttypid,atttypmod) AS type,attnotnull AS required
    FROM pg_attribute WHERE NOT attisdropped AND ((attrelid='public.oxsteed_credit_cards'::regclass AND attname IN ('customer_id','shipping_address'))
      OR (attrelid='public.credit_card_shipping_address_private'::regclass AND attname='shipping_address_encrypted'))`);
  const c=Object.fromEntries(cols.rows.map(r=>[r.name,r]));
  assert(cols.rows.length===3&&c.customer_id.type==='uuid'&&c.customer_id.required&&c.shipping_address.type==='jsonb'&&
    c.shipping_address_encrypted.type==='text'&&c.shipping_address_encrypted.required);
  const rel=await client.query(`SELECT relkind,relpersistence,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid OR inhrelid=c.oid) AS inheritance
    FROM pg_class c WHERE c.oid IN ('public.oxsteed_credit_cards'::regclass,'public.credit_card_shipping_address_private'::regclass)`);
  assert(rel.rows.length===2&&rel.rows.every(r=>r.relkind==='r'&&r.relpersistence==='p'&&r.inheritance===false));
  const tr=await client.query(`SELECT t.tgenabled,t.tgtype::int AS type,p.proname,p.prosecdef,p.proconfig,p.prosrc,
    p.pronamespace::regnamespace::text AS namespace,t.tgattr::text AS columns
    FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE t.tgrelid='public.oxsteed_credit_cards'::regclass
      AND t.tgname='trg_credit_card_shipping_address_private_invalidate'`);
  const body=`BEGIN IF TG_RELID <> 'public.oxsteed_credit_cards'::regclass OR TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'invalid card address shadow trigger context'; END IF; IF NEW.shipping_address::text COLLATE "C" IS DISTINCT FROM OLD.shipping_address::text COLLATE "C" OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.id IS DISTINCT FROM OLD.id THEN DELETE FROM public.credit_card_shipping_address_private WHERE card_id=OLD.id; END IF; RETURN NEW; END`;
  assert(tr.rows.length===1&&['O','A'].includes(tr.rows[0].tgenabled)&&tr.rows[0].type===17&&tr.rows[0].prosecdef&&
    tr.rows[0].namespace==='public'&&tr.rows[0].columns===''&&tr.rows[0].proname==='invalidate_credit_card_shipping_address_private'&&
    tr.rows[0].proconfig?.includes('search_path=pg_catalog')&&tr.rows[0].prosrc.trim().replace(/\s+/g,' ')===body);
}
async function verify(client,{env=process.env,batchSize=20,maxRows=20000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);bound(batchSize,50);bound(maxRows,20000);bound(maxDurationMs,120000);
  const report={mode:'credit-card-jsonb-shadow-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,shadowProofReady:false,activationReady:false,...counters()};
  let began=false,after=null;const deadline=performance.now()+maxDurationMs;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');
    const posture=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    assert(posture.rows.length===1&&posture.rows[0].isolation==='repeatable read'&&posture.rows[0].read_only==='on'&&posture.rows[0].row_security==='off');
    await validateSchema(client);
    const totals=await client.query(`SELECT (SELECT count(*) FROM public.oxsteed_credit_cards)::text AS source,
      (SELECT count(*) FROM public.${TABLE})::text AS shadow`);
    assert(totals.rows.length===1&&/^\d+$/.test(totals.rows[0].source)&&/^\d+$/.test(totals.rows[0].shadow));
    const sourceTotal=BigInt(totals.rows[0].source),shadowTotal=BigInt(totals.rows[0].shadow);
    let sideSeen=0n;
    while(performance.now()<deadline){
      const take=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(`SELECT ${SOURCE} ${FROM} WHERE ($1::uuid IS NULL OR c.id>$1::uuid) ORDER BY c.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const next=id(row.id);assert(after===null||next>after);
        if(row.shadow_id!==null)sideSeen++;
        report[inspect(row,keys)]++;report.checked++;after=next;
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query(`SELECT COUNT(*)::int AS n FROM public.${TABLE} p LEFT JOIN public.oxsteed_credit_cards c ON p.card_id=c.id WHERE c.id IS NULL`);
    report.orphan=orphan.rows[0].n;
    assert(BigInt(report.checked)<=sourceTotal&&sideSeen<=shadowTotal&&Number.isSafeInteger(report.orphan)&&report.orphan>=0);
    // Exact unfiltered snapshot, not a successful subset or vacuous prefix.
    report.complete=report.complete&&BigInt(report.checked)===sourceTotal&&sideSeen+BigInt(report.orphan)===shadowTotal;

    await client.query('COMMIT');began=false;
  }catch{if(began)try{await client.query('ROLLBACK');}catch{}throw failure();}
  report.shadowProofReady=report.complete&&report.orphan===0&&report.authenticatedCurrent+report.sqlNullWithoutShadow===report.checked;
  return report;
}
async function repairBatch(client,{env=process.env,mode='apply',limit=20}={}){
  assert(['apply','rotate'].includes(mode));bound(limit,25);
  const keys=prepareKeys(env),result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,skipped:0,invalid:0};
  let began=false;
  try{
    await client.query('BEGIN');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');
    await validateSchema(client);
    const predicate=mode==='apply'?'p.card_id IS NULL AND c.shipping_address IS NOT NULL':"p.card_id IS NOT NULL AND p.shipping_address_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const {rows:ids}=await client.query(`SELECT c.id::text AS id ${FROM} WHERE ${predicate} ORDER BY c.id LIMIT $1 FOR UPDATE OF c SKIP LOCKED`,mode==='apply'?[limit]:[limit,keys.activeKeyId]);
    for(const {id:cardId} of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${SOURCE} ${FROM} WHERE c.id=$1::uuid`,[id(cardId)]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],state=inspect(row,keys);
      if(mode==='apply'?state!=='missing':state!=='authenticatedRetired'){result.invalid++;continue;}
      const cipher=encode(row,keys);
      const params=[row.id,cipher,row.customer_id,row.raw];
      const where='c.id=$1::uuid AND c.customer_id=$3::uuid AND c.shipping_address::text COLLATE "C" = $4::text COLLATE "C"';
      const change=mode==='apply'
        ?await client.query(`INSERT INTO public.${TABLE}(card_id,shipping_address_encrypted) SELECT c.id,$2 FROM public.oxsteed_credit_cards c WHERE ${where} ON CONFLICT DO NOTHING RETURNING card_id::text AS shadow_id,shipping_address_encrypted`,params)
        :await client.query(`UPDATE public.${TABLE} p SET shipping_address_encrypted=$2 FROM public.oxsteed_credit_cards c WHERE p.card_id=c.id AND ${where} AND p.shipping_address_encrypted=$5 RETURNING p.card_id::text AS shadow_id,p.shipping_address_encrypted`,[...params,row.shipping_address_encrypted]);
      if(change.rows.length!==1){result.skipped++;continue;}
      assert(inspect({...row,...change.rows[0]},keys)==='authenticatedCurrent');
      result.changed++;
    }
    await client.query('COMMIT');began=false;return result;
  }catch{if(began)try{await client.query('ROLLBACK');}catch{}throw failure();}
}
async function runOwnerMaintenance({pool,mode='verify',options}={}){
  assert(activation.ownerMaintenance&&['verify','apply','rotate'].includes(mode));
  if(mode!=='verify')assert(activation.dualWrite);
  prepareKeys();
  const client=await (pool||require('../db')).connect();
  try{return mode==='verify'?await verify(client,{...options,env:process.env}):await repairBatch(client,{...options,env:process.env,mode});}
  finally{client.release();}
}
module.exports={prepareWriter,persistAfterInsert,runOwnerMaintenance,...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({prepareKeys,encode,read,inspect,verify,repairBatch})}:{})};

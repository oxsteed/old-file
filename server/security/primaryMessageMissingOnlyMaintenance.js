'use strict';

// Separate bounded owner maintenance candidate. There is deliberately no
// route, worker, fallback or runtime-environment activation mechanism.
const PRIMARY_MESSAGE_MISSING_ONLY_OWNER_APPROVED = false;
const keyring = require('../utils/encryptionKeyring');
const primary = require('./primaryMessageContentEncryption');
const crypto = require('node:crypto');
const MAX_ROWS = 100;
const MAX_ENVELOPE = Math.ceil(primary.MAX_BODY_BYTES / 3) * 4 + 512;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA = /^[a-f0-9]{64}$/;
const SAFE_NAME = /^[A-Za-z0-9_]{1,63}$/;
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const fail = code => Object.assign(new Error('Primary message missing-only maintenance refused'), {code:'primary_message_missing_only_'+code});
function need(condition, code='refused') { if (!condition) throw fail(code); }
function exact(value, fields) {
  need(value && [Object.prototype,null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).length === fields.length
    && fields.every(k => { const d=Object.getOwnPropertyDescriptor(value,k);return d?.enumerable&&Object.hasOwn(d,'value');}), 'input');
  return Object.freeze({...value});
}
function n(value) {
  need(/^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)), 'scope');
  return Number(value);
}
function options(input) {
  const cfg=exact(input,['expectedScope','expectedBefore','expectedMessagingKeyId','env']);
  const scope=exact(cfg.expectedScope,['databaseName','roleName','schemaMigrationCount','migrationCatalogSha256']);
  const counts=exact(cfg.expectedBefore,['total','deletedRows','envelopeRows','missing','erasedRedacted']);
  need(typeof scope.databaseName==='string'&&typeof scope.roleName==='string'&&SAFE_NAME.test(scope.databaseName)&&SAFE_NAME.test(scope.roleName)&&Number.isSafeInteger(scope.schemaMigrationCount)
    &&scope.schemaMigrationCount>0&&scope.schemaMigrationCount<=10000&&SHA.test(scope.migrationCatalogSha256),'input');
  need(Object.values(counts).every(v=>Number.isSafeInteger(v)&&v>=0&&v<=MAX_ROWS)
    &&counts.deletedRows<=counts.total&&counts.erasedRedacted<=counts.deletedRows
    &&counts.total===counts.envelopeRows+counts.missing+counts.erasedRedacted,'input');
  const env=Object.freeze(Object.fromEntries(['ENCRYPTION_KEY','OXSTEED_KEK','OXSTEED_DEK_KEYRING'].map(k=>[k,cfg.env?.[k]])));
  need(/^[a-fA-F0-9]{64}$/.test(env.ENCRYPTION_KEY||'')&&/^[a-fA-F0-9]{64}$/.test(env.OXSTEED_KEK||'')
    &&env.ENCRYPTION_KEY.toLowerCase()!==env.OXSTEED_KEK.toLowerCase()&&typeof env.OXSTEED_DEK_KEYRING==='string'
    &&typeof cfg.expectedMessagingKeyId==='string'&&!cfg.expectedMessagingKeyId.includes('bootstrap'),'key');
  let loaded,derived;
  try {
    loaded=keyring.loadKeyring(env);
    derived=keyring.loadKeyring({...env,OXSTEED_DEK_KEYRING:''});
    const active=loaded.activeByPurpose.get('messaging');
    need(loaded.mode==='explicit-wrapped'&&loaded.kekSource==='OXSTEED_KEK'&&active?.keyId===cfg.expectedMessagingKeyId
      &&!active.dek.equals(Buffer.from(env.OXSTEED_KEK,'hex'))&&!active.dek.equals(Buffer.from(env.ENCRYPTION_KEY,'hex'))
      &&![...derived.keys.values(),...loaded.keys.values()].some(k=>k!==active&&k.dek.equals(active.dek)),'key');
    keyring.validateKeyringOrThrow(env);
  } finally {
    for(const ring of [loaded,derived]) if(ring) for(const entry of ring.keys.values()) entry.dek.fill(0);
  }
  return Object.freeze({scope,counts,env,keyId:cfg.expectedMessagingKeyId});
}
async function proveScope(c, scope) {
  const {rows:[identity]}=await c.query(`SELECT current_database() db,current_user role,session_user login,
    current_setting('transaction_isolation') isolation,current_setting('transaction_read_only') ro,
    current_setting('row_security') rls,current_setting('session_replication_role') replication,
    current_setting('search_path') path,pg_catalog.pg_my_temp_schema()::int temp,
    pg_catalog.pg_is_in_recovery() recovery,current_setting('server_version_num')::int version,
    (SELECT rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit OR NOT rolcanlogin
      FROM pg_catalog.pg_roles WHERE rolname=current_user) privileged,
    NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles r
      ON r.oid=m.member OR r.oid=m.roleid WHERE r.rolname=current_user) isolated_role,
    NOT pg_catalog.has_database_privilege(current_database(),'CREATE')
      AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_namespace ns
        WHERE ns.nspname NOT LIKE 'pg_%' AND ns.nspname<>'information_schema'
          AND pg_catalog.has_schema_privilege(current_user,ns.oid,'CREATE')) no_schema_create`);
  need(identity?.db===scope.databaseName&&identity.role===scope.roleName&&identity.login===scope.roleName
    &&identity.isolation==='repeatable read'&&identity.ro==='off'&&identity.rls==='off'&&identity.replication==='origin'
    &&identity.path==='pg_catalog, public, pg_temp'&&identity.temp===0&&identity.recovery===false
    &&identity.version>=160000&&identity.version<170000&&identity.privileged===false
    &&identity.isolated_role===true&&identity.no_schema_create===true,'scope');
  const catalog=(await c.query(`SELECT filename,status,checksum FROM public._migrations ORDER BY filename COLLATE "C" LIMIT $1`,
    [scope.schemaMigrationCount+1])).rows;
  need(catalog.length===scope.schemaMigrationCount&&new Set(catalog.map(r=>r.filename)).size===catalog.length
    &&catalog.every(r=>typeof r.filename==='string'&&/^[A-Za-z0-9_.-]+\.sql$/.test(r.filename)&&r.status==='applied'&&(r.checksum===null||SHA.test(r.checksum)))
    &&hash(JSON.stringify(catalog.map(r=>[r.filename,r.status,r.checksum])))===scope.migrationCatalogSha256,'scope');
  const relations=(await c.query(`SELECT relname,relkind,relpersistence,relrowsecurity,relforcerowsecurity,relispartition FROM pg_catalog.pg_class
    WHERE relnamespace='public'::regnamespace AND relname=ANY($1::text[]) ORDER BY relname COLLATE "C"`,
    [['_migrations','message_content_envelopes','messages','users']])).rows;
  need(relations.length===4&&relations.every((r,i)=>r.relname===['_migrations','message_content_envelopes','messages','users'][i]
    &&r.relkind==='r'&&r.relpersistence==='p'&&r.relrowsecurity===false&&r.relforcerowsecurity===false&&r.relispartition===false),'scope');
  // Table UPDATE (not just column UPDATE) is required by the PG16 SHARE
  // locks. This is a temporary, separately authorized operator credential,
  // not a normal application login. Prove effective permissions, not only
  // direct acl entries or a claimed role name; never grant permissions here.
  const {rows:[acl]}=await c.query(`SELECT
    count(*)::int AS relation_count,
    bool_and(NOT pg_catalog.pg_has_role(current_user,c.relowner,'MEMBER')
      AND pg_catalog.has_table_privilege(current_user,c.oid,'SELECT')
      AND pg_catalog.has_table_privilege(current_user,c.oid,'UPDATE')
      AND (pg_catalog.has_table_privilege(current_user,c.oid,'INSERT')=(c.relname='message_content_envelopes'))
      AND (pg_catalog.has_any_column_privilege(current_user,c.oid,'INSERT')=(c.relname='message_content_envelopes'))
      AND NOT pg_catalog.has_table_privilege(current_user,c.oid,'DELETE,TRUNCATE,REFERENCES,TRIGGER')
      AND NOT pg_catalog.has_any_column_privilege(current_user,c.oid,'REFERENCES')
      AND NOT pg_catalog.has_table_privilege(current_user,c.oid,'SELECT WITH GRANT OPTION,UPDATE WITH GRANT OPTION,INSERT WITH GRANT OPTION')
      AND NOT pg_catalog.has_any_column_privilege(current_user,c.oid,'SELECT WITH GRANT OPTION,UPDATE WITH GRANT OPTION,INSERT WITH GRANT OPTION')) AS exact
    FROM pg_catalog.pg_class c WHERE c.relnamespace='public'::regnamespace
      AND c.relname=ANY(ARRAY['_migrations','users','messages','message_content_envelopes'])`);
  need(acl?.relation_count===4&&acl.exact===true,'scope');
  const {rows:[external]}=await c.query(`SELECT NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace ns ON ns.oid=c.relnamespace
    WHERE ns.nspname NOT LIKE 'pg_%' AND ns.nspname<>'information_schema'
      AND c.relkind IN('r','p','v','m','f') AND NOT (ns.nspname='public'
        AND c.relname=ANY(ARRAY['_migrations','users','messages','message_content_envelopes']))
      AND (pg_catalog.pg_has_role(current_user,c.relowner,'MEMBER')
        OR pg_catalog.has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR pg_catalog.has_any_column_privilege(current_user,c.oid,'INSERT,UPDATE,REFERENCES'))) AS no_other_mutations`);
  need(external?.no_other_mutations===true,'scope');
  const {rows:[inheritance]}=await c.query(`SELECT count(*)::text n FROM pg_catalog.pg_inherits WHERE inhparent=ANY(ARRAY['public.users'::regclass,'public.messages'::regclass,'public._migrations'::regclass,'public.message_content_envelopes'::regclass]) OR inhrelid=ANY(ARRAY['public.users'::regclass,'public.messages'::regclass,'public._migrations'::regclass,'public.message_content_envelopes'::regclass])`);
  need(n(inheritance.n)===0,'scope');
  const {rows:triggers}=await c.query(`SELECT tgenabled FROM pg_catalog.pg_trigger WHERE tgrelid='public.messages'::regclass
    AND tgname='invalidate_message_content_envelope_on_body' AND NOT tgisinternal`);
  need(triggers.length===1&&['O','A'].includes(triggers[0].tgenabled),'scope');
}
function verify(row, env, keyId) {
  need(row.shadow_id===row.id&&row.content_encrypted?.split('.')[1]===keyId&&
    primary.decrypt(row,env)===row.content,'integrity');
}
async function census(c,cfg,expected,allowMissing) {
  const {rows:[totals]}=await c.query(`SELECT
    (SELECT count(*) FROM (SELECT id FROM public.messages LIMIT $1) b)::text total,
    (SELECT count(*) FROM public.messages WHERE deleted_at IS NOT NULL)::text deleted,
    (SELECT count(*) FROM public.message_content_envelopes)::text envelope,
    (SELECT count(*) FROM public.message_content_envelopes e LEFT JOIN public.messages m ON m.id=e.message_id WHERE m.id IS NULL)::text orphan`,[MAX_ROWS+1]);
  need(n(totals.total)===expected.total&&n(totals.deleted)===expected.deletedRows&&n(totals.envelope)===expected.envelopeRows&&n(totals.orphan)===0,'count');
  // Do not project any raw bodies or envelopes for missing/ambiguous/
  // pseudonymized/finalized senders. Metadata and marker booleans suffice.
  const {rows:identities}=await c.query(`SELECT m.id::text,m.conversation_id::text,m.sender_id::text,m.message_type,m.client_message_id::text,
    (m.deleted_at IS NOT NULL) deleted,(m.content='[erased]') erased_marker,
    (u.id IS NOT NULL) subject_exists,(u.pseudonymized_at IS NOT NULL) pseudonymized,
    (u.deleted_at IS NOT NULL) subject_deleted,(u.deletion_finalized_at IS NOT NULL) finalized,
    (e.message_id IS NOT NULL) has_shadow
    FROM public.messages m LEFT JOIN public.users u ON u.id=m.sender_id
    LEFT JOIN public.message_content_envelopes e ON e.message_id=m.id ORDER BY m.id LIMIT $1`,[MAX_ROWS+1]);
  need(identities.length===expected.total,'count');
  let verified=0,erasedRedacted=0,deletedRows=0,envelopeRows=0;
  const missing=[],existing=new Map();
  for(const identity of identities) {
    need(UUID.test(identity.id)&&UUID.test(identity.sender_id)&&UUID.test(identity.conversation_id)
      &&['deleted','erased_marker','subject_exists','pseudonymized','subject_deleted','finalized','has_shadow'].every(k=>typeof identity[k]==='boolean'),'integrity');
    if(identity.deleted)deletedRows++;
    if(identity.has_shadow)envelopeRows++;
    need(identity.subject_exists,'erasure');
    // Finalized-but-not-pseudonymized history is ambiguous; no bytes
    // are fetched. The exact canonical erased disposition is count-only.
    if(identity.pseudonymized||identity.finalized) {
      need(identity.pseudonymized&&identity.subject_deleted&&identity.deleted&&identity.erased_marker&&!identity.has_shadow,'erasure');
      erasedRedacted++;continue;
    }
    if(!identity.has_shadow) {
      need(allowMissing&&!identity.deleted&&!identity.subject_deleted&&!identity.erased_marker,'erasure');
      missing.push(identity);continue;
    }
    const {rows}=await c.query(`SELECT CASE WHEN octet_length(m.content)<=$2 THEN m.content END content,
      e.message_id::text shadow_id,CASE WHEN octet_length(e.content_encrypted)<=$3 THEN e.content_encrypted END content_encrypted,
      e.encryption_version,e.updated_at::text updated_at
      FROM public.messages m JOIN public.message_content_envelopes e ON e.message_id=m.id
      JOIN public.users u ON u.id=m.sender_id WHERE m.id=$1 AND u.pseudonymized_at IS NULL AND u.deletion_finalized_at IS NULL`,
      [identity.id,primary.MAX_BODY_BYTES,MAX_ENVELOPE]);
    need(rows.length===1&&typeof rows[0].content==='string'&&typeof rows[0].content_encrypted==='string','integrity');
    verify({...identity,...rows[0]},cfg.env,cfg.keyId);verified++;
    existing.set(identity.id,hash(JSON.stringify([rows[0].content_encrypted,rows[0].encryption_version,rows[0].updated_at])));
  }
  need(deletedRows===expected.deletedRows&&envelopeRows===expected.envelopeRows&&missing.length===expected.missing
    &&erasedRedacted===expected.erasedRedacted&&verified===expected.envelopeRows,'count');
  return {missing,existing,verified,erasedRedacted};
}
async function ownerMissingOnlyPrimaryMessageCopies(pool,input) {
  if(!PRIMARY_MESSAGE_MISSING_ONLY_OWNER_APPROVED)throw fail('disabled');
  need(primary.STAGE_PRIMARY_MESSAGES===false&&primary.READ_PRIMARY_MESSAGES===false,'gate');
  let client,tx=false;
  try {
    const cfg=options(input);
    client=await pool.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');tx=true;
    for(const sql of ["SET LOCAL statement_timeout='30s'","SET LOCAL lock_timeout='3s'","SET LOCAL idle_in_transaction_session_timeout='30s'",
      'SET LOCAL row_security=off','SET LOCAL search_path TO pg_catalog, public, pg_temp'])await client.query(sql);
    // Explicit owner must stop all app workers and writers first. Fail
    // immediately on lock contention; locks span every read and insertion.
    await client.query('LOCK TABLE public._migrations, public.users, public.messages IN SHARE MODE NOWAIT');
    await client.query('LOCK TABLE public.message_content_envelopes IN SHARE ROW EXCLUSIVE MODE NOWAIT');
    await proveScope(client,cfg.scope);
    const before=await census(client,cfg,cfg.counts,true);
    for(const identity of before.missing) {
      const {rows}=await client.query(`SELECT CASE WHEN octet_length(m.content)<=$2 THEN m.content END content
        FROM public.messages m JOIN public.users u ON u.id=m.sender_id
        WHERE m.id=$1 AND m.deleted_at IS NULL AND m.content<>'[erased]' AND u.deleted_at IS NULL
        AND u.pseudonymized_at IS NULL AND u.deletion_finalized_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.message_content_envelopes e WHERE e.message_id=m.id)`,[identity.id,primary.MAX_BODY_BYTES]);
      need(rows.length===1&&typeof rows[0].content==='string','integrity');
      const row={...identity,content:rows[0].content},cipher=primary.seal(row,cfg.env);
      const inserted=await client.query(`INSERT INTO public.message_content_envelopes(message_id,content_encrypted,encryption_version)
        VALUES($1,$2,2) RETURNING message_id::text shadow_id,content_encrypted,encryption_version`,[identity.id,cipher]);
      need(inserted.rows.length===1&&inserted.rows[0].content_encrypted===cipher,'integrity');
      verify({...row,...inserted.rows[0]},cfg.env,cfg.keyId);
    }
    const finalCounts={...cfg.counts,envelopeRows:cfg.counts.envelopeRows+cfg.counts.missing,missing:0};
    const after=await census(client,cfg,finalCounts,false);
    need([...before.existing].every(([id,digest])=>after.existing.get(id)===digest),'integrity');
    await proveScope(client,cfg.scope);
    await client.query('COMMIT');tx=false;
    return Object.freeze({version:'primary-message-missing-only-v1',total:finalCounts.total,deletedRows:finalCounts.deletedRows,
      inserted:cfg.counts.missing,verified:after.verified,erasedRedacted:after.erasedRedacted,missing:0,strictReadiness:false,stageChanged:false,readChanged:false});
  } catch(error) {
    if(tx)try{await client.query('ROLLBACK');}catch(_){}
    // Never expose raw SQL, provider errors, body values, IDs or key IDs.
    if(/^primary_message_missing_only_(input|key|scope|count|integrity|erasure|gate)$/.test(error?.code||''))throw fail(error.code.slice('primary_message_missing_only_'.length));
    throw fail('refused');
  } finally {if(client)client.release();}
}
module.exports=Object.freeze({PRIMARY_MESSAGE_MISSING_ONLY_OWNER_APPROVED,ownerMissingOnlyPrimaryMessageCopies});

'use strict';

/**
 * Source-disabled users-contact successor-generation sidecar proof.
 * Runtime writer hooks remain source-disabled and perform no DB work.
 * All operational proof/apply entrypoints fail closed.
 */
const crypto = require('node:crypto');
const activation = require('./userContactSuccessorActivation');
const generation = require('./blindIndexGeneration');
const keyring = require('../utils/encryptionKeyring');
const { normalizeEmail, normalizePhone } = require('./contactFields');
const { withTransaction } = require('../utils/transaction');

const VERSION = 'users-contact-successor-proof-v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_PG_COUNT = 9223372036854775807n;
const SOURCE_FIELDS = Object.freeze([
  'id','email','phone','email_encrypted','phone_encrypted','email_blind_index','phone_blind_index',
  'deleted_at','pseudonymized_at','deletion_finalized_at','original_email_hash','is_internal_contact_domain',
  'expected_internal_contact_domain','successor_user_id','successor_generation_id',
  'successor_email_blind_index','successor_phone_blind_index',
]);

function unavailable(code) {
  const err = new Error('Users contact successor unavailable');
  err.code = code;
  return err;
}
function check(condition, code = 'contact_successor_invalid') {
  if (!condition) throw unavailable(code);
}
const own = (obj, key) => Object.hasOwn(obj, key);
function equalDigest(a, b) {
  if (a === null && b === null) return true;
  return typeof a === 'string' && typeof b === 'string'
    && SHA256.test(a) && SHA256.test(b)
    && crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
function count(value) {
  check(typeof value === 'string' && /^\d{1,19}$/.test(value) && BigInt(value) <= MAX_PG_COUNT,
    'contact_successor_count_invalid');
  return BigInt(value);
}

function contextFor(env, createGeneration) {
  let status, pairs;
  // Pin only inputs needed by the existing cryptographic implementation.
  const pinned = Object.freeze(Object.fromEntries([
    'ENCRYPTION_KEY','OXSTEED_KEK','OXSTEED_DEK_KEYRING','OXSTEED_BLIND_INDEX_KEY',
    'OXSTEED_BLIND_INDEX_NEXT_KEY','OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID',
  ].map(name => [name,env[name]])));
  try {
    status = keyring.keyringStatus(pinned);
    check(status.configured === true && status.mode === 'explicit-wrapped'
      && status.kekSource === 'OXSTEED_KEK'
      && typeof status.activeKeyIds?.contact === 'string'
      && status.activeKeyIds.contact !== keyring.bootstrapKeyId('contact'),
    'contact_successor_explicit_keys_required');
    keyring.validateKeyringOrThrow(pinned);
    pairs = createGeneration(pinned);
  } catch (_) {
    throw unavailable('contact_successor_explicit_keys_or_generation_required');
  }
  return Object.freeze({
    pinned,
    pairs,
    proof: Object.freeze({ ...pairs.keyProof(), contactKeyId: status.activeKeyIds.contact,
      keyringMode: status.mode, kekSource: status.kekSource }),
  });
}
function requireExpectedProof(ctx, expected) {
  check(expected && typeof expected === 'object'
    && Object.keys(ctx.proof).length === Object.keys(expected).length,
  'contact_successor_key_continuity_required');
  for (const [key, value] of Object.entries(ctx.proof)) {
    check(own(expected, key) && (key.endsWith('Probe')
      ? equalDigest(value, expected[key]) : value === expected[key]),
    'contact_successor_key_continuity_required');
  }
}
function validateRow(row) {
  check(row && SOURCE_FIELDS.every(k => own(row,k)) && typeof row.id === 'string' && UUID.test(row.id)
    && (row.successor_user_id === null || row.successor_user_id === row.id)
    && (row.successor_user_id !== null ||
      ['successor_generation_id','successor_email_blind_index','successor_phone_blind_index'].every(k => row[k] === null)),
  'contact_successor_row_projection_invalid');
}
function decodeField(row, field, value, ctx) {
  const cipher = row[`${field}_encrypted`];
  const oldIndex = row[`${field}_blind_index`];
  if (value === null) {
    check(field === 'phone' && cipher === null && oldIndex === null, 'contact_successor_source_incomplete');
    return null;
  }
  check(typeof cipher === 'string' && cipher.startsWith('v2.') && typeof oldIndex === 'string',
    'contact_successor_source_incomplete');
  check(keyring.classifyCiphertext(cipher).keyId === ctx.proof.contactKeyId,
    'contact_successor_non_current_ciphertext');
  let decoded;
  try {
    decoded = keyring.decryptValue(cipher, {
      purpose: 'contact', table: 'users', column: `${field}_encrypted`, rowId: row.id,
    }, ctx.pinned);
  } catch (_) { throw unavailable('contact_successor_ciphertext_invalid'); }
  check(decoded === value, 'contact_successor_source_mismatch');
  const pair = ctx.pairs.indexPair(`contact-${field}`,field,value);
  check(equalDigest(pair.legacy.index,oldIndex) && pair.legacy.index !== null,
    'contact_successor_legacy_root_mismatch');
  check(pair.candidate.generationId === ctx.proof.candidateGenerationId
    && typeof pair.candidate.index === 'string' && SHA256.test(pair.candidate.index),
    'contact_successor_candidate_invalid');
  return pair.candidate.index;
}
function inspectRow(row, ctx) {
  validateRow(row);
  if (row.deleted_at !== null) {
    // Retained deleted/admin-restorable data is not a successor source.
    // Erasure never requires a key to remove its sidecar.
    return { status: row.successor_user_id === null ? 'deleted' : 'deletedSidecar' };
  }
  try {
    check(row.pseudonymized_at === null && row.deletion_finalized_at === null,
      'contact_successor_erased_source');
    const email = normalizeEmail(row.email);
    const phone = normalizePhone(row.phone);
    check(email !== null && !/^(?:deleted_.*@oxsteed\.(?:removed|invalid)|erased\+.*@invalid\.oxsteed\.com)$/i.test(email),
      'contact_successor_source_incomplete');
    check(typeof row.is_internal_contact_domain === 'boolean'
      && row.is_internal_contact_domain === row.expected_internal_contact_domain,
    'contact_successor_classification_mismatch');
    const emailIndex = decodeField(row,'email',email,ctx);
    const phoneIndex = decodeField(row,'phone',phone,ctx);
    if (row.successor_user_id === null) {
      return { status:'missingSuccessor', candidate:{ generationId:ctx.proof.candidateGenerationId,emailIndex,phoneIndex } };
    }
    // Never overwrite mismatching/unknown successor generations; report
    // them for separately reviewed recovery. Existing data is immutable.
    if (row.successor_generation_id !== ctx.proof.candidateGenerationId) return { status:'successorGenerationMismatch' };
    if (!equalDigest(emailIndex,row.successor_email_blind_index)
      || !equalDigest(phoneIndex,row.successor_phone_blind_index)) return { status:'successorIndexMismatch' };
    return { status:'verified' };
  } catch (err) {
    const allowed = new Set([
      'contact_successor_erased_source','contact_successor_source_incomplete',
      'contact_successor_classification_mismatch','contact_successor_non_current_ciphertext',
      'contact_successor_ciphertext_invalid','contact_successor_source_mismatch',
      'contact_successor_legacy_root_mismatch','contact_successor_candidate_invalid',
    ]);
    return { status: allowed.has(err.code) ? err.code : 'sourceInvalid' };
  }
}

const SELECT_COLUMNS = `u.id::text AS id, u.email, u.phone, u.email_encrypted, u.phone_encrypted,
  u.email_blind_index, u.phone_blind_index, u.deleted_at, u.pseudonymized_at,
  u.deletion_finalized_at, u.original_email_hash, u.is_internal_contact_domain,
  public.users_internal_system_classification(u.email) AS expected_internal_contact_domain,
  s.user_id::text AS successor_user_id, s.generation_id AS successor_generation_id,
  s.email_blind_index AS successor_email_blind_index, s.phone_blind_index AS successor_phone_blind_index`;

const GUARDBITS_SQL = `SELECT
  current_setting('session_replication_role') = 'origin' AS normal_trigger_role,
  EXISTS (SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'public.users'::regclass AND tgname = 'trg_users_contact_successor_invalidate'
      AND tgfoid = 'public.invalidate_users_contact_successor()'::regprocedure
      AND NOT tgisinternal AND tgenabled IN ('O','A')) AS invalidation_trigger,
  EXISTS (SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid = 'public.user_contact_successor_indexes'::regclass AND tgname = 'trg_users_contact_successor_guard'
      AND tgfoid = 'public.guard_users_contact_successor()'::regprocedure
      AND NOT tgisinternal AND tgenabled IN ('O','A')) AS sidecar_guard_trigger,
  EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'public.user_contact_successor_indexes'::regclass
    AND confrelid = 'public.users'::regclass AND contype = 'f' AND convalidated AND confdeltype = 'c') AS cascade_fk,
  EXISTS (SELECT 1 FROM pg_catalog.pg_index i
    WHERE i.indrelid='public.user_contact_successor_indexes'::regclass
      AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready
      AND i.indnatts=1 AND i.indnkeyatts=1 AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='user_id') AS sidecar_owner_pk,
  EXISTS (SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
    WHERE c.relname = 'uq_users_email_blind_index_active' AND i.indrelid='public.users'::regclass
      AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND i.indnkeyatts=1
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='email_blind_index'
      AND regexp_replace(pg_catalog.pg_get_expr(i.indpred,i.indrelid),'[[:space:]()]','','g')
        = 'email_blind_indexISNOTNULLANDdeleted_atISNULL') AS legacy_email_unique,
  EXISTS (SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
    WHERE c.relname = 'uq_users_contact_successor_email' AND i.indrelid='public.user_contact_successor_indexes'::regclass
      AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=2 AND i.indnkeyatts=2
      AND i.indpred IS NULL AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='generation_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,2,true)='email_blind_index') AS successor_email_unique,
  EXISTS (SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
    WHERE c.relname = 'idx_users_contact_successor_phone' AND i.indrelid='public.user_contact_successor_indexes'::regclass
      AND NOT i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=2 AND i.indnkeyatts=2
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='generation_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,2,true)='phone_blind_index') AS successor_shared_phone`;

const GUARD_FIELDS = [
  'normal_trigger_role','invalidation_trigger','sidecar_guard_trigger','cascade_fk','sidecar_owner_pk',
  'legacy_email_unique','successor_email_unique','successor_shared_phone',
];
async function guardState(db) {
  const { rows } = await db.query(GUARDBITS_SQL);
  check(rows.length === 1 && GUARD_FIELDS.every(k=>typeof rows[0][k]==='boolean'), 'contact_successor_schema_guards_unavailable');
  return Object.fromEntries(GUARD_FIELDS.map(k=>[k,rows[0][k]]));
}
function limits(options = {}) {
  const v = { batchSize:250, maxBatches:100, ...options };
  check(Number.isSafeInteger(v.batchSize) && v.batchSize >= 1 && v.batchSize <= 1000
    && Number.isSafeInteger(v.maxBatches) && v.maxBatches >= 1 && v.maxBatches <= 200,
  'contact_successor_bounds_invalid');
  return v;
}
async function prove(pool, ctx, expected, options) {
  requireExpectedProof(ctx,expected);
  const { batchSize, maxBatches } = limits(options);
  let client;
  let open = false;
  try {
    client = await pool.connect();
    // One snapshot for complete full-table and sidecar counts, no mutation.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); open=true;
    const guards = await guardState(client);
    const { rows: totals } = await client.query(`SELECT
      (SELECT COUNT(*) FROM public.users)::text AS all_rows,
      (SELECT COUNT(*) FROM public.users WHERE deleted_at IS NULL)::text AS active_rows,
      (SELECT COUNT(*) FROM public.user_contact_successor_indexes)::text AS sidecar_rows`);
    check(totals.length===1,'contact_successor_census_unavailable');
    const all = count(totals[0].all_rows);
    const active = count(totals[0].active_rows);
    const sidecars = count(totals[0].sidecar_rows);
    check(active<=all && sidecars<=all,'contact_successor_census_inconsistent');
    let scanned=0n, activeSeen=0n, sidecarSeen=0n, authenticated=0n, covered=0n;
    let cursor=null, exhausted=false, batches=0;
    const tallies = Object.create(null);
    while (batches<maxBatches) {
      const { rows } = await client.query(`SELECT ${SELECT_COLUMNS} FROM public.users u
        LEFT JOIN public.user_contact_successor_indexes s ON s.user_id=u.id
        WHERE ($1::uuid IS NULL OR u.id>$1::uuid) ORDER BY u.id LIMIT $2`,[cursor,batchSize]);
      check(Array.isArray(rows)&&rows.length<=batchSize,'contact_successor_census_unavailable');
      batches++;
      for (const row of rows) {
        validateRow(row);
        check(!cursor || row.id>cursor,'contact_successor_census_inconsistent');
        cursor=row.id; scanned++;
        if (row.deleted_at===null) activeSeen++;
        if (row.successor_user_id!==null) sidecarSeen++;
        const { status } = inspectRow(row,ctx);
        tallies[status]=(tallies[status]||0n)+1n;
        if (['verified','missingSuccessor','successorGenerationMismatch','successorIndexMismatch'].includes(status)) authenticated++;
        if (status==='verified') covered++;
      }
      check(scanned<=all && activeSeen<=active && sidecarSeen<=sidecars,'contact_successor_census_inconsistent');
      if (rows.length<batchSize || scanned===all) { exhausted=true; break; }
    }
    const censusComplete = exhausted && scanned===all && activeSeen===active && sidecarSeen===sidecars;
    const guardReady = Object.values(guards).every(Boolean);
    const legacyCoverageComplete = guardReady && censusComplete && active>0n && authenticated===active;
    const successorCoverageComplete = legacyCoverageComplete && covered===active && sidecarSeen===covered;
    await client.query('COMMIT'); open=false;
    return {
      version:VERSION, ready:false, writerCoverageComplete:false, successorReadsEnabled:false,
      censusComplete, legacyCoverageComplete, successorCoverageComplete, guardReady, guards,
      counts:{all:all.toString(),active:active.toString(),scanned:scanned.toString(),
        authenticatedLegacy:authenticated.toString(),verifiedSuccessor:covered.toString(),
        ...Object.fromEntries(Object.entries(tallies).map(([k,v])=>[k,v.toString()]))},
      keyProof:ctx.proof,
    };
  } catch (_) {
    if (open) await client.query('ROLLBACK').catch(()=>{});
    throw unavailable('contact_successor_census_failed');
  } finally { if(client) client.release(); }
}

// Inactive production surfaces. Both require separate source releases;
// neither a successful proof nor a candidate key can enable them.
async function verifyUserContactSuccessor(pool,{env=process.env,expectedKeyProof, ...options}={}) {
  check(activation.ownerProofEnabled===true,'contact_successor_proof_inactive');
  return prove(pool,contextFor(env,pinned=>generation.createBlindIndexGenerationContext({env:pinned})),expectedKeyProof,options);
}
function applyUserContactSuccessor() {
  throw unavailable('contact_successor_apply_inactive');
}

// Test-only, inert source-authenticated compare-and-swap. It builds only
// an absent sidecar and never overwrites an existing generation/hash.
// Parent row lock precedes sidecar insert, matching the invalidation
// trigger's lock order. No legacy source or ciphertext changes.
async function insertMissingSynthetic(pool,row,ctx,expected) {
  requireExpectedProof(ctx,expected);
  const plan=inspectRow(row,ctx);
  if(plan.status!=='missingSuccessor')return { inserted:0,concurrent:0,blocked:1 };
  const { generationId,emailIndex,phoneIndex }=plan.candidate;
  let client;
  let open=false;
  try {
    client=await pool.connect(); await client.query('BEGIN'); open=true;
    const guards=await guardState(client);
    check(Object.values(guards).every(Boolean),'contact_successor_schema_guards_unavailable');
    const result=await client.query(`WITH locked AS (
      SELECT id FROM public.users
       WHERE id=$1::uuid AND deleted_at IS NULL AND pseudonymized_at IS NULL
         AND deletion_finalized_at IS NULL
         AND email IS NOT DISTINCT FROM $2 AND phone IS NOT DISTINCT FROM $3
         AND email_encrypted IS NOT DISTINCT FROM $4 AND phone_encrypted IS NOT DISTINCT FROM $5
         AND email_blind_index IS NOT DISTINCT FROM $6 AND phone_blind_index IS NOT DISTINCT FROM $7
         AND original_email_hash IS NOT DISTINCT FROM $8
         AND is_internal_contact_domain IS NOT DISTINCT FROM $9::boolean
         AND is_internal_contact_domain IS NOT DISTINCT FROM public.users_internal_system_classification(email)
       FOR UPDATE
    )
    INSERT INTO public.user_contact_successor_indexes(user_id,generation_id,email_blind_index,phone_blind_index)
      SELECT id,$10,$11,$12 FROM locked ON CONFLICT(user_id) DO NOTHING`, [
      row.id,row.email,row.phone,row.email_encrypted,row.phone_encrypted,row.email_blind_index,row.phone_blind_index,
      row.original_email_hash,row.is_internal_contact_domain,generationId,emailIndex,phoneIndex]);
    check(result.rowCount===0||result.rowCount===1,'contact_successor_cas_inconsistent');
    await client.query('COMMIT'); open=false;
    return { inserted:result.rowCount,concurrent:1-result.rowCount,blocked:0 };
  } catch (_) {
    if(open)await client.query('ROLLBACK').catch(()=>{});
    return {inserted:0,concurrent:0,blocked:1};
  } finally { if(client)client.release(); }
}

// Hook called immediately after a reviewed canonical write, on its existing
// transaction client. There is deliberately no operational proof provider,
// environment switch or runtime candidate context in this bounded release.
// Existing autocommit source writers use a deliberately narrow boundary
// around their current SQL statement, not subsequent consent, notification
// or profile effects. The strict legacy reader may already require a
// transaction; keep that behavior independent of successor enablement.
// Verification writes have different future transaction semantics because
// failure accounting must commit while unsuccessful contact writes roll
// back. Keep the current verification path exact until separately reviewed.
// Retained restoration can only become a successor writer after the
// independent strict-reader release is separately proven. Do not silently
// turn legacy restoration into strict restoration by flipping a writer gate.
function requireStrictSuccessorRestorationMode(encryptedReads) {
  if (activation.dualWriteEnabled===false) return;
  check(encryptedReads===true,'contact_successor_restore_strict_mode_required');
}

function runUserContactStrictRestorationBoundary(legacyOperation, successorOperation) {
  check(activation.dualWriteEnabled===false,'contact_successor_writer_incomplete');
  return legacyOperation();
}

function runUserContactVerificationBoundary(pool, legacyOperation, successorOperation, name) {
  check(activation.dualWriteEnabled===false,'contact_successor_writer_incomplete');
  return legacyOperation();
}

function runUserContactSourceWrite(pool, operation, name, { existingTransaction=false }={}) {
  check(activation.dualWriteEnabled===false,'contact_successor_writer_incomplete');
  return existingTransaction ? withTransaction(pool,operation,name) : operation(pool);
}

function finishUserContactSuccessorWrite(client, written, returnedId) {
  if (activation.dualWriteEnabled === false) return;
  throw unavailable('contact_successor_writer_incomplete');
}

// The synthetic seam is the future post-write transaction protocol. It
// never takes ownership of the outer transaction: the actual product
// caller's rollback must cover both the canonical write and sidecar.
// A savepoint is rejected by PostgreSQL outside an explicit transaction.
async function finishSyntheticWrite(client, written, returnedId, ctx, expected) {
  requireExpectedProof(ctx, expected);
  check(written && typeof written.id === 'string' && UUID.test(written.id)
    && returnedId === written.id, 'contact_successor_writer_binding_invalid');
  const touched = ['email','phone'].filter(field=>own(written,field));
  check(touched.length>0 && touched.every(field=>own(written,field+'_encrypted') && own(written,field+'_blind_index')),
    'contact_successor_writer_binding_invalid');
  try {
    await client.query('SAVEPOINT users_contact_successor_write');
    const guards=await guardState(client);
    check(Object.values(guards).every(Boolean),'contact_successor_schema_guards_unavailable');
    const { rows }=await client.query(`SELECT ${SELECT_COLUMNS} FROM public.users u
      LEFT JOIN public.user_contact_successor_indexes s ON s.user_id=u.id
      WHERE u.id=$1::uuid FOR UPDATE OF u`,[written.id]);
    check(rows.length===1,'contact_successor_writer_binding_invalid');
    const row=rows[0];
    check(touched.every(field=>row[field]===written[field]
      && row[field+'_encrypted']===written[field+'_encrypted']
      && equalDigest(row[field+'_blind_index'],written[field+'_blind_index'])),
    'contact_successor_writer_binding_invalid');
    const plan=inspectRow(row,ctx);
    check(plan.status==='verified'||plan.status==='missingSuccessor','contact_successor_writer_source_invalid');
    if(plan.status==='missingSuccessor') {
      const {generationId,emailIndex,phoneIndex}=plan.candidate;
      const result=await client.query(`INSERT INTO public.user_contact_successor_indexes
        (user_id,generation_id,email_blind_index,phone_blind_index)
        VALUES($1,$2,$3,$4) ON CONFLICT(user_id) DO NOTHING`,
        [row.id,generationId,emailIndex,phoneIndex]);
      // Parent is locked; a conflicting row cannot be assumed equivalent.
      check(result.rowCount===1,'contact_successor_writer_conflict');
    }
    await client.query('RELEASE SAVEPOINT users_contact_successor_write');
    return {verified:true};
  } catch (_) {
    // Intentionally do not roll back only the savepoint or commit here.
    // Propagate a sanitized failure to the owning transaction's rollback.
    throw unavailable('contact_successor_writer_failed');
  }
}

module.exports=Object.freeze({
  verifyUserContactSuccessor, applyUserContactSuccessor, finishUserContactSuccessorWrite, runUserContactSourceWrite, runUserContactVerificationBoundary, requireStrictSuccessorRestorationMode, runUserContactStrictRestorationBoundary,
  ...(process.env.NODE_ENV==='test'?{
    testOnly:Object.freeze({
      selectColumns:SELECT_COLUMNS,
      createSyntheticProof(env) {
        check(env&&env!==process.env,'contact_successor_synthetic_env_required');
        return contextFor(env,generation.testOnly.createContext).proof;
      },
      prove(pool,{env,expectedKeyProof,...options}) {
        check(env&&env!==process.env,'contact_successor_synthetic_env_required');
        return prove(pool,contextFor(env,generation.testOnly.createContext),expectedKeyProof,options);
      },
      finishWrite(client,written,returnedId,{env,expectedKeyProof}) {
        check(env&&env!==process.env,'contact_successor_synthetic_env_required');
        return finishSyntheticWrite(client,written,returnedId,contextFor(env,generation.testOnly.createContext),expectedKeyProof);
      },
      insertMissing(pool,row,{env,expectedKeyProof}) {
        check(env&&env!==process.env,'contact_successor_synthetic_env_required');
        return insertMissingSynthetic(pool,row,contextFor(env,generation.testOnly.createContext),expectedKeyProof);
      },
    }),
  }:{}),
});

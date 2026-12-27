'use strict';

// Staged per-key protection for the pending guest application only. The
// existing confirmed application record and other payload keys remain debt.
const { encryptJsonbPayload, decryptJsonbPayload, isEncryptedValue } = require('./jsonbEncryption');
const { keyringStatus, classifyCiphertext } = require('../utils/encryptionKeyring');
const WRITE_ACTIVE = false;
const STRICT_READ_ACTIVE = false;
const BACKFILL_ACTIVE = false;
const TARGETS = Object.freeze(['first_name', 'last_name', 'phone', 'resume_url']);
const KEEP = Object.freeze(['city','authorized_to_work','needs_sponsorship','preferred_location_ids','languages',
  'cover_letter','accommodation_requested','ai_notice_shown','screener']);
const KNOWN = new Set([...TARGETS, ...KEEP]);
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
function bigintId(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error('Invalid guest application binding');
  const id = String(value);
  if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) throw new Error('Invalid guest application binding');
  return id;
}
function context(rowId) { return { table:'career_guest_apply_requests',column:'payload',rowId:bigintId(rowId) }; }
function requireExplicitKeyring(env) {
  const status=keyringStatus(env);
  const keyId=status.activeKeyIds?.jsonb;
  if (!status.configured || status.mode !== 'explicit-wrapped' || status.kekSource !== 'OXSTEED_KEK'
      || !keyId || keyId.includes('bootstrap') || (env.ENCRYPTION_KEY &&
      String(env.ENCRYPTION_KEY).trim().toLowerCase() === String(env.OXSTEED_KEK).trim().toLowerCase())) {
    throw new Error('Explicit guest application payload keyring required');
  }
  return keyId;
}
function validateShape(payload) {
  if (!object(payload) || Object.keys(payload).some(k=>!KNOWN.has(k))) throw new Error('Unknown guest application payload shape');
  const nullableText = x => x === null || typeof x === 'string';
  const stringList = x => Array.isArray(x) && x.every(v=>typeof v==='string');
  const scalar = x => x===null || ['string','number','boolean'].includes(typeof x);
  const shaped = (x,keys) => object(x) && Object.keys(x).every(k=>keys.includes(k));
  const validators={
    city:nullableText,cover_letter:nullableText,
    authorized_to_work:x=>typeof x==='boolean',needs_sponsorship:x=>typeof x==='boolean',
    accommodation_requested:x=>typeof x==='boolean',ai_notice_shown:x=>typeof x==='boolean',
    preferred_location_ids:x=>Array.isArray(x)&&x.every(v=>Number.isSafeInteger(v)&&v>0),
    languages:stringList,
    screener:x=>x===null||(shaped(x,['answers','passed','failed'])&&
      (x.passed===null||typeof x.passed==='boolean')&&stringList(x.failed)&&
      Array.isArray(x.answers)&&x.answers.every(a=>shaped(a,['question_id','preset_code','prompt','answer_type','answer','dealbreaker'])
        && (typeof a.question_id==='string'||Number.isSafeInteger(a.question_id))
        && nullableText(a.preset_code)&&typeof a.prompt==='string'&&typeof a.answer_type==='string'
        && (scalar(a.answer)||stringList(a.answer))&&typeof a.dealbreaker==='boolean')),
  };
  for (const key of KEEP) {
    if (own(payload,key)&&!validators[key](payload[key])) throw new Error('Unknown guest application payload shape');
  }
}
function marker(value) {
  return object(value) && (own(value,'$enc') || own(value,'$encJson'));
}
function authenticate(key,value,rowId,env) {
  if (!isEncryptedValue(value) || typeof value.$enc !== 'string' || !value.$enc.startsWith('v2.')) {
    throw new Error('Malformed guest application payload envelope');
  }
  try {
    const decoded=decryptJsonbPayload({[key]:value},context(rowId),env)[key];
    if (typeof decoded !== 'string') throw new Error();
    return decoded;
  } catch { throw new Error('Cannot authenticate guest application payload'); }
}
function encodePayload(payload,rowId,{active=false,env=process.env}={}) {
  if (!active) return payload;
  const keyId=requireExplicitKeyring(env);
  validateShape(payload);
  const out={...payload};
  for (const key of TARGETS) {
    if (!own(payload,key) || payload[key]===null || payload[key]==='') continue;
    if (typeof payload[key] !== 'string') throw new Error('Invalid guest application payload value');
    const encrypted=encryptJsonbPayload({[key]:payload[key]},context(rowId),env)[key];
    if (!isEncryptedValue(encrypted) || classifyCiphertext(encrypted.$enc).keyId!==keyId) throw new Error('Guest application payload generation mismatch');
    out[key]=encrypted;
  }
  return out;
}
function decodePayload(payload,rowId,{strict=false,env=process.env}={}) {
  if (strict) { requireExplicitKeyring(env); validateShape(payload); }
  if (!object(payload)) return payload;
  const out={...payload};
  for (const key of TARGETS) {
    if (!own(payload,key) || payload[key]===null || payload[key]==='') continue;
    if (marker(payload[key])) out[key]=authenticate(key,payload[key],rowId,env);
    else if (strict) throw new Error('Unencrypted or invalid guest application payload');
  }
  return out;
}
const readPayload=(payload,rowId)=>decodePayload(payload,rowId,{strict:STRICT_READ_ACTIVE});
async function insertGuestRequest(db,{openingId,email,tokenHash,ipHash,payload,locale,ttlHours}) {
  // Keep the legacy query byte-for-byte and avoid sequence preallocation
  // until separately reviewed write activation. No token or raw payload log.
  if (!WRITE_ACTIVE) {
    const params=[openingId,email,tokenHash,ipHash,JSON.stringify(payload),locale,ttlHours];
    return db.query(
      `INSERT INTO career_guest_apply_requests (opening_id, email, token_hash, ip_hash, payload, locale, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW() + make_interval(hours => $7::int))`,params);
  }
  return insertEncryptedGuestRequest(db,{openingId,email,tokenHash,ipHash,payload,locale,ttlHours});
}
async function insertEncryptedGuestRequest(db,{openingId,email,tokenHash,ipHash,payload,locale,ttlHours,env=process.env}) {
  requireExplicitKeyring(env);
  const {rows:[row]}=await db.query("SELECT nextval(pg_get_serial_sequence('career_guest_apply_requests','id')) AS id");
  const id=bigintId(row.id);
  const encoded=encodePayload(payload,id,{active:true,env});
  return db.query(
    `INSERT INTO career_guest_apply_requests (opening_id, email, token_hash, ip_hash, payload, locale, expires_at, id)
      VALUES ($1, $2, $3, $4, $5, $6, NOW() + make_interval(hours => $7::int), $8)`,
    [openingId,email,tokenHash,ipHash,JSON.stringify(encoded),locale,ttlHours,id]);
}

// Maintenance operator scope is a specific opening (guest has no user UUID).
// No query executes without an explicit dedicated keyring even on dry run.
async function planOpeningBackfill(db,{openingId,afterId=null,limit=50,apply=false,env=process.env}={}) {
  const opening=bigintId(openingId), cursor=afterId===null?null:bigintId(afterId);
  if (!Number.isSafeInteger(limit)||limit<1||limit>200) throw new Error('Invalid guest application backfill scope');
  const activeKeyId=requireExplicitKeyring(env);
  const {rows}=await db.query(
    `SELECT id,payload FROM career_guest_apply_requests
      WHERE opening_id=$1 AND ($2::bigint IS NULL OR id>$2::bigint)
      ORDER BY id LIMIT $3`,[opening,cursor,limit]);
  const result={scanned:rows.length,pending:0,encrypted:0,skipped:0,raced:0,quarantined:0,
    activeKeyId,activeGeneration:0,retiredGeneration:0,plaintextKeys:0,absentKeys:0,emptyKeys:0,nullKeys:0,
    nullPayload:0,unknownShapes:0,malformed:0,nextId:rows.length===limit?String(rows.at(-1).id):null};
  for (const row of rows) {
    if (row.payload===null) { result.nullPayload++;result.quarantined++;continue; }
    try { validateShape(row.payload); } catch {
      result.unknownShapes++;result.quarantined++;continue;
    }
    const out={...row.payload};
    let pending=false;
    const counts={activeGeneration:0,retiredGeneration:0,plaintextKeys:0,absentKeys:0,emptyKeys:0,nullKeys:0};
    try {
      for (const key of TARGETS) {
        if (!own(out,key)) { counts.absentKeys++;continue; }
        if (out[key]===null) { counts.nullKeys++;continue; }
        if (out[key]==='') { counts.emptyKeys++;continue; }
        if (marker(out[key])) {
          authenticate(key,out[key],row.id,env);
          if (classifyCiphertext(out[key].$enc).keyId===activeKeyId) counts.activeGeneration++;
          else counts.retiredGeneration++;
          continue;
        }
        if (typeof out[key]!=='string') throw new Error();
        counts.plaintextKeys++;pending=true;
        out[key]=encodePayload({[key]:out[key]},row.id,{active:true,env})[key];
      }
    } catch { result.malformed++;result.quarantined++;continue; }
    for (const key of Object.keys(counts)) result[key]+=counts[key];
    if (!pending) { result.skipped++;continue; }
    result.pending++;
    if (!apply) continue;
    const changed=await db.query(
      `UPDATE career_guest_apply_requests SET payload=$3::jsonb
       WHERE id=$1 AND opening_id=$2 AND payload=$4::jsonb`,
      [bigintId(row.id),opening,JSON.stringify(out),JSON.stringify(row.payload)]);
    if (changed.rowCount===1) result.encrypted++;
    else result.raced++;
  }
  return result;
}
async function backfillOpeningPayload(db,options) {
  if (!BACKFILL_ACTIVE) throw new Error('Guest application payload backfill is inactive');
  return planOpeningBackfill(db,options);
}
module.exports={WRITE_ACTIVE,STRICT_READ_ACTIVE,BACKFILL_ACTIVE,insertGuestRequest,readPayload,backfillOpeningPayload,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({encodePayload,decodePayload,insertEncryptedGuestRequest,planOpeningBackfill})}:{})};

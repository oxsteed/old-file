'use strict';

// A narrowly scoped, explicit retained-contact restoration writer. This is
// NOT a normal plaintext read fallback. Only the existing authorized admin
// recovery workflow may call it inside the transaction that restores a user.
const crypto = require('crypto');
const { userContactColumns, normalizeEmail, normalizePhone } = require('./contactFields');
const { decryptValue } = require('../utils/encryptionKeyring');
const { blindIndex } = require('../utils/blindIndex');
const { createUserContactReader } = require('./userContactRead');
const { finishUserContactSuccessorWrite, runUserContactStrictRestorationBoundary } = require('./userContactSuccessor');

function recoveryUnavailable() {
  const err = new Error('Account contact cannot be safely restored; authorized contact recovery is required.');
  err.code = 'user_contact_restore_unavailable';
  err.statusCode = 409;
  return err;
}
function isErasedEmail(email) {
  return !email || /^(?:deleted_.*@oxsteed\.(?:removed|invalid)|erased\+.*@invalid\.oxsteed\.com)$/i.test(email);
}
function emailHash(email) { return crypto.createHash('sha256').update(email).digest('hex'); }
function verifyRetainedField(row, field, plain, env) {
  const cipher = row[`${field}_encrypted`]; const index = row[`${field}_blind_index`];
  if (cipher == null && index == null) return !!plain;
  if (!plain) throw recoveryUnavailable();
  try {
    const expected = blindIndex(`contact-${field}`, field, plain, env);
    if (index != null && index !== expected) throw recoveryUnavailable();
    if (cipher != null) {
      if (typeof cipher !== 'string' || !cipher.startsWith('v2.')) throw recoveryUnavailable();
      if (decryptValue(cipher, { purpose: 'contact', table: 'users', column: `${field}_encrypted`, rowId: row.id }, env) !== plain) throw recoveryUnavailable();
    }
  } catch (_) { throw recoveryUnavailable(); }
  return cipher == null || index == null;
}

// Internal tuple only; never returned from the public restoration API.
function retainedTuple(row,email,phone) {
  return { id:row.id,email,phone,email_encrypted:row.email_encrypted,
    email_blind_index:row.email_blind_index,phone_encrypted:row.phone_encrypted,
    phone_blind_index:row.phone_blind_index };
}

// Caller must already hold a transaction. The first query locks the target
// identity and captures database time. No updates occur before validation.
// The legacy retained contact SELECT is reachable only for an actual admin
// soft-delete with a future schedule and original email hash. Consent/policy
// and two-person authorization remain in the existing route/approval flow.
async function prepareUserContactRestoration(client, userId, env = process.env, { adminRestoreApproved = false } = {}) {
  const { rows } = await client.query(
    `SELECT id, role, deleted_at, deletion_type, deletion_scheduled_at,
            deletion_finalized_at, original_email_hash, clock_timestamp() AS restore_checked_at,
            email_encrypted, email_blind_index, phone_encrypted, phone_blind_index
       FROM users WHERE id::text = $1 FOR UPDATE`, [String(userId)]);
  const row = rows[0];
  if (!row || String(row.id) !== String(userId) || row.deletion_type === 'self' || row.deletion_finalized_at != null) throw recoveryUnavailable();
  const admin = ['admin', 'super_admin'].includes(row.role);
  const pending = row.deleted_at != null || row.deletion_scheduled_at != null;
  // Two-person approval is already the application's policy for restoring
  // deleted/scheduled admins. Only its approved executor passes true.
  if ((admin && pending && adminRestoreApproved !== true) || (adminRestoreApproved === true && !admin)) throw recoveryUnavailable();
  const scheduled = row.deletion_scheduled_at == null ? null : new Date(row.deletion_scheduled_at).getTime();
  const now = new Date(row.restore_checked_at).getTime();
  if (!Number.isFinite(now) || (scheduled !== null && (!Number.isFinite(scheduled) || scheduled <= now))) throw recoveryUnavailable();
  const strict = createUserContactReader({ encrypted: true, env });

  // Active accounts and historical recoverable identities which already
  // have complete encrypted contacts never need plaintext fallback.
  const retainedAdmin = row.deleted_at != null && row.deletion_type === 'admin' && scheduled !== null && /^[a-f0-9]{64}$/i.test(row.original_email_hash || '');
  if (!retainedAdmin) {
    try {
      const contact = strict.hydrate(row, ['email', 'phone']);
      if (isErasedEmail(contact.email)) throw recoveryUnavailable();
      // Deleted rows lacking explicit retention proof may have a missing
      // legacy canonical phone despite null crypto columns. Do not silently
      // reactivate that unreviewed state: require existing authorized data.
      if (row.deleted_at != null && contact.phone === null) throw recoveryUnavailable();
      return { row, email: contact.email, written:retainedTuple(row,contact.email,contact.phone) };
    } catch (_) { throw recoveryUnavailable(); }
  }
  const { rows: retained } = await client.query(
    `SELECT email, phone FROM users
      WHERE id::text = $1 AND deleted_at IS NOT NULL
        AND deletion_type = 'admin' AND deletion_finalized_at IS NULL
        AND deletion_scheduled_at > clock_timestamp()
        AND original_email_hash = $2`, [String(userId), row.original_email_hash]);
  if (!retained[0]) throw recoveryUnavailable();
  const email = normalizeEmail(retained[0].email);
  const phone = normalizePhone(retained[0].phone);
  if (isErasedEmail(email) || emailHash(email) !== row.original_email_hash.toLowerCase()) throw recoveryUnavailable();
  const emailMissing = verifyRetainedField(row, 'email', email, env);
  const phoneMissing = verifyRetainedField(row, 'phone', phone, env);
  let written=retainedTuple(row,email,phone);
  if (emailMissing || phoneMissing) {
    // All six columns are generated together from verified retained source,
    // not from input by an admin or current request. Never overwrite a
    // present corrupt ciphertext or mismatched non-null blind index.
    const contact = userContactColumns(row.id, { email, phone }, env);
    const result = await client.query(
      `UPDATE users SET email = $1, email_encrypted = $2, email_blind_index = $3,
                        phone = $4, phone_encrypted = $5, phone_blind_index = $6
        WHERE id::text = $7 AND deleted_at IS NOT NULL AND deletion_type = 'admin'
          AND deletion_finalized_at IS NULL AND deletion_scheduled_at > clock_timestamp()
          AND original_email_hash = $8`,
      [contact.email, contact.email_encrypted, contact.email_blind_index,
        contact.phone, contact.phone_encrypted, contact.phone_blind_index, String(userId), row.original_email_hash]);
    if (result.rowCount !== 1) throw recoveryUnavailable();
    written=contact;
  }
  return { row, email, written };
}

async function reinstateStrictUserContact(client, userId, env = process.env, options = {}) {
  return runUserContactStrictRestorationBoundary(
    ()=>reinstateStrictUserContactInternal(client,userId,env,options,false),
    ()=>reinstateStrictUserContactInternal(client,userId,env,options,true));
}

async function reinstateStrictUserContactInternal(client,userId,env,options,stageSuccessor) {
  let exactState=null;
  if(stageSuccessor) {
    // Refuse an autocommit caller before any source read or write.
    await client.query('SAVEPOINT users_contact_successor_restore');
    // Never reach even retained-contact reads for pseudonymized users. Lock
    // before all subsequent legacy authorization/retention checks. The
    // existing caller's transaction still owns all subsequent writes.
    const {rows}=await client.query(`SELECT id,pseudonymized_at,deleted_at::text AS exact_deleted_at,
      deletion_scheduled_at::text AS exact_deletion_scheduled_at
      FROM users WHERE id::text=$1 FOR UPDATE`,[String(userId)]);
    if(rows.length!==1||String(rows[0].id)!==String(userId)||rows[0].pseudonymized_at!==null)throw recoveryUnavailable();
    exactState=rows[0];
    // A maker-checker request which raced an already restored target must
    // not be treated as a new approved restoration; ordinary active
    // reactivation does not pass adminRestoreApproved.
    if(options.adminRestoreApproved===true&&exactState.exact_deleted_at===null&&exactState.exact_deletion_scheduled_at===null)throw recoveryUnavailable();
  }
  const prepared = await prepareUserContactRestoration(client, userId, env, options);
  // Recheck state/expiry in the final write even though the row is locked:
  // clock_timestamp may cross the documented boundary during recovery.
  const result = await client.query(
    `UPDATE users SET deleted_at = NULL, is_active = TRUE,
       deletion_type = CASE WHEN deletion_scheduled_at IS NOT NULL THEN NULL ELSE deletion_type END,
       deletion_reason = CASE WHEN deletion_scheduled_at IS NOT NULL THEN NULL ELSE deletion_reason END,
       deletion_admin_id = CASE WHEN deletion_scheduled_at IS NOT NULL THEN NULL ELSE deletion_admin_id END,
       deletion_scheduled_at = NULL, updated_at = NOW()
     WHERE id::text = $1 AND deleted_at IS NOT DISTINCT FROM $2::timestamptz
       AND deletion_type IS NOT DISTINCT FROM $3 AND role = $5
       AND deletion_type IS DISTINCT FROM 'self' AND deletion_finalized_at IS NULL
       AND deletion_scheduled_at IS NOT DISTINCT FROM $4::timestamptz
       AND (deletion_scheduled_at IS NULL OR deletion_scheduled_at > clock_timestamp())`,
    [String(userId), stageSuccessor ? exactState.exact_deleted_at : prepared.row.deleted_at,
      prepared.row.deletion_type,stageSuccessor ? exactState.exact_deletion_scheduled_at : prepared.row.deletion_scheduled_at,
      prepared.row.role]);
  if (result.rowCount !== 1) throw recoveryUnavailable();
  if(stageSuccessor) {
    await finishUserContactSuccessorWrite(client,prepared.written,prepared.row.id);
    await client.query('RELEASE SAVEPOINT users_contact_successor_restore');
  }
  return { email: prepared.email };
}

module.exports = { reinstateStrictUserContact };

'use strict';
/**
 * Contact field encryption home (spec 6.2/7, D-2862, D-3100..D-3104).
 *
 * Booking update emails: email_encrypted (contact DEK, AAD bound to
 * booking_id) + email_blind_index. Legacy email is dual-read only; new
 * writes never populate it and the sweeper converts and nulls legacy
 * rows. Fail closed: a write that cannot encrypt or index throws, it
 * never falls back to plaintext.
 *
 * Users contact leg 1 (D-3100): userContactColumns() is the single
 * writer path for users.email / users.phone. Every INSERT/UPDATE that
 * sets either plaintext column must take its plaintext, ciphertext and
 * blind-index values from this helper in the same statement, so the
 * three representations can never drift. Plaintext stays for dual-read
 * (271 server files still read it); leg 2 migrates reads to
 * decryptUserContact(), then a later leg drops plaintext after the
 * sweeper zero-backfill proof. AAD binds ciphertext to the user id, so
 * INSERT writers generate the id in the application
 * (generateUserId()) and persist it explicitly.
 *
 * Phone semantics (D-3101): users.phone is the canonical profile
 * phone and is what phone_encrypted encrypts. users.phone_number is
 * the last SMS-verified number: verification writers set phone,
 * phone_number, phone_encrypted and phone_blind_index together, while
 * profile phone writes leave phone_number untouched until the new
 * number is verified. phone_e164 is a derived display copy owned by
 * the SMS layer, never a writer input here.
 *
 * Erasure (D-3103) is the one named exception to dual-write: tombstone
 * writers null email_encrypted / phone_encrypted and both blind
 * indexes instead of encrypting a synthetic tombstone, so erasure
 * never depends on key availability and the old blind index cannot
 * block re-registration. The sweeper skips deleted rows.
 */
const crypto = require('crypto');
const { encryptValue, decryptValue } = require('../utils/encryptionKeyring');
const { blindIndex } = require('../utils/blindIndex');

const UPDATE_EMAIL_CONTEXT = Object.freeze({
  purpose: 'contact', table: 'booking_link_update_emails', column: 'email_encrypted',
});
const USER_EMAIL_CONTEXT = Object.freeze({
  purpose: 'contact', table: 'users', column: 'email_encrypted',
});
const USER_PHONE_CONTEXT = Object.freeze({
  purpose: 'contact', table: 'users', column: 'phone_encrypted',
});

function normalizeEmail(value) {
  if (value === null || value === undefined) return null;
  const clean = String(value).trim().toLowerCase();
  return clean || null;
}

function normalizePhone(value) {
  if (value === null || value === undefined) return null;
  const clean = String(value).trim();
  return clean || null;
}

/** Columns to persist for a booking update email. Throws if keys missing. */
function encryptBookingUpdateEmail(bookingId, value, env = process.env) {
  const email = normalizeEmail(value);
  if (!email) return { email_encrypted: null, email_blind_index: null };
  if (!bookingId) {
    throw new Error('booking update email encryption requires the booking binding id (fail closed)');
  }
  return {
    email_encrypted: encryptValue(email, { ...UPDATE_EMAIL_CONTEXT, rowId: bookingId }, env),
    email_blind_index: blindIndex('contact-email', 'email', email, env),
  };
}

function bookingUpdateEmailBlindIndex(value, env = process.env) {
  const email = normalizeEmail(value);
  return email ? blindIndex('contact-email', 'email', email, env) : null;
}

/**
 * Decrypt for the mail-sending read surfaces; legacy rows dual-read.
 * A present-but-undecryptable ciphertext throws (fail closed): the
 * caller skips that recipient and logs, never mails a guessed address.
 */
function decryptBookingUpdateEmail(row, env = process.env) {
  if (!row) return null;
  if (row.email_encrypted) {
    return decryptValue(
      row.email_encrypted,
      { ...UPDATE_EMAIL_CONTEXT, rowId: row.booking_id },
      env,
    );
  }
  return normalizeEmail(row.email);
}

/**
 * Blind indexes for a users row. Either value may be null (index null,
 * never the hash of an empty string). Throws when no index key is
 * configured, exactly like the pending-registration writers.
 * Retained for read-side lookup compatibility; writers use
 * userContactColumns() so ciphertext and index are born together.
 */
function userContactBlindIndexes(email, phone, env = process.env) {
  return {
    email_blind_index: blindIndex('contact-email', 'email', normalizeEmail(email), env),
    phone_blind_index: blindIndex('contact-phone', 'phone', phone || null, env),
  };
}

function userEmailBlindIndex(email, env = process.env) {
  return blindIndex('contact-email', 'email', normalizeEmail(email), env);
}

/** Application-generated users.id so INSERT ciphertext can bind to it. */
function generateUserId() {
  return crypto.randomUUID();
}

function contactEncryptionError(cause) {
  const err = new Error(
    'user contact encryption unavailable (fail closed, refusing plaintext-only write): '
    + (cause && cause.message ? cause.message : String(cause)),
  );
  err.code = 'user_contact_encryption_unavailable';
  err.cause = cause;
  return err;
}

/**
 * The single users contact writer path (D-3100). Pass only the fields
 * being written: { email } for an email-only update, { phone } for a
 * phone-only update, both for an INSERT. Returns { id } plus, per
 * field present, the normalized plaintext and its encrypted and
 * blind-index columns; persist all of them in one statement.
 *
 * Fail closed (D-3104): a non-empty email/phone with no usable
 * keyring or blind-index key throws user_contact_encryption_unavailable
 * and the caller must not write plaintext alone. Null/empty values
 * need no key and produce null ciphertext/index, so clearing a phone
 * never depends on key availability.
 */
function userContactColumns(userId, contact = {}, env = process.env) {
  const hasEmail = Object.prototype.hasOwnProperty.call(contact, 'email');
  const hasPhone = Object.prototype.hasOwnProperty.call(contact, 'phone');
  const email = hasEmail ? normalizeEmail(contact.email) : null;
  const phone = hasPhone ? normalizePhone(contact.phone) : null;
  if ((email || phone) && !userId) {
    throw contactEncryptionError(
      new Error('users contact encryption requires the user binding id'),
    );
  }
  const columns = { id: userId || null };
  try {
    if (hasEmail) {
      columns.email = email;
      columns.email_encrypted = email
        ? encryptValue(email, { ...USER_EMAIL_CONTEXT, rowId: userId }, env)
        : null;
      columns.email_blind_index = blindIndex('contact-email', 'email', email, env);
    }
    if (hasPhone) {
      columns.phone = phone;
      columns.phone_encrypted = phone
        ? encryptValue(phone, { ...USER_PHONE_CONTEXT, rowId: userId }, env)
        : null;
      columns.phone_blind_index = blindIndex('contact-phone', 'phone', phone, env);
    }
  } catch (err) {
    throw contactEncryptionError(err);
  }
  return columns;
}

/**
 * Dual-read for leg 2 surfaces: ciphertext wins, legacy plaintext is
 * the fallback until the sweeper backfill reaches zero. A
 * present-but-undecryptable ciphertext throws (fail closed); callers
 * must never fall back to a guessed or stale plaintext value.
 */
function decryptUserContact(row, env = process.env) {
  if (!row) return { email: null, phone: null };
  return {
    email: row.email_encrypted
      ? decryptValue(row.email_encrypted, { ...USER_EMAIL_CONTEXT, rowId: row.id }, env)
      : normalizeEmail(row.email),
    phone: row.phone_encrypted
      ? decryptValue(row.phone_encrypted, { ...USER_PHONE_CONTEXT, rowId: row.id }, env)
      : normalizePhone(row.phone),
  };
}

module.exports = {
  encryptBookingUpdateEmail,
  bookingUpdateEmailBlindIndex,
  decryptBookingUpdateEmail,
  userContactBlindIndexes,
  userEmailBlindIndex,
  generateUserId,
  userContactColumns,
  decryptUserContact,
  normalizeEmail,
  normalizePhone,
};

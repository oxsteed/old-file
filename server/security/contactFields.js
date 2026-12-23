'use strict';
/**
 * Contact field encryption home (spec 6.2/7, D-2862).
 *
 * Applied surface in this slice: booking_link_update_emails.email ->
 * email_encrypted (contact DEK, AAD bound to booking_id, the stable id
 * known at write and read) + email_blind_index (HMAC, contact-email
 * purpose) for dedupe/removal without reading plaintext. Legacy email
 * is dual-read only; new writes never populate it and the sweeper
 * converts and nulls every legacy row. Fail closed: a write that
 * cannot encrypt or index throws, it never falls back to plaintext.
 *
 * users.email/phone stay named phase2-contact debt in this slice:
 * they are read across the whole product and carry unique/login
 * semantics, so field-encrypting them needs the full dual-read
 * cutover. What lands here is their blind-index path (the same proof
 * D-2642 ran on pending registrations): email_blind_index /
 * phone_blind_index populated by the main account writers, dual-read
 * by login and booking contact resolution, backfilled by the sweeper.
 */
const { encryptValue, decryptValue } = require('../utils/encryptionKeyring');
const { blindIndex } = require('../utils/blindIndex');

const UPDATE_EMAIL_CONTEXT = Object.freeze({
  purpose: 'contact', table: 'booking_link_update_emails', column: 'email_encrypted',
});

function normalizeEmail(value) {
  if (value === null || value === undefined) return null;
  const clean = String(value).trim().toLowerCase();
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

module.exports = {
  encryptBookingUpdateEmail,
  bookingUpdateEmailBlindIndex,
  decryptBookingUpdateEmail,
  userContactBlindIndexes,
  userEmailBlindIndex,
  normalizeEmail,
};

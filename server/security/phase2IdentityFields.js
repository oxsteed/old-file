'use strict';
/**
 * Encryption remainder Phase 2 identity-tax slice (spec 6.1/6.4 + 7,
 * D-2501). Applied surfaces, all born on the Phase 1 v2 envelope keyring:
 *
 *   delivery_vehicles.plate        -> plate_encrypted (purpose background,
 *                                     AAD bound to owner_user_id, the stable
 *                                     id known before insert) +
 *                                     plate_blind_index (HMAC, purpose
 *                                     vehicle-plate, identifier normalizer)
 *                                     + plate_last4 display. Legacy plate
 *                                     is dual-read only; new writes never
 *                                     populate it and the vehicle label no
 *                                     longer embeds it.
 *   w9_records.signature_data      -> signature_data_encrypted (purpose tax,
 *                                     AAD bound to user_id).
 *   work_agreement_signatures
 *     .signature_data              -> signature_data_encrypted (purpose
 *                                     identity, AAD bound to signer_id).
 *   work_agreement_change_orders
 *     .proposer/decider_signature_data
 *                                  -> *_encrypted (purpose identity, AAD
 *                                     bound to agreement_id, known for both
 *                                     parties at write time).
 *   verify_identities.birth_year   -> birth_year_encrypted (purpose
 *                                     identity, AAD bound to user_id).
 *
 * Legacy plaintext columns stay dual-read until the plaintext sweeper
 * converts and nulls every row; a later checkpoint drops them after the
 * zero-plaintext proof. Serializers strip every storage form; the plate
 * and drawn signatures decrypt only on the owner/party read surfaces that
 * already showed them. Fail closed: a write that cannot encrypt throws,
 * it never falls back to plaintext.
 */
const { encryptValue, decryptValue } = require('../utils/encryptionKeyring');
const { blindIndex } = require('../utils/blindIndex');

const PLATE_CONTEXT = Object.freeze({
  purpose: 'background', table: 'delivery_vehicles', column: 'plate_encrypted',
});
const SIGNATURE_CONTEXTS = Object.freeze({
  w9: Object.freeze({ purpose: 'tax', table: 'w9_records', column: 'signature_data_encrypted' }),
  agreement: Object.freeze({ purpose: 'identity', table: 'work_agreement_signatures', column: 'signature_data_encrypted' }),
  proposer: Object.freeze({ purpose: 'identity', table: 'work_agreement_change_orders', column: 'proposer_signature_data_encrypted' }),
  decider: Object.freeze({ purpose: 'identity', table: 'work_agreement_change_orders', column: 'decider_signature_data_encrypted' }),
});
const BIRTH_YEAR_CONTEXT = Object.freeze({
  purpose: 'identity', table: 'verify_identities', column: 'birth_year_encrypted',
});

function normalizePlateInput(value) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed || null;
}

function plateLast4(value) {
  const alnum = String(value || '').replace(/[^a-zA-Z0-9]/g, '');
  return alnum ? alnum.slice(-4) : null;
}

/** Columns to persist for a new/updated plate. Throws if keys missing. */
function encryptPlate(ownerUserId, value, env = process.env) {
  const normalized = normalizePlateInput(value);
  if (!normalized) {
    return { plate_encrypted: null, plate_blind_index: null, plate_last4: null };
  }
  if (!ownerUserId) throw new Error('plate encryption requires the owner binding id (fail closed)');
  return {
    plate_encrypted: encryptValue(normalized, { ...PLATE_CONTEXT, rowId: ownerUserId }, env),
    plate_blind_index: blindIndex('vehicle-plate', 'identifier', normalized, env),
    plate_last4: plateLast4(normalized),
  };
}

function plateBlindIndex(value, env = process.env) {
  const normalized = normalizePlateInput(value);
  return normalized ? blindIndex('vehicle-plate', 'identifier', normalized, env) : null;
}

/** Decrypt for the vehicle owner read surface; legacy rows dual-read. */
function decryptPlate(row, env = process.env) {
  if (!row) return null;
  if (row.plate_encrypted) {
    return decryptValue(row.plate_encrypted, { ...PLATE_CONTEXT, rowId: row.owner_user_id }, env);
  }
  return normalizePlateInput(row.plate);
}

/**
 * The one vehicle serializer home: strips every plate storage form and
 * returns the decrypted plate only when the caller is the owner surface
 * (includePlate). Ops/fleet reads get plate_last4 at most.
 */
function serializeVehicle(row, { includePlate = false } = {}, env = process.env) {
  if (!row) return row;
  const { plate, plate_encrypted, plate_blind_index, ...rest } = row;
  return {
    ...rest,
    plate: includePlate ? decryptPlate(row, env) : null,
    plate_last4: row.plate_last4 || plateLast4(plate),
    plate_on_file: Boolean(plate_encrypted || normalizePlateInput(plate)),
  };
}

function encryptSignature(kind, bindingId, value, env = process.env) {
  const context = SIGNATURE_CONTEXTS[kind];
  if (!context) throw new Error(`unknown signature surface: ${kind}`);
  if (value === null || value === undefined || value === '') return null;
  if (!bindingId) throw new Error('signature encryption requires the binding id (fail closed)');
  return encryptValue(String(value), { ...context, rowId: bindingId }, env);
}

function decryptSignature(kind, bindingId, row, env = process.env) {
  const context = SIGNATURE_CONTEXTS[kind];
  if (!context || !row) return null;
  const encryptedColumn = context.column;
  const legacyColumn = encryptedColumn.replace(/_encrypted$/, '');
  if (row[encryptedColumn]) {
    return decryptValue(row[encryptedColumn], { ...context, rowId: bindingId }, env);
  }
  return row[legacyColumn] ?? null;
}

/** Strip signature storage forms from a change-order row for party reads. */
function serializeChangeOrder(row, env = process.env) {
  if (!row) return row;
  const {
    proposer_signature_data, proposer_signature_data_encrypted,
    decider_signature_data, decider_signature_data_encrypted, ...rest
  } = row;
  return {
    ...rest,
    proposer_signature_data: decryptSignature('proposer', row.agreement_id, row, env),
    decider_signature_data: decryptSignature('decider', row.agreement_id, row, env),
  };
}

function encryptBirthYear(userId, birthYear, env = process.env) {
  if (birthYear === null || birthYear === undefined) return null;
  const year = Number(birthYear);
  if (!Number.isInteger(year) || year < 1900 || year > 2100) {
    throw new Error('birth year is invalid (fail closed, never stored unvalidated)');
  }
  if (!userId) throw new Error('birth year encryption requires the user binding id (fail closed)');
  return encryptValue(String(year), { ...BIRTH_YEAR_CONTEXT, rowId: userId }, env);
}

function decryptBirthYear(row, env = process.env) {
  if (!row) return null;
  if (row.birth_year_encrypted) {
    return Number(decryptValue(row.birth_year_encrypted, { ...BIRTH_YEAR_CONTEXT, rowId: row.user_id }, env));
  }
  return row.birth_year ?? null;
}

module.exports = {
  PLATE_CONTEXT, SIGNATURE_CONTEXTS, BIRTH_YEAR_CONTEXT,
  normalizePlateInput, plateLast4, encryptPlate, plateBlindIndex,
  decryptPlate, serializeVehicle,
  encryptSignature, decryptSignature, serializeChangeOrder,
  encryptBirthYear, decryptBirthYear,
};

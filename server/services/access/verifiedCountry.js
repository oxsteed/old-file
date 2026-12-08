'use strict';

/**
 * Verified country inputs (D-1555). The registry resolves a person's
 * country from (1) the issuing country of their Didit-verified identity
 * document, then (2) their confirmed profile / service-area country.
 * This module records input (1) from the Didit decision payload.
 */

const logger = require('../../utils/logger');
const { normalizeCountry } = require('./countryRules');

/** The document issuing country from a Didit id_verification block. */
function documentCountryOf(idVerification) {
  const v = idVerification || {};
  return normalizeCountry(v.issuing_state || v.issuing_country || v.issuing_state_code || v.document_country || null);
}

async function recordDocumentCountry(db, { userId, sessionId = null, idVerification }) {
  const country = documentCountryOf(idVerification);
  if (!userId || !country) return null;
  try {
    await db.query('UPDATE users SET didit_document_country = $2 WHERE id = $1', [userId, country]);
    if (sessionId) {
      await db.query('UPDATE identity_verifications SET document_country = $2 WHERE didit_session_id = $1', [sessionId, country]);
    }
  } catch (err) {
    // Missing columns on a deployment that has not migrated yet: the
    // verification itself must still complete. Country access then falls
    // back to the confirmed profile country (or treats it as unknown).
    logger.warn('[access] could not record the identity document country', { error: err.message });
    return null;
  }
  require('./featureRegistry').invalidateUser(userId);
  return country;
}

module.exports = { documentCountryOf, recordDocumentCountry };

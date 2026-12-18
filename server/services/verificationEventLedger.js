'use strict';
/**
 * Encrypted verification event ledger (decision 2026-12-17/18).
 *
 * OxSteed keeps its own 5-year record of every verification event:
 * result, time, document type, document country, risk and consent.
 * The sensitive detail lives only as field-encrypted ciphertext
 * (purpose 'identity', registered in security/encryptedColumns.js for
 * rotation). There is structurally no column for a face template, a
 * document image, a document number, or a date of birth, and the
 * extractor below allowlists fields so a provider payload can never
 * smuggle one into the ciphertext either. Plain columns are the
 * operational minimum: who, which workflow tier, what result, when,
 * and when the record must be deleted (retain_until = event + 5 years).
 */
const crypto = require('crypto');
const { encrypt, decrypt } = require('../utils/encryption');

const RETENTION_YEARS = 5;
const RESULTS = Object.freeze([
  'pending', 'verified', 'declined', 'duplicate', 'expired',
  'abandoned', 'canceled', 'failed', 'in_review',
]);

function sessionHash(sessionId) {
  if (!sessionId) return null;
  return crypto.createHash('sha256').update(String(sessionId)).digest('hex');
}

function retainUntil(eventAt) {
  const at = eventAt instanceof Date ? eventAt : new Date(eventAt || Date.now());
  const until = new Date(at);
  until.setUTCFullYear(until.getUTCFullYear() + RETENTION_YEARS);
  return until;
}

function cleanString(value, max = 80) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function cleanCountry(value) {
  const country = cleanString(value, 8);
  return country && /^[A-Za-z]{2,3}$/.test(country) ? country.toUpperCase() : null;
}

function cleanScore(value) {
  const score = Number(value);
  return Number.isFinite(score) ? Math.round(score * 10000) / 10000 : null;
}

/**
 * Allowlisted detail from a Didit webhook decision. Anything not named
 * here (document number, DOB, names, images, face data) is dropped.
 */
function detailFromDecision(body = {}) {
  const decision = body.decision && typeof body.decision === 'object' ? body.decision : {};
  const idv = Array.isArray(decision.id_verifications) ? (decision.id_verifications[0] || {}) : {};
  const aml = Array.isArray(decision.aml_screenings) ? (decision.aml_screenings[0] || {})
    : (Array.isArray(decision.aml_checks) ? (decision.aml_checks[0] || {}) : {});
  const risk = decision.risk && typeof decision.risk === 'object' ? decision.risk : {};
  return {
    documentType: cleanString(idv.document_type),
    documentCountry: cleanCountry(
      idv.issuing_country || idv.document_country || idv.country_code || idv.issuing_state),
    riskLevel: cleanString(risk.level || decision.risk_level || aml.risk_level),
    riskScore: cleanScore(risk.score ?? decision.risk_score ?? aml.risk_score),
    amlStatus: cleanString(aml.status || decision.aml_status),
    // Consent is Always in the Didit console configuration; record what
    // the payload proves and say so plainly when it proves nothing.
    consentStatus: cleanString(
      decision.consent_status || body.consent_status
      || (decision.consent_given === true ? 'given' : null)) || 'provider_consent_always',
    consentAt: cleanString(decision.consent_at || body.consent_at, 40),
  };
}

function normalizeResult(raw) {
  const result = String(raw || '').trim().toLowerCase();
  if (result === 'approved') return 'verified';
  if (result === 'cancelled') return 'canceled';
  return RESULTS.includes(result) ? result : 'failed';
}

/**
 * Append one ledger event. Idempotent per (provider session, result):
 * a webhook redelivery or a mint retry records the event once.
 * `db` is a pool or a transaction client; callers that mint inside a
 * transaction pass their client so the ledger and the session commit
 * or roll back together.
 */
async function recordVerificationEvent(db, {
  userId, provider = 'didit', workflowTier = 'base', purpose = 'base',
  result, sessionId = null, detail = {}, pricing = null,
  providerCostMinor = null, eventAt = new Date(),
} = {}) {
  if (!userId) throw new Error('verification ledger event requires userId');
  const normalized = normalizeResult(result);
  const tier = workflowTier === 'money' ? 'money' : 'base';
  const at = eventAt instanceof Date ? eventAt : new Date(eventAt);
  const payload = {
    result: normalized,
    eventAt: at.toISOString(),
    workflowTier: tier,
    purpose: cleanString(purpose, 60) || 'base',
    documentType: cleanString(detail.documentType),
    documentCountry: cleanCountry(detail.documentCountry),
    riskLevel: cleanString(detail.riskLevel),
    riskScore: cleanScore(detail.riskScore),
    amlStatus: cleanString(detail.amlStatus),
    consentStatus: cleanString(detail.consentStatus) || 'provider_consent_always',
    consentAt: cleanString(detail.consentAt, 40),
    pricing: pricing && typeof pricing === 'object' ? {
      amountMinor: Number(pricing.amountMinor) || 0,
      creditAmountMinor: Number(pricing.creditAmountMinor) || 0,
      currency: cleanString(pricing.currency, 3) || 'USD',
      firstRequiredFree: Boolean(pricing.firstRequiredFree),
      bonusCreditAllowed: Boolean(pricing.bonusCreditAllowed),
    } : null,
    providerCostMinor: Number.isFinite(Number(providerCostMinor))
      ? Number(providerCostMinor) : null,
  };
  const ciphertext = encrypt(JSON.stringify(payload), {
    purpose: 'identity',
    table: 'verification_event_ledger',
    column: 'detail_ciphertext',
    rowId: userId,
  });
  const { rows } = await db.query(
    `INSERT INTO verification_event_ledger
       (user_id, provider, workflow_tier, purpose, result,
        provider_session_hash, detail_ciphertext, event_at, retain_until)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (provider, provider_session_hash, result)
       WHERE provider_session_hash IS NOT NULL
       DO NOTHING
     RETURNING id`,
    [userId, provider, tier, payload.purpose, normalized,
      sessionHash(sessionId), ciphertext, at.toISOString(),
      retainUntil(at).toISOString()],
  );
  return { recorded: rows.length > 0, id: rows[0]?.id || null, result: normalized, workflowTier: tier };
}

/** Decrypt one ledger row's detail (admin/compliance read path). */
function readEventDetail(row) {
  if (!row?.detail_ciphertext) return null;
  return JSON.parse(decrypt(row.detail_ciphertext, {
    purpose: 'identity',
    table: 'verification_event_ledger',
    column: 'detail_ciphertext',
    rowId: row.user_id,
  }));
}

module.exports = {
  RETENTION_YEARS,
  RESULTS,
  sessionHash,
  retainUntil,
  detailFromDecision,
  normalizeResult,
  recordVerificationEvent,
  readEventDetail,
};

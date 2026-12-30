'use strict';

const crypto = require('node:crypto');
const { normalizeBusinessHubCurrency, businessHubCurrencyMinorUnits } = require('./businessHubCurrency');
const { encryptValue, decryptValue, validateKeyringOrThrow } = require('./encryptionKeyring');

const MAX_RECEIPTS = 1000;
const MAX_MAJOR = 9999999999n;
const MAX_MINOR = 9999999999990n;

function reviewError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function requiredReviewVersion(body) {
  if (!Object.hasOwn(body ?? {}, 'expectedPaymentVersion')) {
    throw reviewError(409, 'invoice_review_required', 'Reload the invoice and review its payment proof before proceeding.');
  }
  if (typeof body.expectedPaymentVersion !== 'string' || !/^\d{1,19}\.\d{1,10}$/.test(body.expectedPaymentVersion)) {
    throw reviewError(400, 'invoice_review_invalid', 'Invalid invoice review version.');
  }
  return body.expectedPaymentVersion;
}

function assertReviewVersion(body, row) {
  if (requiredReviewVersion(body) !== row.payment_review_version) {
    throw reviewError(409, 'invoice_review_changed', 'The invoice changed. Reload before retrying.');
  }
}

// Parse without floating-point rounding. The existing NUMERIC(12,2) invoice
// writer cannot represent a third fractional digit, even in a 3-decimal
// currency. Reject rather than changing the requested amount.
function exactInvoiceMinor(value, digits) {
  if (!Number.isInteger(digits) || digits < 0 || digits > 3 ||
      (typeof value !== 'string' && typeof value !== 'number')) return null;
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match || BigInt(match[1]) > MAX_MAJOR) return null;
  const hundredths = BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0'));
  const scaled = hundredths * (10n ** BigInt(digits));
  return scaled % 100n === 0n ? scaled / 100n : null;
}

function balanceOf(row) {
  const currency = normalizeBusinessHubCurrency(row.currency_code);
  const digits = businessHubCurrencyMinorUnits(row.currency_code);
  const total = exactInvoiceMinor(row.total, digits);
  const prior = exactInvoiceMinor(row.amount_paid, digits);
  if (!currency || total == null || prior == null || total <= prior || prior < 0n) {
    throw reviewError(409, 'invoice_not_payable', 'The exact invoice balance is unavailable or fully paid.');
  }
  return { currency, digits, total, prior };
}

function requestedAmount(body, balance) {
  const amount = exactInvoiceMinor(body?.amount, balance.digits);
  if (amount == null || amount <= 0n || amount > balance.total - balance.prior) {
    throw reviewError(400, 'invoice_payment_amount_invalid', 'Enter a positive, exact payment amount no greater than the remaining balance.');
  }
  return amount;
}

function storedMinor(value) {
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d{1,13}$/.test(String(value))) return null;
  const n = BigInt(value);
  return n <= MAX_MINOR ? n : null;
}

function canonicalProofReference(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 200) {
    throw reviewError(400, 'invoice_payment_proof_required', 'Payment proof reference is required (at most 200 characters).');
  }
  return value.trim();
}

// Evidence references are user-entered, not provider IDs. Case and Unicode
// presentation variations do not create fresh spendable evidence. This errs
// toward refusing an ambiguous duplicate; it is NOT a bank verification.
function evidenceKey(value) {
  const key = canonicalProofReference(value).normalize('NFKC').replace(/\s+/gu, '').toUpperCase();
  if (!key || key.length > 200) {
    throw reviewError(400, 'invoice_payment_proof_required', 'Invalid payment proof reference.');
  }
  return key;
}

// Internal immutable review identity, never a public bearer token.
function newPaymentProofBindingId() { return crypto.randomUUID(); }

function referenceContext(row) {
  return { purpose: 'payout', table: 'business_invoice_payment_proof_uses',
    column: 'proof_ref_encrypted', rowId: [row.id, row.business_id, row.invoice_id, row.proof_binding_id].join(':') };
}

function historyError() {
  return reviewError(409, 'invoice_history_unverified', 'Prior invoice payment evidence must be reconciled before recording another payment.');
}
function evidenceUnavailable() {
  return reviewError(503, 'invoice_payment_evidence_unavailable', 'Payment evidence cannot be verified. No payment was recorded.');
}

// Caller holds the exact scoped invoice row lock. Verify continuous manual
// receipts rather than inventing historical amounts or trusting mutable
// audit JSON. Every consumed reference is compared after authenticated
// decryption with its original bound context, including retired DEKs.
async function assertUnusedProof(client, invoice, balance, reference) {
  try { validateKeyringOrThrow(); } catch (_) { throw evidenceUnavailable(); }
  const { rows } = await client.query(
    `SELECT * FROM business_invoice_payment_proof_uses
      WHERE invoice_id = $1 ORDER BY previous_paid_minor, id LIMIT $2`,
    [invoice.id, MAX_RECEIPTS + 1]);
  if (!Array.isArray(rows) || rows.length >= MAX_RECEIPTS) throw historyError();
  if (!rows.length) {
    if (balance.prior !== 0n || invoice.mark_paid_confirmed_at || invoice.mark_paid_confirmed_by) throw historyError();
    // A historically corrected-to-zero invoice must not masquerade as a fresh
    // balance. The existing immutable financial source observations must
    // attest zero throughout; absent/legacy ambiguous evidence fails closed.
    const { rows: [history] } = await client.query(
      `SELECT COUNT(*)::int AS count,
              COUNT(*) FILTER (WHERE operation = 'insert')::int AS insert_count,
              COALESCE(BOOL_AND(operation IN ('insert','update') AND COALESCE(scope_id = $2, FALSE) AND CASE
                WHEN source->>'amount_paid' ~ '^[0-9]+(\\.[0-9]+)?$'
                THEN (source->>'amount_paid')::numeric = 0 ELSE FALSE END), FALSE) AS only_zero
         FROM settlement_source_history
        WHERE source_kind = 'business_invoice' AND source_id = $1`,
      [String(invoice.id), String(invoice.business_id)]);
    if (!history?.count || history.insert_count !== 1 || history.only_zero !== true) throw historyError();
  }
  let running = 0n;
  const presented = evidenceKey(reference);
  let duplicate = false;
  const reviewed = new Set();
  for (const prior of rows) {
    const previous = storedMinor(prior.previous_paid_minor);
    const amount = storedMinor(prior.amount_minor);
    const total = storedMinor(prior.total_minor);
    if (String(prior.invoice_id) !== String(invoice.id) || String(prior.business_id) !== String(invoice.business_id) ||
        prior.currency_code !== balance.currency || prior.currency_minor_units !== balance.digits ||
        previous !== running || amount == null || amount <= 0n || total !== balance.total ||
        running + amount > balance.total || String(prior.maker_user_id).toLowerCase() === String(prior.checker_user_id).toLowerCase() ||
        !prior.maker_user_id || !prior.checker_user_id || reviewed.has(prior.review_version) ||
        !/^\d{1,19}\.\d{1,10}$/.test(prior.review_version || '')) throw historyError();
    reviewed.add(prior.review_version);
    running += amount;
    try {
      if (typeof prior.proof_ref_encrypted !== 'string' || !prior.proof_ref_encrypted.startsWith('v2.')) throw Error();
      // Always authenticate every prior receipt, even after finding a duplicate.
      const used = evidenceKey(decryptValue(prior.proof_ref_encrypted, referenceContext(prior)));
      if (used === presented) duplicate = true;
    } catch (_) { throw evidenceUnavailable(); }
  }
  if (running !== balance.prior) throw historyError();
  if (duplicate) throw reviewError(409, 'invoice_proof_already_used', 'This payment proof has already been recorded on this invoice.');
}

function requireBoundProof(invoice, balance, amount) {
  if (typeof invoice.payment_proof_binding_id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(invoice.payment_proof_binding_id) ||storedMinor(invoice.payment_proof_amount_minor) !== amount ||
      storedMinor(invoice.payment_proof_total_minor) !== balance.total ||
      storedMinor(invoice.payment_proof_previous_paid_minor) !== balance.prior ||
      invoice.payment_proof_currency_code !== balance.currency ||
      invoice.payment_proof_currency_minor_units !== balance.digits) {
    throw reviewError(409, 'invoice_payment_proof_changed', 'The amount or balance differs from the submitted proof. Submit and review fresh evidence.');
  }
}

async function appendProofUse(client, invoice, balance, amount, checker) {
  const id = crypto.randomUUID();
  let encrypted;
  try {
    encrypted = encryptValue(canonicalProofReference(invoice.payment_proof_reference), referenceContext({
      id, business_id: invoice.business_id, invoice_id: invoice.id, proof_binding_id: invoice.payment_proof_binding_id,
    }));
  } catch (_) { throw evidenceUnavailable(); }
  await client.query(
    `INSERT INTO business_invoice_payment_proof_uses
        (id,business_id,invoice_id,proof_binding_id,review_version,proof_ref_encrypted,currency_code,
         currency_minor_units,total_minor,previous_paid_minor,amount_minor,maker_user_id,checker_user_id)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [id, invoice.business_id, invoice.id, invoice.payment_proof_binding_id, invoice.payment_review_version, encrypted, balance.currency,
      balance.digits, String(balance.total), String(balance.prior), String(amount), invoice.payment_proof_submitted_by, checker]);
  return id;
}

function majorFromMinor(minor, digits) {
  // All values have already proved exact at the legacy 2-decimal boundary.
  const hundredths = minor * 100n / (10n ** BigInt(digits));
  return String(hundredths / 100n) + '.' + String(hundredths % 100n).padStart(2, '0');
}

module.exports = {
  reviewError, requiredReviewVersion, assertReviewVersion, exactInvoiceMinor, balanceOf, requestedAmount,
  canonicalProofReference, newPaymentProofBindingId, assertUnusedProof, requireBoundProof, appendProofUse, majorFromMinor,
};

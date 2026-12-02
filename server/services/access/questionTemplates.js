'use strict';

/**
 * Group 17 slice 4 (Request information, D-1044; 866 Question
 * templates): the pre-written questions a reviewer can pick when asking
 * an applicant for more information.
 *
 * The registry owns only the key and its capability scope. The title and
 * body live in the locale catalogs
 * (progressiveAccess.questionTemplates.<key>.title/.body), so the picker
 * shows them in the reviewer's language; the client sends the final
 * text plus the key, and the server validates the key against the
 * case's capability. The stored question is exactly what the reviewer
 * sent, never a server-side re-render.
 */

const TEMPLATES = Object.freeze([
  { key: 'missing_document', capabilities: null },
  { key: 'clarify_answer', capabilities: null },
  { key: 'identity_proof', capabilities: null },
  { key: 'business_details', capabilities: ['business.own', 'restaurant.own'] },
  { key: 'payout_setup', capabilities: ['helper.offer_services'] },
  { key: 'reports_scope', capabilities: ['investor.reporting'] },
  { key: 'franchise_territory', capabilities: ['franchise.operate'] },
  // Free text: no prefill, no template recorded on the round.
  { key: 'custom', capabilities: null },
]);

function listFor(capability) {
  return TEMPLATES
    .filter((t) => !t.capabilities || t.capabilities.includes(capability))
    .map((t) => ({ key: t.key }));
}

function isValid(key, capability) {
  if (key == null) return true;
  const t = TEMPLATES.find((row) => row.key === key);
  if (!t) return false;
  return !t.capabilities || t.capabilities.includes(capability);
}

module.exports = { TEMPLATES, listFor, isValid };

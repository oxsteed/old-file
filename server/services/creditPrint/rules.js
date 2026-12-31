'use strict';

const { AppError } = require('../../middleware/errorHandler');
const { timingSafeEqual, createHash } = require('node:crypto');
const verify = require('../verifyCrypto');

function requireThat(ok, code = 'not_available', status = 409) {
  if (!ok) throw new AppError('Printed Credit operation unavailable', status, 'credit_print_' + code);
}
function uuid(id) {
  requireThat(typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id), 'reference', 400);
  return id;
}
function enabled() {
  return process.env.OXSTEED_PRINT_CREDIT_ENABLED === 'true';
}
function terminals() {
  const rows = JSON.parse(process.env.OXSTEED_PRINT_TERMINALS || '[]');
  requireThat(Array.isArray(rows) && rows.every(t => t && typeof t.id === 'string'
    && /^[a-zA-Z0-9_-]{1,48}$/.test(t.id) && uuid(t.participantId) && uuid(t.cashierId)
    && typeof t.name === 'string' && t.name.trim() && t.name.length <= 80 && !/[\p{C}]/u.test(t.name)
    && (!t.padHash || /^[a-f0-9]{64}$/.test(t.padHash))), 'configuration', 503);
  const pads = rows.map(t => t.padHash).filter(Boolean);
  requireThat(new Set(rows.map(t => t.id)).size === rows.length
    && new Set(pads).size === pads.length, 'configuration', 503);
  return rows;
}
function terminalFor(id, cashier) {
  const device = terminals().find(t => t.id === id && t.cashierId === cashier);
  requireThat(device, 'terminal', 403);
  return device;
}
function padFor(token) {
  requireThat(typeof token === 'string' && /^[A-Za-z0-9_-]{43,128}$/.test(token), 'terminal', 403);
  const digest = createHash('sha256').update(token).digest();
  const device = terminals().find(t => t.padHash && timingSafeEqual(Buffer.from(t.padHash, 'hex'), digest));
  requireThat(device, 'terminal', 403);
  return device;
}
function amount(n, currency) {
  requireThat(Number.isSafeInteger(n) && n > 0 && n <= 2147483647 &&
    ['HTG','USD'].includes(currency), 'amount', 400);
  return n;
}
function signEdition(e) {
  return verify.signCredential({iss:'oxsteed-credit', purpose:'printed-payment-v1',
    ref:e.id, version:e.version, exp:new Date(e.expires_at).toISOString()});
}
function decodeEdition(token) {
  requireThat(typeof token === 'string' && token.length <= 1024, 'card', 400);
  const result = verify.verifyCredentialToken(token);
  const p = result.payload;
  requireThat(result.valid && p?.iss === 'oxsteed-credit' && p.purpose === 'printed-payment-v1'
    && Number.isInteger(p.version) && p.version > 0 && Date.parse(p.exp) > Date.now(), 'card');
  uuid(p.ref);
  return p;
}
function canSpend(e, claims) {
  requireThat(e.state === 'active' && new Date(e.expires_at).getTime() > Date.now()
    && (!claims || (claims.ref === e.id && claims.version === e.version
    && Date.parse(claims.exp) === new Date(e.expires_at).getTime())), 'card');
}
function sameSale(s, input, terminal) {
  requireThat(s.terminal_id === terminal.id && s.cashier_id === terminal.cashierId &&
    s.participant_id === terminal.participantId && s.merchant_name === terminal.name, 'terminal', 403);
  requireThat(s.id === input.id && s.edition_id === input.editionId &&
    Number(s.amount_minor) === input.amountMinor && s.currency_code === input.currencyCode
    && s.merchant_name === input.merchant, 'changed');
}
function receipt(s) {
  const overdue = ['photo','confirm'].includes(s.state) && new Date(s.expires_at).getTime() <= Date.now();
  return { id:s.id, editionId:s.edition_id, state:overdue ? 'expired' : (s.hold_id && s.state==='confirm' ? 'reserved' : s.state),
    terminal:s.terminal_id, merchant:s.merchant_name, currencyCode:s.currency_code,
    amountMinor:Number(s.amount_minor), last4:s.last4, createdAt:s.created_at,
    expiresAt:s.expires_at, paidAt:s.paid_at, refundedAt:s.refunded_at,
    transactionId:s.purchase_id, refundId:s.refund_id };
}
module.exports = { requireThat, uuid, enabled, terminals, terminalFor, padFor, amount,
  signEdition, decodeEdition, canSpend, sameSale, receipt };

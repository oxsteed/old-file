'use strict';

const { AppError } = require('../../middleware/errorHandler');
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
async function terminals(db) { return require('./terminalRegistry').terminals(db); }
async function terminalFor(db,id,cashier) { return require('./terminalRegistry').terminalFor(db,id,cashier); }
async function padFor(db,token,options) { return require('./terminalRegistry').padFor(db,token,options); }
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
  let state=overdue?'expired':s.state;
  if(s.state==='confirm'&&s.hold_id) {
    if(s.hold_status==='released') state='cancelled';
    else if(s.hold_status==='expired'||(s.hold_status==='active'&&(new Date(s.hold_expires_at).getTime()<=Date.now()||overdue))) state='expired';
    else if(s.hold_status==='active'&&new Date(s.hold_expires_at).getTime()>Date.now()) state='reserved';
    else state='reconciliation_required';
  }
  return { id:s.id, editionId:s.edition_id, state,
    terminal:s.terminal_id, merchant:s.merchant_name, currencyCode:s.currency_code,
    amountMinor:Number(s.amount_minor), last4:s.last4, createdAt:s.created_at,
    expiresAt:s.expires_at, paidAt:s.paid_at, refundedAt:s.refunded_at,
    transactionId:s.purchase_id, refundId:s.refund_id };
}
module.exports = { requireThat, uuid, enabled, terminals, terminalFor, padFor, amount,
  signEdition, decodeEdition, canSpend, sameSale, receipt };

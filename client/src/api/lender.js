import api from './axios';

export function listLenderRaises() {
  return api.get('/lender/raises').then((r) => r.data);
}

export function getLenderRaise(id) {
  return api.get(`/lender/raises/${id}`).then((r) => r.data);
}

export function previewLenderReturn(id, body) {
  return api.post(`/lender/raises/${id}/preview-return`, body).then((r) => r.data);
}

export function fundLenderRaise(id, body, idempotencyKey) {
  return api.post(`/lender/raises/${id}/fund`, body, {
    headers: { 'Idempotency-Key': idempotencyKey },
  }).then((r) => r.data);
}

export function getLenderDashboard() {
  return api.get('/lender/dashboard').then((r) => r.data);
}

export function requestLenderWithdrawal(body, idempotencyKey) {
  return api.post('/lender/withdrawals', body, {
    headers: { 'Idempotency-Key': idempotencyKey },
  }).then((r) => r.data);
}

// #41 (D-1575): the server pins the agreement; the client signs exactly
// the version and document hash it was given.
export function getLenderAgreement() {
  return api.get('/lender/agreement').then((r) => r.data);
}

export function signLenderAgreement({ agreementVersion, documentHash }) {
  return api.post('/lender/agreement', { agreementVersion, documentHash }).then((r) => r.data);
}

export function linkLenderBank(body) {
  return api.post('/lender/bank', body).then((r) => r.data);
}

export function startLenderBankSession() {
  return api.post('/lender/bank/session').then((r) => r.data);
}

export function completeLenderBankSession(sessionId) {
  return api.post('/lender/bank/complete', { sessionId }).then((r) => r.data);
}

export function getLenderTaxStatement(year) {
  return api.get(`/lender/tax-statements/${year}`).then((r) => r.data);
}

export function submitLenderProof(commitmentId, formData) {
  return api.post(`/lender/commitments/${commitmentId}/proof`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then((r) => r.data);
}
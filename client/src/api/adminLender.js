import api from './axios';

export async function fetchLenderOversight() {
  const { data } = await api.get('/admin/lender/oversight');
  return data;
}

export async function proposeLenderInvite(email) {
  const { data } = await api.post('/admin/lender/invites', { email });
  return data;
}

export async function approveLenderInviteSend(invitationId) {
  const { data } = await api.post(`/admin/lender/invites/${invitationId}/approve-send`);
  return data;
}

export async function approveLenderRaiseOpen(raiseId, stage) {
  const { data } = await api.post(`/admin/lender/raises/${raiseId}/approve-open`, { stage });
  return data;
}

export async function confirmLenderProofFunding(commitmentId, stage) {
  const { data } = await api.post(`/admin/lender/commitments/${commitmentId}/confirm-proof`, { stage });
  return data;
}

export async function approveLenderPayoutRelease(releaseId, stage) {
  const { data } = await api.post(`/admin/lender/payout-releases/${releaseId}/approve`, { stage });
  return data;
}

export async function approveLenderWithdrawal(withdrawalId, stage) {
  const { data } = await api.post(`/admin/lender/withdrawals/${withdrawalId}/approve`, { stage });
  return data;
}

export async function createLenderRaise(body) {
  const { data } = await api.post('/admin/lender/raises', body);
  return data;
}

export async function submitLenderRaiseOpen(raiseId) {
  const { data } = await api.post(`/admin/lender/raises/${raiseId}/submit-open`);
  return data;
}

export async function closeLenderRaise(raiseId) {
  const { data } = await api.post(`/admin/lender/raises/${raiseId}/close`);
  return data;
}

export async function queueLenderPayoutRelease(scheduledPayoutId) {
  const { data } = await api.post(`/admin/lender/payouts/${scheduledPayoutId}/queue-release`);
  return data;
}
export async function fetchLenderDirectory() {
  const { data } = await api.get('/admin/lender/lenders');
  if(!Array.isArray(data?.lenders))throw Error('Lender directory unavailable');
  return data.lenders;
}

export async function fetchLenderAudit() {
  const { data } = await api.get('/admin/lender/audit');
  if(!Array.isArray(data?.events))throw Error('Lender audit unavailable');
  return data.events;
}

// #45 (D-1576): open payout sweep failures, so nothing due goes unseen.
export async function fetchLenderPayoutSweepFailures() {
  const { data } = await api.get('/admin/lender/payout-sweep-failures');
  return data;
}

export async function revokeLenderInvite(invitationId) {
  const { data } = await api.post(`/admin/lender/invites/${invitationId}/revoke`);
  return data;
}

export async function rejectLenderProof(commitmentId, reason) {
  const { data } = await api.post(`/admin/lender/commitments/${commitmentId}/reject-proof`, { reason });
  return data;
}

export async function rejectLenderPayoutRelease(releaseId, reason) {
  const { data } = await api.post(`/admin/lender/payout-releases/${releaseId}/reject`, { reason });
  return data;
}

export async function rejectLenderWithdrawal(withdrawalId, reason) {
  const { data } = await api.post(`/admin/lender/withdrawals/${withdrawalId}/reject`, { reason });
  return data;
}

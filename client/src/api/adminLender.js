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
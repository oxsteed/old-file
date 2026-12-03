// Pure view-model helpers for the Lender oversight page (no React, so node --test can import it).

export const QUEUE_TYPES = ['invite', 'raiseOpen', 'proof', 'duePayout', 'payout', 'withdrawal'];

const same = (a, b) => a != null && b != null && String(a) === String(b);

/** Who may act on a two-person item, and at which stage. */
export function approvalState({ userId, makerIds = [], firstApproverId = null, secondStageAllowed = true }) {
  const isMaker = makerIds.some((id) => same(id, userId));
  const isFirst = same(firstApproverId, userId);
  if (!firstApproverId) {
    return { stage: 'first', canApprove: !isMaker, canReject: !isMaker, blockedReason: isMaker ? 'maker' : null };
  }
  const blocked = isMaker || isFirst;
  return {
    stage: secondStageAllowed ? 'second' : 'first',
    canApprove: !blocked,
    canReject: !blocked,
    blockedReason: blocked ? (isFirst ? 'firstApprover' : 'maker') : null,
  };
}

export function buildQueueItems(snapshot, userId, now = Date.now()) {
  const s = snapshot || {};
  const items = [];

  for (const r of s.inviteQueue || []) {
    const st = approvalState({ userId, makerIds: [r.created_by] });
    items.push({
      key: `invite-${r.id}`, type: 'invite', id: r.id, entityType: 'lender_invitation', raw: r,
      title: r.email, makerName: r.created_by_name || null, amountCents: null, expiresAt: r.expires_at,
      steps: [{ done: true, who: r.created_by_name || r.created_by, you: same(r.created_by, userId) }, { done: false }],
      ...st, stage: 'send', rejectable: false, revocable: true,
    });
  }
  for (const r of s.raiseOpenQueue || []) {
    const maker = r.open_requested_by || r.created_by;
    const st = approvalState({ userId, makerIds: [maker], firstApproverId: r.open_first_approved_by });
    items.push({
      key: `raiseOpen-${r.id}`, type: 'raiseOpen', id: r.id, entityType: 'lender_raise', raw: r,
      title: r.title, makerName: r.requested_by_name || null, amountCents: Number(r.goal_cents),
      steps: stepsFor(r.first_approver_name || r.open_first_approved_by, r.open_first_approved_by, userId), ...st, rejectable: false,
    });
  }
  for (const r of s.proofFundingQueue || []) {
    const st = approvalState({ userId, makerIds: [r.lender_user_id], firstApproverId: r.proof_first_confirmed_by });
    items.push({
      key: `proof-${r.id}`, type: 'proof', id: r.id, entityType: 'lender_commitment', raw: r,
      title: r.id, lenderName: r.lender_name || r.lender_email || null, amountCents: Number(r.amount_cents),
      steps: stepsFor(r.first_approver_name || r.proof_first_confirmed_by, r.proof_first_confirmed_by, userId), ...st, rejectable: true,
    });
  }
  for (const r of s.duePayoutQueue || []) {
    items.push({
      key: `due-${r.id}`, type: 'duePayout', id: r.id, entityType: 'lender_scheduled_payout', raw: r,
      title: r.raise_title, lenderName: r.lender_name || null, amountCents: Number(r.amount_cents), dueDate: r.due_date,
      overdue: new Date(r.due_date).getTime() < now - 86400000, steps: null, stage: 'queue',
      canApprove: !same(r.lender_user_id, userId), canReject: false, blockedReason: same(r.lender_user_id, userId) ? 'maker' : null, rejectable: false,
    });
  }
  for (const r of s.payoutQueue || []) {
    const st = approvalState({ userId, makerIds: [r.requested_by, r.lender_user_id], firstApproverId: r.first_approved_by });
    items.push({
      key: `payout-${r.id}`, type: 'payout', id: r.id, entityType: 'lender_payout_release', raw: r,
      title: r.raise_title, lenderName: r.lender_name || null, amountCents: Number(r.amount_cents), dueDate: r.due_date,
      makerName: r.requested_by_name || null,
      steps: stepsFor(r.first_approver_name || r.first_approved_by, r.first_approved_by, userId), ...st, rejectable: true,
    });
  }
  for (const r of s.withdrawalQueue || []) {
    const st = approvalState({ userId, makerIds: [r.lender_user_id], firstApproverId: r.first_approved_by });
    const noticeActive = new Date(r.earliest_release_at).getTime() > now;
    items.push({
      key: `withdrawal-${r.id}`, type: 'withdrawal', id: r.id, entityType: 'lender_withdrawal', raw: r,
      title: r.id, lenderName: r.lender_name || null, amountCents: Number(r.amount_cents), noticeActive,
      earliestReleaseAt: r.earliest_release_at,
      steps: stepsFor(r.first_approver_name || r.first_approved_by, r.first_approved_by, userId), ...st,
      canApprove: st.canApprove && !noticeActive, rejectable: true,
    });
  }
  return items;
}

function stepsFor(who, firstId, userId) {
  return [{ done: !!firstId, who: firstId ? who : null, you: same(firstId, userId) }, { done: false }];
}

export function computeKpis(snapshot, items) {
  const rows = (snapshot && snapshot.raiseSummary) || [];
  const live = rows.filter((r) => ['open', 'fully_funded'].includes(r.status));
  const sum = (key, list = rows) => list.reduce((n, r) => n + Number(r[key] || 0), 0);
  const funded = sum('funded_cents');
  const goal = sum('goal_cents', live);
  const fundedLive = sum('funded_cents', live);
  const counts = (snapshot && snapshot.lenderCounts) || {};
  return {
    fundedCents: funded,
    reservedCents: sum('reserved_cents'),
    goalCents: goal,
    fundedPct: goal > 0 ? Math.round((fundedLive / goal) * 100) : 0,
    liveRaises: sum('count', live),
    pending: items.length,
    overdue: items.filter((i) => i.type === 'duePayout').length,
    waitingSecond: items.filter((i) => i.steps && i.steps[0]?.done && i.stage === 'second').length,
    noticeActive: items.filter((i) => i.type === 'withdrawal' && i.noticeActive).length,
    activeLenders: Number(counts.active || 0),
    lenderTotal: Number(counts.total || 0),
    lenderPending: Number(counts.pending || 0),
    lenderSuspended: Number(counts.suspended || 0),
  };
}

export function filterLenders(lenders, { status = 'all', query = '' } = {}) {
  const q = query.trim().toLowerCase();
  return (lenders || []).filter((l) => (status === 'all' || l.status === status)
    && (!q || `${l.name || ''} ${l.email || ''}`.toLowerCase().includes(q)));
}

export function diditLabel(l) {
  if (l.didit_status === 'verified') return 'verified';
  if (l.didit_enforcement_required) return 'required';
  return l.didit_status || 'pending';
}

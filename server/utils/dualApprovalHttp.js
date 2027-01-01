'use strict';

/**
 * Shared HTTP mapping for the dual-approval gate (ADM-016).
 *
 * When a money movement is queued for second-admin approval, the initiating
 * endpoint returns 202 with the pending approval. Replays of the same
 * idempotency key return the existing approval: pending -> 202 again,
 * executed -> 200 with the stored execution result, terminal rejected ->
 * 409 so the client cannot mistake a dead request for a live one.
 */

function refundBreakdownOf(approval) {
  // Fix12 C: a queued refund's amountCents is the total value
  // returned (cash plus bonus restored at par); without the
  // breakdown the maker/checker surface cannot tell the cash leg
  // from the bonus share. The pins already ride the approval
  // payload; surface them verbatim, never relabel cash as total.
  let payload = approval?.payload;
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload); } catch { payload = null; }
  }
  if (!payload || typeof payload !== 'object') return {};
  const breakdown = {};
  for (const field of ['cashAmountCents', 'bonusShareMinor', 'totalApprovalCents']) {
    const value = Number(payload[field]);
    if (payload[field] != null && Number.isSafeInteger(value) && value >= 0) {
      breakdown[field] = value;
    }
  }
  return breakdown;
}

function timedFundingEvidence(approval){
 if(approval?.movement_type!=='restaurant_credit_funding_verify')return {};
 let p=approval.payload;if(typeof p==='string')try{p=JSON.parse(p);}catch{return {};}
 if(!p?.fundingQuoteId)return {};
 const submissionId=String(p.submissionId||''),quoteId=String(p.fundingQuoteId),fee=Number(p.feeCents),net=Number(p.issuableCents);
 if(!/^\d+$/.test(submissionId)||!/^[a-f0-9-]{36}$/i.test(quoteId)||!Number.isSafeInteger(fee)||fee<0||!Number.isSafeInteger(net)||net<=0||fee+net!==Number(approval.amount_cents)||typeof p.reviewedTransferAt!=='string'||!Number.isFinite(Date.parse(p.reviewedTransferAt)))return {fundingQuoteReviewRequired:true};
 return {fundingQuoteReviewRequired:true,fundingQuoteEvidence:{submissionId,quoteId,feeCents:fee,issuableCents:net,reviewedTransferAt:p.reviewedTransferAt}};
}
function sanitizeApproval(approval) {
  if (!approval) return null;
  return {
    ...refundBreakdownOf(approval),
    ...timedFundingEvidence(approval),
    id: approval.id,
    movementType: approval.movement_type,
    referenceKey: approval.reference_key,
    amountCents: Number(approval.amount_cents),
    currencyCode: approval.currency_code,
    status: approval.status,
    requestedBy: approval.requested_by,
    requestedAt: approval.requested_at,
    decidedBy: approval.decided_by || null,
    decidedAt: approval.decided_at || null,
    executedAt: approval.executed_at || null,
    resolvedSubject: approval.resolvedSubject || null,
    subjectStatus: approval.subjectStatus || null,
    movementReason: approval.movementReason || null,
  };
}

function sendMoneyMovementGateResult(res, gate) {
  const approval = gate.approval;
  const summary = sanitizeApproval(approval);
  if (approval.status === 'executed') {
    let result = approval.result;
    if (typeof result === 'string') {
      try { result = JSON.parse(result); } catch { result = null; }
    }
    return res.status(200).json({
      replay: true,
      approval: summary,
      result: result || null,
    });
  }
  if (approval.status !== 'pending') {
    return res.status(409).json({
      error: `This money movement was already ${approval.status}. Queue a new request instead of reusing the idempotency key.`,
      code: 'money_movement_terminal_replay',
      approval: summary,
      replayed: true,
    });
  }
  return res.status(202).json({
    message: 'Money movement queued for second-admin approval (dual approval). No funds have moved.',
    code: 'money_movement_pending_approval',
    replay: Boolean(gate.replay),
    approval: summary,
  });
}

module.exports = { sendMoneyMovementGateResult, sanitizeApproval };

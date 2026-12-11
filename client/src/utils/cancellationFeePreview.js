/**
 * cancellationFeePreview.js
 *
 * G1-C2: the customer-facing cancellation-fee preview, mirroring the
 * server's timing tiers exactly (server/services/jobCancellationService.js).
 *
 * Server rule: the fee cap is min(round(bid.amount * 0.1), 10000) cents on
 * the accepted bid amount (bid.amount is dollars), charged only for
 * OxSteed payments, tiered by hours to the scheduled start: 0% at 3+
 * days (or no scheduled date), 50% at 24-72h, 100% under 24h (including
 * past the start). The old client preview was flat (10% of budget_max,
 * capped at $100, "always applies") and showed a fee the server does
 * not charge. This helper reproduces the server arithmetic so the
 * preview is what the server will actually charge; it never changes
 * server charging logic.
 *
 * NOTE (observed while mirroring, for the coordinator): the server cap
 * multiplies bid.amount in dollars by 0.1 and stores the result as
 * cents, so the charged fee is ~100x smaller than the documented
 * "10% of bid, capped at $100" intent (a $400 bid caps at 40 cents,
 * not $40). Fixing that is a server money-logic change and is out of
 * this slice's scope; the preview mirrors the server as it charges
 * today.
 */

/**
 * @param {Object} opts
 * @param {number|string} opts.bidAmountDollars - accepted bid amount in dollars
 *   (falls back to the job budget_max when no bid is present, as before)
 * @param {string|Date|null} opts.scheduledDate - job scheduled start
 * @param {string} opts.paymentMethod - bid payment_method ('oxsteed' charges)
 * @param {number} [opts.nowMs] - override for "now" (tests); defaults to Date.now()
 * @returns {{ feeCents: number, feePercentage: number, hours: number|null }}
 */
export function cancellationFeePreview({ bidAmountDollars, scheduledDate, paymentMethod, nowMs }) {
  const isOxsteed = paymentMethod === 'oxsteed';
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const hours = scheduledDate ? (new Date(scheduledDate).getTime() - now) / (1000 * 60 * 60) : null;

  // Same tier boundaries as the server: null (no date) or 3+ days -> 0%.
  let feePercentage = 0;
  if (hours !== null && hours < 72) {
    feePercentage = hours >= 24 ? 50 : 100;
  }

  // Same cap arithmetic as the server: min(round(bid dollars * 0.1), 10000).
  const feeCapCents = Math.min(Math.round(Number(bidAmountDollars || 0) * 0.1), 10000);
  const feeCents = isOxsteed ? Math.round((feeCapCents * feePercentage) / 100) : 0;
  return { feeCents, feePercentage, hours };
}

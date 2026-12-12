/**
 * cancellationFeePreview.js
 *
 * The customer-facing cancellation-fee preview, mirroring the server
 * schedule exactly (server/services/cancellationFeeSchedule.js,
 * G1R2-A1 / D-2006).
 *
 * Schedule: cap is 10% of the accepted bid, capped at 10000 minor
 * units, tiered by hours to the scheduled start: 0% at 3+ days (or no
 * scheduled date), 50% at 24-72h, 100% under 24h (including past the
 * start). OxSteed payments only.
 *
 * The server previously computed the cap from the bid amount in major
 * units and treated it as cents, charging 100x under this schedule;
 * this preview mirrored that bug. The corrected schedule applies from
 * the announced effective date below. Before that date the preview
 * (and the server) still show and charge the legacy amount, and past
 * cancellations are never back-charged. The dated notice in
 * JobCancellationConfirmation and on the cancellation policy surface
 * announces the change before it applies.
 */

export const CANCELLATION_FEE_CORRECTION_EFFECTIVE_AT = '2026-12-19T00:00:00.000Z';

/**
 * @param {Object} opts
 * @param {number|string} [opts.bidAmountDollars] - accepted bid amount in major units
 * @param {number|string} [opts.bidAmountCents] - accepted bid amount in minor units
 * @param {number|string} [opts.feeCapCents] - cap stored on the bid at acceptance
 * @param {string|Date|null} opts.scheduledDate - job scheduled start
 * @param {string} opts.paymentMethod - bid payment_method ('oxsteed' charges)
 * @param {number} [opts.nowMs] - override for "now" (tests); defaults to Date.now()
 * @returns {{ feeCents: number, feePercentage: number, hours: number|null,
 *   correctedSchedule: boolean }}
 */
export function cancellationFeePreview({ bidAmountDollars, bidAmountCents, feeCapCents, scheduledDate, paymentMethod, nowMs }) {
  const isOxsteed = paymentMethod === 'oxsteed';
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  const hours = scheduledDate ? (new Date(scheduledDate).getTime() - now) / (1000 * 60 * 60) : null;
  const correctedSchedule = now >= Date.parse(CANCELLATION_FEE_CORRECTION_EFFECTIVE_AT);

  let feePercentage = 0;
  if (hours !== null && hours < 72) {
    feePercentage = hours >= 24 ? 50 : 100;
  }

  let capCents = 0;
  if (correctedSchedule) {
    const stored = Number(feeCapCents);
    const minor = Number(bidAmountCents);
    const major = Number(bidAmountDollars || 0);
    if (Number.isFinite(stored) && stored > 0) capCents = Math.round(stored);
    else if (Number.isFinite(minor) && minor > 0) capCents = Math.min(Math.round(minor * 0.1), 10000);
    else if (Number.isFinite(major) && major > 0) capCents = Math.min(Math.round(major * 100 * 0.1), 10000);
  } else {
    // Notice window: legacy amount, mirroring the server.
    const major = Number(bidAmountDollars || 0);
    if (Number.isFinite(major) && major > 0) capCents = Math.min(Math.round(major * 0.1), 10000);
  }
  const feeCents = isOxsteed ? Math.round((capCents * feePercentage) / 100) : 0;
  return { feeCents, feePercentage, hours, correctedSchedule };
}

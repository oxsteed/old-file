'use strict';

// Runner dispatch fairness audit (D-2684). Decline history is never a
// ranking or eligibility input (Phase 4 acceptance, Phase 5 ranking);
// this audit is the surface that proves it and names the exceptions:
// restrictions without a reason, open appeals, and payout disparity
// that deserves a human look. Metrics explain themselves and carry an
// appeal path; they are never a hidden discipline score (spec §18).

// Inputs the fair offer ranking may read. Declines, pay, and tip are
// absent on purpose; the gate test pins this list against the ranking
// service so a future input cannot sneak in unreviewed.
const RANKING_INPUTS = [
  'status', 'created_at', 'offer_expires_at', 'pickup_eta_at',
  'delivery_eta_at', 'promised_at',
];
const RANKING_FORBIDDEN_INPUTS = [
  'decline_history', 'delivery_fee_cents', 'tip_cents', 'payout_cents',
];

const MIN_SAMPLE = 5;
const DISPARITY_RATIO = 0.8;

function n(value) {
  const num = Number(value || 0);
  return Number.isFinite(num) ? num : 0;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * rows: per-runner aggregates for the window:
 *   { runner_user_id, display_name, tier, assigned, completed,
 *     cancelled, declines, assigned_after_decline, cash_jobs,
 *     payout_cents, settlements }
 * restrictions: explicit eligibility restrictions:
 *   { runner_user_id, kind: 'suspended'|'store_paused', reason,
 *     appeal_status }
 */
function auditDispatchFairness({ rows = [], restrictions = [], windowDays = 30 } = {}) {
  const runners = rows.map((row) => {
    const assigned = n(row.assigned);
    const declines = n(row.declines);
    const settlements = n(row.settlements);
    return {
      runner_user_id: row.runner_user_id ?? null,
      display_name: row.display_name || null,
      tier: row.tier || 'employee',
      assigned,
      completed: n(row.completed),
      cancelled: n(row.cancelled),
      declines,
      assigned_after_decline: n(row.assigned_after_decline),
      cash_jobs: n(row.cash_jobs),
      payout_cents: n(row.payout_cents),
      settlements,
      avg_payout_cents: settlements > 0
        ? Math.round(n(row.payout_cents) / settlements) : null,
      decline_rate: assigned + declines > 0
        ? declines / (assigned + declines) : null,
    };
  });

  const flags = [];
  // Payout disparity: only with a real sample on both sides, and only
  // as a flag for review. Cash mix, distance, and hours can explain
  // it; the audit names it, a human decides.
  const sampled = runners.filter(
    (r) => r.settlements >= MIN_SAMPLE && r.avg_payout_cents != null
  );
  const medianAvg = median(sampled.map((r) => r.avg_payout_cents));
  if (sampled.length >= 2 && medianAvg > 0) {
    for (const runner of sampled) {
      if (runner.avg_payout_cents < medianAvg * DISPARITY_RATIO) {
        flags.push({
          code: 'payout_disparity_review',
          runner_user_id: runner.runner_user_id,
          avg_payout_cents: runner.avg_payout_cents,
          median_avg_payout_cents: Math.round(medianAvg),
        });
      }
    }
  }
  // Decline protection evidence: runners who declined and still got
  // work afterwards. The absence is only a flag when declines exist
  // and nobody who declined was ever assigned again in the window.
  const decliners = runners.filter((r) => r.declines > 0);
  const declinersReassigned = decliners.filter(
    (r) => r.assigned_after_decline > 0
  );
  if (decliners.length > 0 && declinersReassigned.length === 0
    && runners.some((r) => r.assigned > 0)) {
    flags.push({ code: 'decline_penalty_suspected', runner_user_id: null });
  }
  for (const restriction of restrictions) {
    if (!restriction.reason) {
      flags.push({
        code: 'restriction_without_reason',
        runner_user_id: restriction.runner_user_id ?? null,
        kind: restriction.kind || null,
      });
    }
    if (restriction.appeal_status === 'open') {
      flags.push({
        code: 'appeal_open',
        runner_user_id: restriction.runner_user_id ?? null,
        kind: restriction.kind || null,
      });
    }
  }

  return {
    window_days: windowDays,
    ranking_inputs: [...RANKING_INPUTS],
    ranking_forbidden_inputs: [...RANKING_FORBIDDEN_INPUTS],
    decline_never_ranking_input: true,
    runners,
    restrictions: restrictions.map((r) => ({
      runner_user_id: r.runner_user_id ?? null,
      kind: r.kind || null,
      reason: r.reason || null,
      appeal_status: r.appeal_status || null,
    })),
    summary: {
      runners: runners.length,
      assigned: runners.reduce((sum, r) => sum + r.assigned, 0),
      completed: runners.reduce((sum, r) => sum + r.completed, 0),
      declines: runners.reduce((sum, r) => sum + r.declines, 0),
      decliners_reassigned: declinersReassigned.length,
      flags: flags.length,
    },
    flags,
  };
}

module.exports = {
  RANKING_INPUTS,
  RANKING_FORBIDDEN_INPUTS,
  MIN_SAMPLE,
  DISPARITY_RATIO,
  auditDispatchFairness,
};

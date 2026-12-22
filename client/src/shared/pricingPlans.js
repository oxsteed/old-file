// D-2472: shared Pro plan price source. The server pricing registry seeds
// from the generated CommonJS copy; Pro, Upgrade, and helper registration
// surfaces read these minor-unit values instead of copying literals.
// Pro remains invite-only under control-state, so public pricing and the
// public footer do not render this plan at all.
export const PRO_PLAN = Object.freeze({
  monthlyMinorUsd: 1499,
  yearlyMinorUsd: 7999,
  currency: 'USD',
  inviteOnly: true,
});

export function proPlanPriceMinor(billing) {
  return billing === 'yearly' ? PRO_PLAN.yearlyMinorUsd : PRO_PLAN.monthlyMinorUsd;
}

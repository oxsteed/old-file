// Lender client helpers (projection-only for flags; server enforces access).
import { computeLenderInterestOnlyReturn } from '../shared/lenderInterestOnlyReturn.js';

export function lenderAccessFromProjection(projection) {
  const lender = projection?.lender || projection?.access?.lender || projection?.flags || {};
  const personal = projection?.access?.personal || projection?.personal || [];
  return {
    lenderEnabled: lender.lenderEnabled === true,
    lenderPilot: lender.lenderPilot === true,
    canParticipate: personal.includes('lender.participate'),
  };
}

export function lenderNavLinks(projection) {
  const access = lenderAccessFromProjection(projection);
  if (!access.lenderEnabled || !access.canParticipate) return [];
  return [{ id: 'lender', to: '/lender/dashboard', labelKey: 'nav.lender', primary: false }];
}

export { computeLenderInterestOnlyReturn };
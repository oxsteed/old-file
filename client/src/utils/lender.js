// Lender client helpers (projection-only for flags; server enforces access).
import { computeLenderInterestOnlyReturn } from '../shared/lenderInterestOnlyReturn.js';

// #69 (D-1560): the server sends `lender: { enabled: true }` only to people
// who can use Lender; nobody else receives any Lender flag. `settled` is
// true once the projection has loaded, so a closed page can render as
// absent (Not found) without flashing it during load.
const SETTLED_STATES = new Set(['ready', 'refreshing', 'temporary_failure', 'restricted', 'unauthenticated', 'rollback']);

export function lenderAccessFromProjection(projection) {
  const lender = projection?.lender || projection?.access?.lender || {};
  const personal = projection?.access?.personal || projection?.personal || [];
  const status = projection?.status;
  return {
    lenderEnabled: lender.enabled === true,
    canParticipate: personal.includes('lender.participate'),
    settled: status ? SETTLED_STATES.has(status) : Boolean(projection),
  };
}

export function lenderNavLinks(projection) {
  const access = lenderAccessFromProjection(projection);
  if (!access.lenderEnabled || !access.canParticipate) return [];
  return [{ id: 'lender', to: '/lender/dashboard', labelKey: 'nav.lender', primary: false }];
}

export { computeLenderInterestOnlyReturn };

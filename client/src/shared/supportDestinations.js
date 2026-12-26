// Support destination contract (One Case, Phase 2). There is one
// door: the hub at /support. Every support button goes to exactly
// one completable destination: the hub for a new case, My Cases for
// follow-up. The ticket-era doors are deleted: chat, escalation,
// report, and my-tickets survive only as redirects into the door or
// the case list, never as destinations a button points at.
export const SUPPORT_DESTINATIONS = Object.freeze({
  hub: '/support',
  myCases: '/support/cases',
});

export function supportCasePath(caseId) {
  return `${SUPPORT_DESTINATIONS.myCases}/${encodeURIComponent(String(caseId))}`;
}

// Ticket-era alias: older components still ask for a ticket path;
// a ticket id and a case id resolve through the same redirect, so
// the alias lands on the case surface either way.
export function supportTicketPath(ticketId) {
  return supportCasePath(ticketId);
}

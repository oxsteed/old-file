// Support destination contract (D-2947/D-2948). Each support
// button goes to exactly one completable destination, and generic
// support entry is always the hub. The old drift is deleted: My
// tickets pointed at the escalation form, /support rendered the
// escalation page inside the media modal, and notifications
// rewrote /support/my-tickets to the escalation form because the
// list route did not exist. Escalation is only for escalating or
// contacting support about an existing issue, never a synonym for
// the hub or the ticket list.
export const SUPPORT_DESTINATIONS = Object.freeze({
  hub: '/support',
  chat: '/support/chat',
  myTickets: '/support/my-tickets',
  escalation: '/support/escalation',
});

export function supportTicketPath(ticketId) {
  return `${SUPPORT_DESTINATIONS.myTickets}/${encodeURIComponent(String(ticketId))}`;
}

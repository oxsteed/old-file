// Pure helpers for the shared support ticket form (D-2940..D-2945).
// Kept free of React and browser globals so they can be unit-tested
// with node --test. The hub page and the chat-unavailable page are
// the same completable ticket path; these helpers decide whose
// identity and whose words go into it.

/**
 * Identity for a ticket submission. A signed-in session is the
 * identity: name and email come from the account, never from typed
 * fields, so a shared device cannot file a ticket as someone else
 * (the server enforces the same rule). Guests type their own and
 * stay unlinked to any account.
 */
export function supportTicketIdentity(user) {
  if (!user?.id) return { signedIn: false, name: '', email: '' };
  return {
    signedIn: true,
    name: [user.first_name, user.last_name].filter(Boolean).join(' ').trim(),
    email: String(user.email || ''),
  };
}

/**
 * Prefill for the ticket message when chat is unavailable: the
 * person's own recent messages from their scoped history plus the
 * unsent draft, exactly as they will be sent and editable before
 * sending. Assistant turns, handoff cards, and error bubbles are
 * not the person's words and never ride along. Callers must only
 * pass history read from the current session's storage scope after
 * auth has resolved; this helper never widens that scope.
 */
export function buildSupportTicketPrefill(messages, draft) {
  const own = (Array.isArray(messages) ? messages : [])
    .filter((m) => m?.role === 'user' && !m.handoff && !m.isError && typeof m.content === 'string')
    .map((m) => m.content.trim())
    .filter(Boolean)
    .slice(-5);
  const cleanDraft = typeof draft === 'string' ? draft.trim() : '';
  if (cleanDraft && !own.includes(cleanDraft)) own.push(cleanDraft);
  return own.join('\n\n').slice(0, 4000);
}

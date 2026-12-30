# Public messenger booking request confirmation and recovery

The availability picker previously continued into a positive timeline event
and posted a booking-like message even when the booking API rejected the slot.
It also read a non-existent conversationId from the session object rather
than the actual live conversation state.

## Changes

- Only a confirmed durable booking ID (and, for verified guests, linked
  appointment and confirmed thread mirror) unlocks the success event.
  Failed and ambiguous responses leave the picker available for retry.
- Synchronous submission guard, disabled slot buttons, slot-scoped stable UUID
  and registered API idempotency prevent duplicate bookings. Selecting a
  different slot receives a different request key. Ordinary text/attachment
  drafts are preserved while the booking owns the send action.
- Existing authenticated threads are scoped to customer, helper, tenant
  and (if supplied) the claimed guest session before agreement lookup,
  replay or insertion. The messenger booking path uses the real active
  conversation ID. It mirrors the durable confirmed booking into an
  existing primary conversation on both creation and exact retry, without
  relying on the provider's live/AI availability.
- Guest booking mirrors are verified or repaired on exact replay. Missing
  or interrupted appointment links resume using the booking-specific
  appointment identity, with a narrowly scoped legacy lookup and an
  advisory lock guarding exclusive appointment association. A concurrent
  winner with different booking scope or slot is rejected before linking.
  Failed mirrors are retryable, never represented as confirmed.
- The guest client relies on its confirmed durable mirror instead of
  sending a second booking-like message.

## Evidence

- 45/45 focused server tests (profile idempotency, commerce, booking
  idempotency, thread scope). Synthetic regression cases cover foreign
  conversation denial, mirror outage and recovery, mismatched concurrent
  winner, exclusive appointment linkage, and registered thread mirror retry.
- 3/3 mounted real public-profile dock tests in isolated Chromium: guest
  verification/history, guest booking rejection/ambiguous response/retry/
  different slot/double tap, and registered booking with real conversation
  ID and draft preserved while the confirmed server marker is pending.
- 117/117 focused client regressions; TypeScript no-emit and tracking
  registry check (100% coverage) passed. Locale verification passed.
- All fixtures are synthetic. No production booking, customer, provider,
  email or storage was used. Native migrated PostgreSQL race rehearsal,
  full hosted CI and physical-device acceptance remain necessary.

## First-time business and helper threads

The final follow-up removes the offline/AI profile-message fallback. Before
a registered visitor books from a new profile, the canonical authenticated
conversation-create endpoint opens or reuses the primary thread with its
normal membership, standing, self-message and block checks. A business-only
profile resolves the active visible business's owner on the server; no
provider ID is required in the client's request. If booking fails after the
thread opens, a retry reuses the same booking request UUID. Registered
bookings require the server-confirmed durable chat marker, just like guest
bookings. No duplicate marker is sent through the generic profile-message
route.

Additional evidence: 4/4 mounted guest/registered/business-only dock cases
were green, including a failed first business booking, one canonical
conversation creation, retry using the same UUID and no duplicate profile
message. 45 scoped server tests passed (2 opt-in skipped), including
conversation creation, progressive access, guest/registered recovery,
reaction scope and blocked business membership checks.

# Message reconnect, keyboard input and support attribution

## Reconnect and history

The newest-page refresh previously dropped loaded history and unrelated
booking events triggered open-thread reads. It also let delayed older
requests append into a different thread. The new logic scopes responses to
the current actor, conversation and business; cancels obsolete older-page
requests; retains older contiguous cached rows only outside a full current
page during ordinary background refresh; and only refreshes a matching
booking thread. On reconnect it revalidates a bounded contiguous newest
window (up to 500 messages) instead of treating previously loaded bodies
as authoritative. More history remains available via the usual older
page action. This avoids hidden >page-size gaps and stale older edited or
deleted messages after a successful reconnect. Visible reconnect marks read,
hidden reconnect does not. Socket and successful local deletes share
tombstones so delayed reads cannot resurrect the deleted body in this scope.
Other socket arrivals and optimistic/pending sends retain their identities.

Offset pagination remains the underlying API contract; a very large loaded
window beyond the cap is not silently presented as current cached history.
Further cursor pagination and full multi-device/real network acceptance
remain separate follow-up work.

## Keyboard input and support handoff

IME candidate confirmation/dismissal must not send a draft, save or cancel
an edit, close the profile dock or navigate away from the active thread.
Guard normal and legacy composition events, including code 229, across
desktop/mobile, guest, public profile, support and relevant keyboard
navigation/search handlers. Ordinary Enter, Escape and explicit buttons
retain their normal behavior.

The support escalation summary now distinguishes provider human, provider
assistant, user, OxSteed AI, OxSteed support and unknown/legacy authors.
The header identifies the profile messenger rather than assuming the
whole conversation was OxSteed AI.

## Evidence (all synthetic)

- Full client suite 1764/1764 after restoring the exact unchanged roadmap
  decisions file omitted by the local sparse checkout.
- 39/39 mounted Chromium messaging suite on the initial combined fix.
- Final targeted mounted cases: visible/hidden reconnect, a gap larger
  than the latest page, delayed older-page response after a thread switch,
  preserved loaded history with missed edit/delete revalidation, unrelated
  booking event ignoring, local deletion during a deferred snapshot,
  composing Enter/Escape on desktop/mobile, and ordinary Enter send.
- 4/4 mounted guest/business/registered dock suite includes composing
  Escape retaining the active OTP gate and normal Escape closing it.
- 149/149 consolidated targeted server regressions, 15 opt-in/skipped
  (native DB fixtures require their disposable migrated environment).
- No real customer or provider conversation, production storage, physical
  device or external provider was used for local verification.

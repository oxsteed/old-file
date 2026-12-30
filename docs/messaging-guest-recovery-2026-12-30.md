# Guest profile messenger recovery (2026-12-30)

## Scope

Follow-up to the independent messaging audit and voice recovery in #1634.
No schema migration, production accounts, real guest messages, email delivery,
file storage, physical microphone, payment or deploy was used. The fixture
only reaches synthetic in-memory transports.

- Returning guests can resend an in-progress OTP even if the original
  conversation was previously verified. The 60-second cooldown and five
  sends per rolling 24 hours **per session** remain enforced. A failed
  email delivery rolls back the replacement challenge and previous code
  consumption. The lifetime count remains an audit metric; this is not
  an account-wide or platform-wide limit.
- Preserve pending non-secret challenge metadata in scoped sessionStorage
  across close/reopen/reload; OTP and access-code input never persist.
  Confirm API success, scope and token expiry before transitioning.
- Read the latest 500 authoritative guest messages upon open and
  connection changes; preserve live rows, local events and pending sends.
  Explicit retry on failed reads, reverify on 401 or expiry, no caching.
  Confirm optimistic own sends by server ID or client-message ID.
- Guest history and live replies include accessible, scoped attachments,
  including captionless messages. Stored keys are never returned by the
  guest-history API; the existing signing scope is reused.
- Once claimed, a guest token can no longer authorize REST or new socket
  handshakes. Both claim paths clear its hash and expire it, and the
  post-commit socket event instructs connected guest docks to reverify
  while disconnecting the guest-session room.

## Regression evidence

Baseline synthetic PGlite exercise of the real verification service
reproduced returning-guest resend refusal, permanent lifetime budget
exhaustion and replacement-code consumption on email delivery failure.
After the patch, all three pass against the minimal SQL fixture, plus an
old token loses read authority after account claim. This is not a native
migrated PostgreSQL or multi-process socket test.

- `cd client && CHROME_PATH=/tmp/chromium node --test scripts/guestMessengerRecovery.browser-check.cjs`:
  mounted real public-profile dock passes start, cooldown, close/reopen,
  reload, resend failure preserving inputs, confirmed replacement, invalid
  OTP, verify, history on open/reconnect, captionless persisted/live
  attachment, failed history retry, 401, and socket revocation.
- `cd client && node --test scripts/messengerDock.test.mjs`: 59/59 including
  session-scoped pending metadata, deduplication and attachment normalization.
- Focused client scripts: 157/157 before the two final helper regressions.
- TypeScript no-emit (6 GiB Node heap) and five-locale verification passed.
- Full client scripts: 1754/1759 initially, with five ENOENT failures due
  to the sparse checkout missing the tracked persona roadmap decisions file.
  Restoring that exact unchanged blob and rerunning the affected file sets:
  81/81. No product code was changed to satisfy those documentation tests.
- `cd server && npx jest --runInBand --testPathPattern='guestProfileChat|guestProfileMessageStrictReads|mondayCostControls|msgMediaAttachments|chatNamespace' --silent`:
  72 passed, 13 opt-in/skipped. Verified bound encrypted reads, no-store,
  attachment scope and no raw keys, existing cost controls and socket tests.
- New native database fixture is opt-in via the explicit disposable
  migrated `STATEMENT_TEST_DATABASE_URL` (or `GUEST_RECOVERY_TEST_DATABASE_URL` alias). Includes concurrent resend,
  returning-code rotation, rate-limits, delivery rollback, claimed/expired
  verification and pre-claim bearer revocation. It was not run against a
  native migrated database locally.

## Remaining verification

Full hosted checks after alignment with the intended integration base,
native migrated DB tests, actual device/browser accessibility, and
multi-process realtime revocation acceptance remain necessary. No native
database, email provider, object storage, or production environment was
contacted. The history cap is 500; larger-history cursor pagination and
guest upload/send recovery are separate follow-up work. Existing booking
requests, reaction privacy, and support routing findings are not fixed
by this batch.

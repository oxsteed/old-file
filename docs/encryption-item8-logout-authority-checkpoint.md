# Item 8 logout authority checkpoint

Protected base: `5ab4c5f3cc68085ef479b33275f873d143602625`.
This is a narrow authentication consistency change, not a change to
the established successful logout policy, JWT formats, mobile client
contract, session expiry policy, or any account.

- Current session refresh hashes authorize logout only when their exact
  session row is active and within its stored deadlines. The conditional
  update is atomic; legacy nullable revocation/deadline fields preserve
  their existing compatibility. No other credential can replace the
  accepted refresh session's owner. A live refresh hash claim must match
  exactly one row; ambiguous historical records roll back before any
  user-level or revocation-store change. The claim and all-user DB updates
  share a transaction; the global revocation marker is recorded before
  committing, with rollback on a store failure so a still-current
  refresh can retry. On the bearer path the global marker precedes the
  presented token's explicit revocation.
- For a bearer-only logout (or an unmatched refresh credential), the
  existing shared access-token verifier, ordinary non-impersonation
  session authority and revocation check determine the owner. Invalid
  or unavailable authority does not establish any user-wide mutation.
  Revocation-store failure returns the existing generic error.
- Valid logout still ends the accepted user's sessions, invalidates the
  user-level token marker, clears the accepted session's CSRF token
  (legacy row without SID uses the legacy per-user CSRF key) and clears
  that user's support chat memory. With two credentials, a matched
  live refresh row is sufficient: the user-level marker handles any
  same-user access token without a redundant bearer mutation.
- Browser refresh cookies and native refresh body + Bearer requests
  keep the existing transport/formats, idempotent local cookie clear
  and 200 response for rejected/expired presented credentials, and
  400 for absence of both. Legacy untyped synthetic JWT fixtures were
  updated to current issued access-token claims. Dedicated
  impersonation termination remains unchanged.

Synthetic actual Express route regression and existing auth/session,
CSRF and support logout tests: 111/111 across seven suites. Actual
fresh embedded PostgreSQL fixture verified conditional update current
row one-time claim, expiry/revocation refusal, nullable compatibility
transaction rollback/retry and unaffected other row. No live signouts, real tokens/accounts,
providers, configuration, key rotation or production operations.

PostgreSQL and the revocation store are not one atomic resource. A
connection loss or uncertain DB commit after the external marker succeeds
requires durable reconciliation in a separate design; this slice does
not claim distributed atomicity. Normal store failures before DB commit
roll back the claim. A previously invalidated credential cannot initiate
another broad logout.

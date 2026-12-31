# Confirmed career application screener answers — source-only staged protection

This family is separate from pending guest payloads, saved preset defaults, applicant
profiles, offers, cover letters and other career JSONB debt. The exact
`public.career_applications.screener_answers` column is presently plaintext debt.
It holds candidate answers (including custom free text), the question snapshot
and deal-breaker flag, in an array of up to ten known records. It remains
plaintext debt in the registry because no deployed encrypted writes or backfill
have been verified.

## Actual writer, readers and invariants

- Signed-in and confirmed guest application flows use `screeners.applyOutcome`,
  which updates answers and the separate `screener_passed` value. Rejection,
  decision metadata and applicant notices continue to use the evaluated
  in-memory result. The initial application INSERT does not set answers.
- Employer detail attaches answers only through `presentForEmployer` with
  explicit inclusion and identity-hidden false; no decryption is performed on
  hidden or list responses. The subject privacy export selects applications
  by user ID and only then decodes that subject's selected rows. Existing
  employer/candidate authorization is unchanged. No new read or disclosure path.
- Retention's existing UPDATE sets answers to SQL NULL, destroying the current
  stored representation. No JSON path predicates, indexes, ordering or joins
  on this answer column were identified; `screener_passed` and the normal
  application status/identity columns remain queryable and unchanged.
- Application IDs use exact BIGINT strings; a copied envelope fails on any
  other row. No owner ID guessed from guest or authenticated identity.
- Candidate free text may contain personal information. The family validates
  exact fields, bounded types/lengths and ordered array contents, rejects
  unknown fields, arbitrary objects and hidden serializers, then encrypts the
  entire canonical JSON answer snapshot as a string under the classified
  `content` key in the existing strict typed JSONB codec. This is not a broad
  classifier exemption: no arbitrary nested record keys reach encryption.
  Pass/fail is not inside that wrapper. Historical unexpected shapes are
  quarantined, never rewritten by heuristic.
- New strict envelopes require explicit wrapped non-bootstrap JSONB DEKs
  and authenticate the static schema/table/column and row plus typed content
  key. Null remains absence. A malformed recognized wrapper fails closed.

## Release sequencing

No schema change is required for the existing nullable JSONB column. The future
in-place representation change is deliberately **not rollback-compatible with
unmodified old reader binaries**. First deploy and verify the compatibility
reader on all relevant roles/origins and backup/preview/export executors.
Before activation, review the actual legacy shape census, all wildcard
projections and consumers, exact authorization/retention, explicit key
configuration and encrypted backup/restore. Old binaries cannot remain serving
once any encrypted value is written. Writing is literal false; strict reads
and backfill are also literal false. No environment switch or CLI activates them.

After separate approved writer activation, bounded maintenance may use the
existing owner-approved DB adapter with an exact opening ID, limit 1–200 and
keyset continuation. Verify first with dry run; count nulls, current/retired
authenticated envelopes, pending legacy arrays, malformed/unknown quarantines,
and races. CAS compares exact ID, opening and original JSONB, preserving
updated_at/status/pass flag and refusing a concurrent erasure or edit.
Retired readable generations are counted, not silently rotated. Opening
membership is a maintenance scope, not permission granted to employers.
No production SQL, credential, data or provider is used here. The enabled
transform and maintenance seam exist only under NODE_ENV=test. A separately
approved full snapshot coverage process, zero unresolved plaintext/quarantines,
rotation proof, and post-activation rollback-compatible binary are required
before strict readers or registry classification changes.

## Synthetic proof

Run focused Jest `careerScreenerAnswersEncryption.test.js` and
`jsonbStrictEncryption.test.js`; the SQL fixture
`server/scripts/career-screener-answers-sql-check.cjs` runs against a new
disposable in-memory PGlite database, never a DSN. It proves exact BIGINT row
authentication, typed answers, ordinary pass-flag selection, pagination, scope,
CAS against a concurrent NULL erasure, unknown shape quarantine, unchanged
timestamps and retention clearing both representations. This is not a native
production PostgreSQL role/ACL, actual full-career integration or activation
proof.

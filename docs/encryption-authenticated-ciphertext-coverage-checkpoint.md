# Authenticated registered ciphertext coverage (code-only checkpoint)

The existing rotation census counts ciphertext prefixes. Its API fields
remain unchanged, with an additive `evidenceMode: "prefix-only"` label.
Zero legacy/retired prefixes do not establish authenticity, correct
binding, key generation, or plaintext absence. Sweep logic is unchanged.

The separate owner census is **source-disabled**: the operator CLI
`node server/scripts/authenticatedCiphertextCoverage.js` refuses before
loading the database, regardless of environment variables. No startup,
web route, background job, rotation or migration calls it. A later
reviewed source release and owner execution are required, with a suitable
read-only database role on the intended database. No production run is
authorized by this checkpoint.

## Scope and evidence

- Exact current `encryptedColumns` registry, one cell per registered
  column and row. No inference for unregistered columns, custom JSONB,
  uploads, hashes, user-contact legacy siblings, signatures' semantic
  payloads, other backups, or application-level/legal coverage.
- One dedicated connection and repeatable-read read-only transaction.
  Refuses role-filtered RLS reads (row security off), verifies transaction
  posture and each registered primary-key contract through catalogs.
  Keyset scans use underlying typed PK tuple order and exact text
  representations of bigint/UUID/text keys. It never outputs cursors,
  row identifiers or values.
- Explicit wrapped dedicated KEK and distinct DEKs, no active bootstrap
  key, validated canonical full-tag wrappers; the keyring is pinned for
  the entire snapshot. Authentic v2 values use the **existing** registered
  contextFor binding and full canonical GCM IV/tag. Column-bound and
  owner-bound AAD remains intentionally less specific than unique-row
  AAD. The report identifies this registered binding contract, not a
  stronger one. Legacy v1 is authenticated only if ENCRYPTION_KEY is
  configured and valid; it cannot attest a row binding.
- Per-cell mutually exclusive counts: scanned, null, empty, oversized,
  malformed, unknown format, unknown generation, wrong purpose,
  missing binding, failed authentication, unavailable/authenticated v1,
  authenticated retired generation, authenticated current generation.
  `schemaAllowsNull` reflects the declared column nullability where
  inspected; semantic requiredness and missing plaintext siblings
  remain unassessed. No null is silently counted as encrypted.
- The scan is capped per column, globally, per ciphertext, by statement
  timeout and elapsed time. A lookahead row witnesses exhaustion even
  at an exact bound. Complete means all registered cells were visited;
  it is **not** the same as authentication succeeded. Oversized cells
  are counted without retrieving their values. Failure aborts generically
  without exposing SQL/crypto exception details. A capped or timed-out
  report does not qualify as complete.
- `nonNullCurrentAuthenticated` is a narrow condition: complete scan and
  every non-null cell authenticated under its current registered
  generation. An empty/all-null domain satisfies this non-null-only
  condition vacuously, not semantic coverage. `allStorageProtected`
  is explicitly false (not proved). Never use this report alone to
  retire keys, drop plaintext, or activate strict reads. Required
  sibling fields, custom format/JSONB/upload coverage, writer inventory,
  application semantics, backup/restore and post-snapshot writes need
  independent evidence.

The owner must review operational limits and database load in a later
release, then run on a consistent snapshot. If any registered schema
contract changed, the census refuses proof rather than silently skipping
it. No production SQL was run to establish this checkpoint.

## Verification

Synthetic fixture only:
```sh
AUTHENTICATED_COVERAGE_PGLITE_MODULE=/path/to/@electric-sql/pglite \
  node server/scripts/authenticated-ciphertext-coverage-sql-check.cjs
```
Runs isolated embedded PostgreSQL, with single/composite PKs, bigint
cursor precision, valid/current/retired/v1/wrong-row/wrong-purpose,
malformed/truncated/unknown/null/oversized values, bounds, schema drift,
and actual read-only SQL rejection; confirms count-only output. Jest
covers explicit key gates before SQL, invalid limits, snapshot posture,
schema drift, missing registered bindings, error redaction and hard-off
entry point.

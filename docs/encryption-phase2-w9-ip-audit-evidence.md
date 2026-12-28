# W9 retained IP audit evidence — staged checkpoint

**Code only, production unverified.** The phase2-address debt remains named and
the source-only `dualWrite` and `ownerMaintenance` gates both remain false.
There is no runtime IP reader or search to cut over in this batch. This is not
a production sweep, decryption endpoint, plaintext removal, retention change,
or generic DEK-rotation claim.

- The canonical authenticated W9 route invokes `saveW9`, the only application
  writer of `w9_records.ip_address`. It keeps the existing `hashIP(req.ip ||
  'unknown')` value and original INSERT/transaction behavior. Signature and
  TIN encryption, consent, filing and user completion flags are unchanged.
- Legacy historical raw IP, existing hashed values, empty/opaque text, and
  null `created_at` are retained exactly. The source value is never parsed,
  guessed, normalized, rehashed, shortened or erased. The existing widening
  migration still controls source column compatibility. There is no new raw
  IP collection.
- The dedicated `w9_ip_audit_private` FK sidecar avoids coupling IP evidence to
  the address sidecar's NOT NULL field. Both use one coordinator within the
  original transaction; either shadow failure rolls back the parent and user
  flags. Each source gate is independent, including when only one is enabled.
- The typed ciphertext uses the existing explicit wrapped **tax** DEK (retained
  W9 evidence), with a distinct field-specific context: immutable record ID,
  owner UUID, tax year, exact microsecond epoch signing and creation evidence.
  Null creation timestamp is bound explicitly, not invented. Unknown/invalid
  identity, unrepresentable/oversized data and unknown/tampered/mismatched
  envelopes block proof. Text over 64 KiB is never clipped or silently accepted.
- The sidecar cascades on parent deletion; exact source/binding changes
  invalidate only the shadow. It grants no PUBLIC table access. Neither the
  backfill nor rotation writes any original W9 field. Owner-only maintenance
  uses bounded parent locks, exact source compare-and-swap, exact old shadow
  CAS for authenticated retired-key rotation, and no repairs for invalid
  existing shadows. No generic single-binding rotation coverage is claimed.
  Repeatable-read, read-only proof verifies current and retained DEKs,
  full row coverage, attachment, trigger and source types, with completeness
  bounds and no output of evidence values. Ownerless historical records are
  explicit blockers, not assigned guessed owners.
- Census: product references to the W9 table are the canonical registration
  controller and existing rotation sweeper (signature update/coverage only).
  Security references are explicit classification, signature/TIN rules and
  dedicated proof modules. The SQL-check scripts use synthetic fixtures. The
  source census regression fails on newly introduced runtime references
  until reviewed, in addition to the existing named classification registry.

Migration `20261227052600_w9_ip_audit_evidence.sql` is additive. Registry after
this standalone staged delta: 20,944 columns, 1,712 tables, 114 encrypted,
5,613 plaintext-debt. No production keys, user data or environment settings
were used. Owner activation still requires controlled prerequisites and
verified complete production evidence; no source column removal is included.

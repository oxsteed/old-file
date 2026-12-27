# Business EIN successor generation (additive, source OFF)

Exact source base `2dc21e9d6665ffc20da9e220398921102ba3d8d8`.
Migration `20261227052800_business_ein_successor_indexes.sql`
creates a private derivative sidecar; it performs no canonical
data backfill, plaintext retirement, writer/reader switch, tax
identity/eligibility or grant change. All proof/apply/dual-write/
successor-read/coverage gates remain literal OFF.

## Actual source, writers and reader constraints

Existing EIN envelope is v2 **tax-purpose AAD bound to signed SERIAL
business ID**, not owner user ID. The helper `businessEin.js` keeps
trimmed global tax-ID display value; old HMAC uses `identity-tax`
purpose with identifier normalization (alphanumeric casefold).
The exact case-sensitive original last-four is display metadata.
The old HMAC index is nonunique. Two legal source rows may share
one HMAC regardless of owner: do not introduce tax ID uniqueness,
dedupe, ownership/eligibility checks or merges.

- `businessController.addBusiness` uses an existing owner-serialized
  transaction, creates the business, then encrypts a supplied valid
  nonempty EIN against its returned business ID and persists
  ciphertext/old BI/last-four with legacy plaintext NULL before
  the entity/profile/setup operations. Idempotent reuse does not
  write a new EIN. No source writer changed here.
- `businessController.updateBusiness` uses existing owner/manager
  authorization and owner-only tax identity guard; blank/omitted EIN
  keeps stored value, managers never change it. A supplied owner
  value replaces the three representations with plaintext NULL.
  Its standalone UPDATE is scoped to id; a future candidate writer
  needs pinned transaction and exact current owner revalidation
  under lock, not a stale owner/manager assertion or new policy.
  Preserve all separate post-write storage/profile effects and
  existing business creation/audit semantics.
- `businessOwner/continuityService` transfers the business user_id
  in its existing ownership/payout/grant transaction; EIN AAD stays
  business-id bound. Candidate invalidation follows actual owner
  update, no changing the ownership transfer, member or payout
  policy.
- Existing soft-delete/is_active/retained business and physical
  parent FK-cascade semantics remain unchanged.
- The legacy `encryptionRotationSweeper` writes both old index and
  ciphertext from legacy plaintext using its existing limited CAS;
  the separate source-off EIN coverage/metadata-repair planner also
  describes old-index repair. Neither is a successor operation and
  neither proves historic old-root provenance. This stage does not
  run either or overwrite an unknown nonnull index.

There is no active product query finding businesses by EIN
blind index at this exact source. Existing
`listBusinesses` owner scope, `withBusinessCapabilities` and
`stripEinFields` expose only EIN last-four/on-file, never source
plaintext/cipher/HMAC or a successor. No API or audit wildcard
projection is expanded. Existing legacy fallback remains as-is.

## Owner and source proof, no source reconstruction

Sidecar columns: source business SERIAL integer PK/FK, exact current
owner UUID, public successor generation and candidate HMAC. The
index is nonunique (generation/HMAC). Separate table prevents
existing SELECT * from exposing candidate metadata. No public
table privileges. Parent guard requires existing business with
matching user_id, existing user FK row, source cipher/old HMAC/
last-four shape. AFTER UPDATE definer trigger invalidates exact
owner, primary ID, any original tax-ID representation and
soft-delete/active change, including indirect BEFORE-trigger
changes. Actual business or owner-FK cascade erases sidecar;
no source or key needed for invalidation.

Current DB owner relation is verified separately from ciphertext
business-ID AAD; this does not prove historic owner identity,
tax ownership or an active account's eligibility. Retained
inactive/deleted physical businesses are included in proof,
with separate counts, no new retention period; this phase
does not infer or change legal retention or business visibility.
Missing/ownerless historical row blocks proof. All-null source
EIN is legitimate absence and expects no candidate. Blank
retained plaintext, plaintext-only, orphaned index/last-four,
wrong business AAD, malformed or noncurrent DEK, normalized
legacy mismatch, current-old-root HMAC mismatch and exact
last-four mismatch are blocked, not reconstructed or repaired.
Even a present valid current cipher with old HMAC unknown
cannot be used to silently rewrite historic evidence.

Proof pins independent expected public old/candidate key probes
and explicit wrapped current tax DEK and KEK identity; proven
fallback legacy root is supported without replacing it. In a
single bounded repeatable-read read-only snapshot with
row_security OFF (not silently filtered), it validates primary/
owner FK, original/candidate nonunique indexes and trigger/FK
guards, scans exact signed integer keyset including historical
0/negative IDs and deleted/retained rows, and compares complete
physical and sidecar counts. An absent source plus orphan
sidecar cannot claim candidate coverage. Reports include only
aggregate counts, guard bits and fixed-public probes; no
tax value, source ID, owner, last-four, stored HMAC, ciphertext
or key. Successful isolated proof still returns ready:false
and writerCoverageComplete:false.

Only the synthetic test-only CAS can insert an absent candidate:
verify old row, lock exact business row, reread owner, lifecycle,
source fields and prior old HMAC/last-four under lock, reverify
context, and insert absent sidecar. Unknown/existing mismatching
candidate is never replaced, concurrent owner/source changes
abort stale plan or invalidate sidecar after commit. No
canonical source mutation. Runtime owner apply throws, and
no production/route writer is wired. Future writer activation
requires owner proof provider, exact owner/current source and
old-root evidence for all rows, current fleet/schema/ACL
review, complete proof, and actual writer tests. Never reuse
this candidate as a business eligibility or dedupe switch.

## Verification

Disposable native PostgreSQL 16 actual SQL covers migration
idempotence without modifying source, signed keyset, absent
and retained/deleted rows, shared/nonunique hashes, owner
transfer and lifecycle invalidation, stale CAS, wrong AAD/
retired generation/legacy/last-four/root mismatches, ownerless
drift blocker, restricted source-only role invalidation, wrong
candidate owner/unknown generation, rollback on candidate
constraint failure, guard disable, owner/business cascade and
separate-connection CAS/ownership-transfer race. The actual
owner-scoped listBusinesses entrypoint is exercised with the
sidecar present; no other-owner tax identity or candidate
metadata returned. Existing EIN encryption, coverage and
serializer regressions pass. No real business, provider,
production DB, key configuration, sweep, activation or push.

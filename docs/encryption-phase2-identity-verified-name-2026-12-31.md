# Verified identity legal-name shadow — source-off proof

Reviewed exact local combined d127eb410d777b72ad2925a43e6719427fca8164. Distinct private field public.identity_verifications.verified_name (S3 debt); legal name returned by Stripe Identity or Didit. This is not the account display name, shared contact reader, or Verify tenant audit name. Do not change identity verification outcomes, mistaken provider attribution, sanctions screening, helper badge, legal identity evidence or provider receipts as part of this stage.

## Exact source map and limits

Two actual verified-name writers: verificationController.identityWebhook handles Stripe verified outputs, updates by stripe_verification_session_id with the existing event-created watermark (including its legacy null handling); webhookController.diditWebhook updates by didit_session_id and document type. Both use db.query outside a common receipt+identity-update transaction. Didit can also link/update separate provider/person entity rows through diditEntityLink; provider default 'stripe', legacy session columns and generic provider_session_id are not interchangeable. The legacy Didit session index is nonunique. The exact current user status and eligibility are also written separately in later provider handling. No source runtime write hook is mounted: failing a newly added shadow write after an autocommit provider update or claimed receipt could otherwise leave an acknowledged or unretryable partially updated identity. Need independently reviewed receipt ownership/retry/transaction and old-writer drain before mounting, especially for Didit's nonunique session and entity-link behavior. Do not add a uniqueness constraint blindly or infer provider from legacy default/session spelling.

Current readers: owner getIdentityStatus returns the Stripe identity detail and independently derived Didit eligibility; identitySummary uses latest account/provider evidence and compares normalized name only (name itself is not returned); sanctionsScreeningService selects latest verified name for contracted appropriate screening attributes. Those queries have intentionally different status/order/eligibility semantics; no global strict reader or provider payload change. The staged exact-name proof cannot be used to silently normalize names, change sanctions input or infer verification status. Separate owner-approved strict readers must preserve their scopes, null/retained evidence, order and verified-provider distinctions. Existing last_error messages and verified_dob are separate (DOB was previously misclassified as operational timestamp; separately explicit reviewed source-only registry correction now marks S3 plaintext debt, without storage or activation claim (see the verified DOB note below)).

## Staged additive sidecar

New source-off sidecar uses existing identity-purpose explicit wrapped DEK and typed current name, AAD binds exact integer verification ID, UUID account, explicit provider and matching legacy/generic session, person/entity linkage, provider-identity-hash metadata, status/document type and exact epoch watermark. No public access/DDL authority; FK cascade; restricted old writer trigger invalidates on any relevant source change, including status, provider/session/linkage/watermark/name. Unrelated audit updated_at leaves shadow intact. Strictly require verified nonmissing name, reject missing-output artifact, ownerless or ambiguous provider, observed duplicate legacy/generic session, malformed envelope, wrong context and mismatch. Unknown old retained names/nulls or provider linkage are not guessed. No source plaintext removal, broad data sweep, live owner apply, active writer hook or read activation; all four gates false, public runtime methods unconditionally refuse. Current trigger would remove sidecar if plaintext name removed, so an eventual authorized retirement requires a distinct atomic protocol. No generic rotation enrollment for this custom context until independently reviewed.

Native isolated PG fixture uses exact existing Stripe and Didit verified UPDATE SQL statements, with test-only same-transaction synthetic sidecar proof. Valid explicit Stripe and canonical Didit names preserve exact case/Unicode/whitespace; wrong owner, row/provider/session/document/entity/hash/watermark/status, old stale Stripe event, duplicate Didit sessions (actual source updates two rows), missing-output artifact and ownerless/default-ambiguous provider deny. Synthetic shadow failure rolls back the local UPDATE, restricted old writer has no direct sidecar/trigger permission and invalidates on status change, unrelated updated_at preserves shadow, FK cascade verified. Fixture duplicate count is not a production race fence because legacy Didit session index is nonunique. The actual provider receipt and downstream eligibility writes are not in the tested transaction and cannot be claimed safe to activate until independently coordinated. No live keys, identity/name rows, provider requests, actual eligibility change or deployment. Registry adds one encrypted field only, keeps source debt unchanged.


## Explicit verified DOB classification correction (source only)

The canonical original migration 011 defines identity_verifications.verified_dob DATE NULL. On the reviewed branch the only exact product-code mentions before correction are DDL/registry and an adminDiditStalled test fixture that explicitly excludes verified_dob from serialization. Full tracked-source scan of controllers/services/models/routes/jobs/workers/scripts/client found no existing named writer or reader, and reviewed identity_verifications queries use explicit projections (including owner status, identity summary, sanctions and eligibility). Do not infer that this nullable field never contains historical data or that a broad data export outside the reviewed paths is impossible. No actual data or provider was accessed.

The previous generated O1 note described an event/operational timestamp, which is not a date of birth from identity verification. The exact table/column override assigns S3 plaintext-debt because it is verified personal identity evidence, not coarse public age or an audit event. The ratchet is intentionally adjusted by exactly one explicitly reviewed debt entry (5599 -> 5600), not a regression hidden in a reduced total. Full registry regeneration and exact prior-object/array comparison preserve every other column classification, schema, encrypted count (162), JSONB (554) and all prior debt entries; no migration or runtime behavior change. The broader registry name scan of O1 aliases birth/dob/born_on/born_date found this sole prior candidate and no remaining matches after correction. That is not a comprehensive assertion that all sensitive dates or identity fields are classified correctly. Future retirement/encryption requires owner-approved exact source/retained-data census and proof; this correction does not activate or claim any encryption of DOB.

## Current-source isolated readiness proof (07ea800e)

The original user status endpoint is authenticated and uses the user's own
ID. Its actual SQL selects the latest row by created_at, **without** a
provider predicate despite the historical variable name `stripeRows`.
The Didit eligibility verdict is separately derived from users.didit_status.
No new runtime read/write hook, provider interaction, active schema
migration or permission change is introduced. All four source flags and
the three production entrypoints remain hard-off/unconditionally refusing.

The test-only owner-detail proof selects the same latest own row and
projects only the four existing DTO fields after exact current-generation
AAD authentication of the verified name. It does not project the legacy
name itself; a boolean legacy-presence witness distinguishes a nonverified
row with no name from retained/unreadable evidence during the bridge. It
returns the exact authorized null/no-row result only if the name and shadow
are both absent on a nonverified row. A verified row missing a name or
shadow, a nonverified row retaining a name, wrong owner, ambiguous session,
retired/unknown key, substituted row envelope, oversized binding data or
failed decryption refuses; it never falls back to an older row or plaintext.
The strict detail proof is only a candidate for later review, not a mounted
HTTP endpoint. Current latest-row timestamp ties are still nondeterministic;
the existing order was preserved, and any tie policy must be separately
reviewed rather than silently changing the verification chosen.

Added a bounded test-only count-only census of all identity-verification
rows under read-only repeatable read / row_security=off. Public-qualified
native table, integer PK, nullable UUID parent FK, sidecar PK/cascade FK,
exact protected columns and types, enabled full-row invalidation trigger,
security definer and fixed search_path are checked. Test-only scope proof
counts verified current, retired, missing, invalid, absent-on-nonverified
and orphan rows, plus exact extra-row exhaustion witness; capped metadata/
ciphertext, bounded time and statements, no raw name/ID/key output. A
filtered role refuses rather than falsely certifying an empty table.
The trigger identity/posture is not a function-body checksum; actual live
ACLs, trigger body, migration evidence, role and unfiltered session
uniqueness must be independently reviewed.

The native PostgreSQL 16 test runs actual 011/035 identity migrations,
the exact identity-table extension portion of 671, 797, the verified-name
shadow migration, the exact two webhook UPDATE statements and original
owner-detail SQL. It uses disposable fixture-only keys and restricted
read/filtered roles. A current fixture name matches the unchanged
owner status SQL exactly; cross-owner and transplanted reads, oversized
metadata, retained nonverified name, missing/ambiguous verified evidence,
retired generation, incomplete coverage, temp-table shadow, RLS filtering
and disabled trigger/nullable ciphertext drift deny. The actual existing
`getDiditSummary` service returns only its normalized name-match boolean
(no name or provider session), and the existing manage_settings admin
route/auth and no-store response contract are checked statically. Mounted
auth/admin acceptance, strict name-reader integration and privilege
serialization are **not** claimed. The required protected CI native test
passed locally 2/2 (no skips).

Remaining blockers: the unmounted receipt/provider/eligibility transaction
and nonunique Didit session race are unchanged. A read-only snapshot can
prove only observed duplicate state, not absence of a future concurrent
duplicate. Existing historical materialized/ownerless/ambiguous or
nonverified retained names and verified-null names are separate evidence
issues; reconcile before mounting a strict reader. Admin summary and
sanctions use their own latest-row/status/order semantics, and only the
existing admin summary's minimal DTO is tested here. No sanctions provider
was called, screening payload or decision altered, identity name or DOB
plaintext retired, identity hash rotated, or live keys/data queried.
W9 TIN is already encrypted using its original user binding; W9 legal and
business names, IP/address/signature and tax retained-data scope are
independent and not included or modified in this identity-name candidate.

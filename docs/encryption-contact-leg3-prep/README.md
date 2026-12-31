# Canonical users-contact leg 3 planning reconciliation — OFF, no runtime migration

Reviewed exact default `1f9519130daee2e8e95f4c65eff816b266aa1912`. Historical #1487 exact head `e240de284ac65879fc27bae827fc6dd28ecf7e96`, incremental base `99c7578fc398a3a1d658c8168ed60bca648cdd97` (not a default ancestor). The original branch's 34 incremental paths are preserved in that branch: 13 new, 3 unchanged baseline and 18 files subsequently modified in default. The old runtime alternatives, DDL prototypes and old broad coverage tests are **not transferred as implementation evidence**. No runtime writer, registry, migration, key, current source gate, SQL data read, sweep, or production activation changed. This is a planning-only derivative with newly verified current source dependencies.

## Delta from the already-landed contracts

Read the existing [leg 2 review](../encryption-users-contact-leg2-2026-12-26.md), [readiness contract](../encryption-users-contact-readiness.md), [successor generation](../users-contact-successor-generation.md), [writer accounting](../users-contact-writer-coverage-contract.md), [blind-index matrix](../blind-index-rotation-readiness.md) and [key continuity](../bootstrap-keyring-continuity-proof.md). They remain authoritative for current source. [inventory.json](inventory.json) accounts for the current 21 ordinary canonical logical sites, 20 staged successor candidates (broad sweeper unresolved), separately isolated practice site 1/1, and the erasure paths. These are not proven leg3 writer variants; **0 transferred**, no complete operational coverage. Lexical counts were checked against exact current source and the existing accounting contract.

The actual current-default gates `userContactReadActivation.encryptedReads` and every literal in `userContactSuccessorActivation` are false. There is no live leg3 source switch. The old proposed hard-off writer projection is adapted only in a test fixture, not a runtime module. The isolated practice writer must remain a separate database, storage, reader/writer and fixture proof: it cannot count as ordinary product coverage. Continue to preserve metadata/field classifications and existing 5,613 debt columns until separately approved removal; aliases `phone_number`, `phone_e164`, pending registrations, other retained contact copies and independent root families are not made encrypted by retiring users.email/phone.

## Why the historical runtime patch is not merge-safe

The exact incremental-base merge-tree has seven textual conflicts; even automatically merged writer hunks require per-site behavioral proof. Do not solve by choosing the old branch's version.

| Current path | Preserve and reconcile individually |
|---|---|
| authController | Current `finishUserContactSuccessorWrite`, street encryption `afterStreetWrite`, current address projection `address.zip_code`; never restore old pending address SQL. |
| helperRegistrationController | Preserve current `runUserContactSourceWrite` wrapper, consent/onboarding and address projection; stage only the new column/parameter shape inside the existing transaction. |
| superAdminController and userModel | Preserve exact transaction/authorization `runUserContactSourceWrite` and returned binding checks. |
| superAdminUserController | Existing local `contactWrite` is a merged contact tuple for successor hook, not the historical mode helper. Avoid shadowing it. Preserve mutation list, row lock, original values, audit, sidecar binding, and current D-3100 actual legacy behavior. |
| userContactRestoration | Preserve required internal `written` tuple, current two-person/exact-state/pseudonymization/maker-checker, scheduled expiry and strict restore boundary; historical retained-admin strict branch must not change eligibility or turn unknown nulls into proven missing phones. Full future verified active + legitimately recoverable-admin-deleted proof remains necessary; current sweep excludes deleted. |
| smsNotificationService | Preserve verification boundary with OTP failure accounting; practice mock capture conditions and current successor hooks. Never send a verification or provider message during testing. |

Audit all other current writers, including separate OTP legacy/candidate bodies, erasure key-independent nulling/tombstones, encrypted street/address data, strict branches, audit/transactions and practice guards. Retire old broad sweeper/readiness paths only when a replacement proof exists; legacy comparison is currently needed for current-root and successor correctness. Do not declare coverage from query strings, helper counts or local fixture success.

## Unresolved physical schema dependencies

[Catalog review SQL](catalog-readiness.sql) is metadata-only design, not executed. Unlike the old #1487 prototype, it explicitly enumerates the current sidecar's trigger functions, owner, ACL, security-definer, search path and exact identity. It is not a data query and does not establish live catalog readiness. A separately approved actual catalog review must cover dependency objects, dynamic routine bodies, external callers/restore tools, index predicates and ACLs.

- Current immutable migration `20261227051400_users_contact_successor_indexes.sql` defines `invalidate_users_contact_successor()` with OLD/NEW canonical email and phone comparisons plus ciphertext, old HMAC and lifecycle changes. Its SECURITY DEFINER invalidation and exact sidecar FK/guard/uniqueness cannot be silently removed or weakened. Existing `userContactSuccessor.js` proof SELECT explicitly selects u.email/u.phone and computes `users_internal_system_classification(u.email)`; context validation currently requires plaintext concordance, exact current contact key, old root/probe. Before any future drop, decide whether to finish independent successor rollout first or derive a new non-plaintext proof on authenticated ciphertext and current/next indexes, with explicit generation retention. Prove update/erase/restore invalidation and old/new uniqueness under actual restricted logins and transaction races. Do not apply the historical metadata prototype alone.
- The old `NOT NULL UNIQUE` email, lower-email index, `register_user`, `user_effective_tier`, verification and country-confirmation triggers and internal-domain classification still use canonical legacy fields. The historical `phone-evidence-bridge.prototype.sql` proposed a nullable phone-shape flag, exact legacy predicate and pre-cutover derivation. That is a future *additive* review, not approved SQL; prove same normalized phone and state/ZIP/sticky confirmed semantics. The historical metadata-replacement prototype is stale and explicitly **not executable against this default**. A reviewed replacement needs a full currently applicable schema-native test, exact authorized grants/ownership and independent catalog diff. No CASCADE, no history rewrite.
- The current source-only key continuity wrap design preserves active bootstrap key IDs. It is not a new contact DEK rotation or BI rebuild. Future strict encrypted-only posture in historical #1487 required an explicit wrapped KEK, a nonbootstrap active contact DEK and dedicated BI. Separately prove retained legacy keys/BI roots and generation-bound data before considering that policy. Synthetic fixture confirms explicit wrapper with preserved bootstrap IDs still fails that posture; no implication about current actual private keys.

## Safe next source/owner stages

1. Finish current contact proof prerequisites under the landed exact contracts: current-key/sweep/whole census authorization, encrypted recoverable admin retention, complete reader and current writer evidence, exact backup and restored snapshot and controlled legacy→strict read release. No sweep, proof flag, rotation or read/write activation requested by this planning checkpoint.
2. Separate additive metadata bridge source PR with immutable history, current schema/role proof and full native PostgreSQL rehearsals. Verify the reversible prerequisite under old dual-writers; no canonical constraint relaxation or drop yet. Exact physical schema, all ordinary writer + separately scoped practice/runtime paths reconciled; use tested transaction/OTP/restoration boundaries, current migration ordering, and independent sidecar policy.
3. Separate strict-writer source release with coordinated old/new drain, backup/restore, strict read already verified, verified full metadata and identity equivalence, legacy NOT NULL/trigger compatibility, current root and successor retention and explicit owner authority. Do not use a fixture factory as a switch. Post-write proof cannot depend on stale plaintext. A failed gate keeps existing state; no rollback to legacy read after new strict-only writes without verified recovery of new state.
4. Only after all preceding live evidence, separate owner decision and exact reviewed destructive SQL with RESTRICT, no hidden dependencies and recoverable current data. Update canonical registry by exactly those two retired fields/debt entries at that later approved migration, and independently prove no reappearance. This planning branch changes neither runtime nor schema and proves none of these execution gates.

## Local synthetic planning evidence

Run `node --test server/__tests__/fixtures/contactLeg3/planning.test.cjs`. Test-only fixture exercises the hard-OFF existing gates, pure historical metadata projection, absent-vs-false phone, distinct explicit-wrapped/bootstrap/nonbootstrap posture using new synthetic keys, current authenticated row/BI mismatches, current sidecar SQL references and preserved registry. It accepts no DB connection, commands, caller-controlled SQL, provider, activated environment, or actual production data. It is not a census or approval; no operator action is implemented. Retained/deleted cases are deliberately excluded from the synthetic tuple helper (not cleared/accepted), and remain a separate exact authorization and evidence prerequisite.

### Additive phone-shape bridge candidate

The native PostgreSQL 16 catalog of the authenticated offline current release
confirmed canonical column dependencies: email uniqueness and lower-email
index, user_effective_tier view, internal-domain and re-verification triggers;
phone country-confirmation trigger. The whole-row and function-body inventory
also includes updated_at and contact-successor invalidation, so a bulk UPDATE
backfill is not a metadata-only operation.

Use a **stored generated boolean** as the reversible legacy-writer bridge
instead of adding a nullable ordinary column and backfilling every row with
UPDATE: `server/staging/contact-leg3/phone-shape-generated-bridge.sql`.
This preserves the existing exact phone-shape predicate, cannot be directly
forged by a legacy writer, and preserves all other row values. It requires a
table rewrite and an exclusive lock, hence a controlled schema release.
Nothing is added to active migrations and no runtime caller is changed here.

On a network-isolated memory-backed PG16 restore of the authenticated current
backup, the rollback-only proof file verified every existing row was
unchanged except the new marker, rejected attempted direct marker assignment,
matched the existing full country-evidence predicate on varied synthetic
phones, and confirmed that PostgreSQL 16 DROP EXPRESSION retained the stored
values. Rollback removed the candidate column. No actual production row,
schema, trigger, credential, gate, or key changed.

A later strict writer release would need to detach the generated expression
and install the complete authenticated writer/metadata guard in the same
controlled schema transaction. Until then no strict writer can write that
marker; it is not authorization to relax email constraints, drop phone,
replace country/verification/successor triggers, or retire plaintext.

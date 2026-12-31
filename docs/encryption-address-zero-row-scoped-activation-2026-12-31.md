# Four address-family configured release candidate (not deployed)

Direct child of the protected source-OFF combined address candidate #1668
at 51ae3108b165df9a5d38441a4726b16eafcb5dff. This prospective source
release configures only four previously staged writer + strict reader gates.
No database schema, classification, data or keys changed; no live
application, production database, provider or deployment accessed.

| Existing source family | New writer/read posture | Owner maintenance |
| --- | --- | --- |
| business_clients.address_line | true / true | false |
| direct_customer_locations.address_line1, address_line2, postal_code | true / true | false |
| customer_saved_locations.label, address, entry_instructions, private_notes | true / true | false |
| user_homes.address, zip | true / true | false |

All other address/private field families, owner maintenance gates,
plaintext retirement and existing provider/role/financial policies remain
unchanged. The original plaintext fields **remain present** and are written
atomically with their authenticated successors during this bridge. This
does not claim whole-table encryption, plaintext retirement or all address
protection. Strict readers return the same authorized DTO and never fall
back to plaintext. CRM preflight additionally enforces explicit
nonbootstrap address DEK distinct from KEK/legacy material and other
generations, canonical v2/full-tag and current-generation strict reads/
prior-row congruence, consistent with the other three cohorts. Its owner
maintenance can still independently inspect retired generations when later
reviewed, but remains OFF.

## Mandatory release fence (not evidence of activation)

The coordinator previously performed a read-only repeatable-read count-only
production census: all four canonical tables had zero rows, and 28
address-purpose ciphertext columns in 18 tables had zero non-NULL values.
That prior evidence is not a permanent invariant, and this branch did not
repeat or access it. Before **any merge that can auto-deploy**, establish
all of the following under explicit owner approval:

1. Confirm the exact approved source commit, all required protected CI, native
   fixtures and relevant mounted/role acceptance, and verified recovery backup.
2. Confirm current deployed schema and runtime role privileges for exact
   canonical source and sidecar columns, sequences, owner/tenant FK,
   invalidation function bodies/triggers, full strict read and lock/write
   scope; production verification must not be RLS-filtered. Do not add
   blanket admin/repair allowances. Customer-delegate and business roles
   must not be broadened. CRM request-start authority/cache freshness and
   in-flight revocation review remain separate; no atomic-new policy claim.
3. Have the authorized key operator provision and authenticate the dedicated
   nonbootstrap address-purpose key while preserving all original keys/
   generations and HMAC/index continuity, encrypted recovery and rollback
   package. Verify exact candidate key separately; no key identifier or
   material is embedded in this branch. Missing or bootstrap key will fail
   closed, including empty strict list/preflight and linked Life sections.
4. Fence all writers/worker/processes and any other DB write clients,
   prevent auto-release drift, recheck the exact authenticated unfiltered
   zero-row snapshot for all four canonical tables and zero sidecars/
   shadows, and reconcile the wider address-purpose registry coverage and
   key continuity against current schema. If *any* row appears, stop and
   re-plan staged-only writer release plus reviewed bounded backfill and
   full current-generation congruence. Never simply flip strict on over
   a newly populated legacy table.
5. Deploy the approved key+source while traffic/writers are fenced, verify
   both read/write compatibility and exact scope, confirm no old writer can
   insert a legacy-only row, and verify encrypted backup/recovery and live
   health before reopening. Retain prior source and all keys/fields as
   rollback material. An explicit rollback to old writer must fence writes
   again; old writers may invalidate or leave stale sidecars. Reopen only
   after authority and verification evidence, not this source draft alone.

There is no reason to enable owner maintenance in a proven fenced
zero-row cutover. Any nonzero case or future generation rotation is a
separate reviewed operation, not automatically accepted by this commit.

## Local evidence and limits

All four existing native route/maintenance fixtures exercise the exact
configured source posture on fresh zero-row synthetic schema before
historical fixture phases. Strict configured creates/readbacks and scoped
updates, missing key or failed sidecar rollback, exact owner/tenant
ciphertext binding, native restricted role and retention/legacy scenarios
remain exercised. CRM uses the literal configured module without
substitution; Direct/Home fixtures set local phase gates to the actual
configured literals and Saved Location delegates its configured phase to
the real exported source methods. Existing historical fixture phases still
explicitly choose old mode locally. No global test setup gate mock was
introduced. Existing group1/2 actual migrated-suite tests use dedicated
synthetic keyrings, and scope-only tests preserve their permission checks.

Required CRM native tests 2/2 and seven focused Jest suites 39 passed,
one optional PGlite skip; actual scoped zero-row, owner/strict read/write
and rollback evidence included. The additional broad fixture-suite run was blocked locally by an unreadable iCloud-hosted dependency; full protected CI must run those fixtures and resolve any further regression before merging. Full protected CI and mounted/production
scope, actual dedicated key and final zero-row traffic fence are still
**not verified by this branch**. Other broader private fields, including
precise home coordinates, cache/geocoder/lookup URL boundaries, tax,
messaging and uploads remain outside. No plaintext retirement,
irreversible user data change or live cutover authorized by this draft.

# JSONB source inventory: static triage, not cutover evidence

This snapshot is generated from the registry and server source only. No production payload, database value, secret, or actual user data is read. It enumerates every JSONB field (not only debt) and conservatively lists candidate source files, possible direct SQL readers/writers, and table-only SQL that needs review for wildcard or dynamic paths.

Snapshot: 553 JSONB fields across the locally prepared cumulative payout statement proof, standalone appointment and PO address plus previous source stages (2,244 static server source files). 551 still have the registry's unclassified-pending-jsonb-phase key-path status and two have strict-envelope-staged-source-off status. Twelve have no static candidate in this scan; this is not evidence those fields are unused. Some marked pending have code-side field stages already; these flags are intentionally not a measure of verified ciphertext coverage.

Regenerate locally:

    node server/scripts/generateJsonbSourceInventory.js docs/encryption-jsonb-source-inventory.json

For each candidate, trace the real writer, exact sensitive key path/type/null/order, authorized reader projection, SQL view/index/filter/aggregate dependencies, historical scope, and keyring/AAD. Then test additive typed envelopes, stale-source invalidation, bounded owner proof and dual-read staging on a disposable database. Table/column co-occurrence is not data-flow evidence. Do not enable a strict gate or retire old fields on the strength of this inventory. Preserve existing non-sensitive queries and separately resolve any mixed-subject erasure, full-text, cache, external provider or immutable audit-copy constraints.

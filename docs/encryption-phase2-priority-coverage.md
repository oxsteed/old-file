# Priority encryption backlog: verified code-side coverage

Snapshot **2026-12-27 16:19 UTC**. This is a code/schema audit and delivery tracker, **not** a production data census, production completion, or activation approval. The protected default at the snapshot is `9714a25b2` (76 classified encrypted columns); the locally tested cumulative integration contains 131 classified encrypted columns and additional unmerged stages. The authoritative debt baseline remains **5,613** source columns across all registry phases. No plaintext retirement is credited for an additive shadow or a successful synthetic fixture.

The four exact priority phase tags contain 182 legacy source columns. The [field-level snapshot](encryption-phase2-priority-coverage.json) enumerates each exact classification and reviewed release reference.

| Exact phase tag | Source columns | Code or archive stage | Owner-proof / classification review only | No stage mapped |
|---|---:|---:|---:|---:|
| phase2-identity-tax | 18 | 9 | 9 | 0 |
| phase2-address | 130 | 21 | 2 | 107 |
| phase2-payroll-payout | 27 | 10 | 2 | 15 |
| phase2-background | 7 | 7 | 0 | 0 |
| **Total** | **182** | **47** | **13** | **122** |

Seventeen source columns have source-off code or archive stages on protected default. Thirty more have locally tested code stages; thirteen have independent proof or classification-review work, not verified production encryption. All 18 identity-tax and seven background-tagged fields now have mapped code, archive, proof, or classification review; the latter is not an approval to reclassify. No production backfill or cutover is inferred. Newer source-disabled contact successor, pending-registration successor, booking update email successor, guest transition queue bodies and support AI draft stages fall outside these four exact phase tags; they do not change the priority-field counts or reduce plaintext debt. The other 5,431 debt entries have different phase tags, not a completed or waived classification. This snapshot is not policy or a replacement for the frozen-debt CI gate.

## Sequence for remaining priority fields

- Identity: owner proof for existing work-agreement signer evidence, EIN, vehicle plate, Verify birth year and W9 signature; operational digest/scanner-label classification requires an explicit policy decision. Sanctions arrays, franchise/SOP object pointers, license and legal signature stages remain source-off.
- Address: private customer/household addresses first, then legally scoped IP audit and sensitive coordinate fields. Login agreement IP is newly staged source-off; legal acceptance IP is proof-only due to the canonical document-ID mismatch and immutable raw audit mirror. Private user street lines and credit-card shipping have exact source-off shadows; tool terms IP preserves both consent paths. Dormant customer policy IP is proof-only. ZIP remains mixed region/geography, not staged. Pooled-participant, warehouse-delivery and bounded stored-stop exact address shadows remain source-off; job address is source design only, with exact reveal, revision and appointment mirrors blocking cutover; unresolved guest/retained financial record lifecycle coverage blocks activation. Preserve geospatial queries, exact coordinates, address masking, and access-marker semantics. Do not treat public business locations, postal reference data, or state/control markers as private free text without source review.
- Payroll/payout: private display-only metadata ahead of immutable calculation snapshots, advertised rates, routing fields, pending registration and location overrides. Location rate is only a partial default-null writer stage; immutable historical shift wage is proof-only. Existing arithmetic, currency, provider identity, reconciliation, role and scope rules remain unchanged. Do not infer a destination account from a display label or truncate a BIGINT. Bank code has a source-off exact routing-mirror stage; canonical routing/export duplicate-integrity proof remains pending. Bank reference is proof-only due settlement and immutable audit dependencies.
- Background: all seven exact tagged fields have a staged bridge or archive plan; provider mirrors, audit evidence, downstream retention and production proof remain separate blockers.

A candidate is not counted until reviewed and frozen. SQL/route verification uses synthetic disposable data only.

The owner evidence and activation sequence remains [the production checklist](encryption-owner-production-checklist.md). Never use these counts as approval to rotate a key, activate a source gate, drop a column or alter production retention. Message full-text/search, retained uploads and JSONB keys are independently tracked; their code stages do not imply protected historical copies or user-facing search parity.

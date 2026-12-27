# Priority encryption backlog: verified code-side coverage

Snapshot **2026-12-27 05:05 UTC**. This is a code/schema audit and delivery tracker, **not** a production data census, production completion, or activation approval. The protected default at the snapshot is `a98ea147`. The staged integration includes later local changes; the authoritative debt baseline is still **5,613** source columns across all registry phases. No plaintext retirement is credited for an additive shadow or a successful synthetic fixture.

The four exact priority phase tags contain 182 legacy source columns. The [field-level snapshot](encryption-phase2-priority-coverage.json) enumerates every one with its exact classification and reviewed release reference.

| Exact phase tag | Source columns | Code or archive stage | Owner-proof only | No stage mapped |
|---|---:|---:|---:|---:|
| phase2-identity-tax | 18 | 4 | 4 | 10 |
| phase2-address | 130 | 2 | 0 | 128 |
| phase2-payroll-payout | 27 | 5 | 0 | 22 |
| phase2-background | 7 | 7 | 0 | 0 |
| **Total** | **182** | **18** | **4** | **160** |

Four source columns in the code column are source-off stages on protected default (vendor license and three background provider identifiers); all other mapped references are draft/local code, archive stages or owner-proof tools. No production backfill or cutover is inferred. The other 5,431 debt entries have different phase tags, not a completed or waived classification. This snapshot is not a policy registry or a replacement for the frozen-debt CI gate.

## Risk-informed sequence for the remaining priority fields

- Identity: independently review legacy work-agreement signer evidence, sanctions date arrays and their screening snapshots, franchise/SOP signature object references, and two suspected operational mis-tags (search-result change digest and malware scanner label). Evidence and legal/retention semantics are immutable unless the owner separately approves changes.
- Address: 23 IP audit/session/consent fields; 48 coordinate fields (including live tracking, safety and geographic query anchors); 59 other street/postal/control fields, two prepared. Start with private tax/account/household addresses and tenant-scoped customer data. Preserve geospatial queries, exact coordinates, address masking, and access-marker semantics. Do not treat public business locations, postal reference data, or state/control markers as private free text without a source review.
- Payroll/payout: distinguish advertised public rates and rate-search queries, immutable calculation snapshots, private payout metadata, pending registration and location overrides. Existing arithmetic, currency, provider identity, reconciliation, role and scope rules remain unchanged. Do not infer a payout destination account from a display label or truncate a BIGINT.
- Background: all seven exact tagged fields have a staged bridge or archive plan; provider mirrors, audit evidence, downstream retention and production proof remain separate blockers.

Next narrow code candidates are W9 address, Direct saved locations, user homes, existing work-agreement signer evidence, and legacy payout display metadata. A candidate is not counted until reviewed and frozen. SQL/route verification uses synthetic disposable data only.

The owner evidence and activation sequence remains [the production checklist](encryption-owner-production-checklist.md). Never use these counts as approval to rotate a key, activate a source gate, drop a column or alter production retention. Message full-text/search, retained uploads and JSONB keys are independently tracked; their code stages do not imply protected historical copies or user-facing search parity.

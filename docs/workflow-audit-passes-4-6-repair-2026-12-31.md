# Workflow audit repair — passes four through six

Base: `f37bfd25a7459e75789bd488b335cb714fb10059`, the six-pass audit revision. This is a review candidate, not a production deployment or live incident census.

## Disposition

The supplied 221-item register had 89 open (63 P1, 26 P2), 3 incomplete/partial code paths, 1 physical-terminal verification gap (NT1), 7 passing targeted controls, and 121 historical repairs without individual pass-six revalidation. This candidate implements targeted changes for the 92 open/partial code-action entries; the physical terminal requires real reader/operator runtime verification. Do not equate focused synthetic tests or hosted CI with live production proof.

### Seven reviewed workstreams

| Scope | IDs | Verification and limits |
|---|---|---|
| Messaging and disputes (19) | DS61–DS68, RD61–RD63, GI61–GI65, SM61–SM63 | Mounted scoped case/draft/race/retry/history tests, dispute notification/authorization tests, real PostgreSQL guest history/reply and isolated SQL retry fixtures. Exact same recorded request can recover after case resolution without new write/notification; changed/new requests are rejected. Guest read cursors bounded to returned rows, current assignment checked under lock. |
| Support (17) | SQ41–SQ48, SH41–SH44, SP61–SP62, EM51, SS51, SA51 | Fully migrated disposable PostgreSQL queue capacity/routing, shift identity and late replay, interrupted accepted-provider finalization, configured break and manager/reminder tests. Added fields containing subjects, break labels and replay snapshots are row-bound encrypted; no new named plaintext debt. Existing staff time clocks are separate API paths; missing shift/break IDs are safely rejected at the support-only API. Actual provider traffic not used. |
| Jobs, quotes, careers, helpers (12) | MQ41–MQ43, HI41, CA1, JB3, HC61–HC62, JM51, SK51–SK53 | Mounted quote recovery and My Careers live older-history read/pagination, immutable keyset traversal, receipt schema, actual migrated PostgreSQL/PostGIS matcher and skill/profile routes. Retry matching exposed as authorized owner API; not a new UI control. |
| Restaurant/commerce (11) | CT41–CT42, TC41–TC45, RH51, RO61–RO62, PO5 | Real migrated PostgreSQL 25/25, mounted/offline 10 checks, 147 focused server regressions. Changed approval notes conflict rather than disappear; revoked links retain history under existing deletion rules. Permanent closed-drawer rejection can be held only through manager authorization/evidence; unrelated later entries can progress, no receipt/payment for held entry, same-order ordering retained, ambiguous/transient stays fail closed. No live payment or provider traffic. |
| Scheduling/logistics/clinic (11) | CL41–CL43, CS51, PN51–PN52, NS51, LT61–LT62, WO61, WH1 | Mounted clinic overlapping loads and native migrated SQL transition/rollback, publish/hold expiry, no-show durable UUID recipient notification path with exact PostgreSQL microsecond acknowledgement. Warehouse initial overview bounded with exact 12,001-row fixture; explicit legacy configuration panels still load fuller details. |
| Data, reporting, moderation (17) | BL51, BR51, LG51–LG52, RV51–RV52, MR61–MR63, TX51–TX52, MB51–MB52, LD51–LD53, RC51 | Native actual handlers 13 grouped scenarios (including failure/rollback and multi-currency input), lead/tax mounted tests. Lead-note encryption bound to unique note ID and lead; ciphertext swap rejected. Invite creation/listing records pending, not actual provider delivery. Tax reports per ledger currency; no invented cross-currency aggregate. Mobile/native clients not independently instrumented. |
| Public startup/discovery (5) | PU51–PU52, MP51–MP53 | Mounted Arabic/French/English/other locale fallback and keyboard retry/delayed-entry takeover under strict CSP, independent catalog recovery across actors, native marketplace route tests. Existing production build, TypeScript, client route/PWA budgets retained in focused lane. Actual screen-reader pronunciation not tested. |

## Integration and acceptance

- Forward/additive migrations only; the previous 1,654 migrations were not revised. Tests that require synthetic global sweeps or catalog clearing use separate randomized, owned loopback databases cloned from the migrated CI statement database, and remove only their own clones. Required shared native suites use scoped/rolled-back synthetic fixtures. No production data, external sends, payments, merge, or deployment by this repair.
- CI's required native suite assertion includes support routing, exact booking/skill/PostGIS, guest inquiry and messaging retry scenarios; unsharded native scheduling, data and public workflows run separately.
- The combined registry is regenerated from the complete migration set and compared to the base's exact 5,600 named plaintext debt entries. Three new sensitive support fields and lead notes use row-bound authenticated ciphertext.
- The PR body records integrated checks and any outstanding hosted checks. Do not call an unmerged, unvalidated release production-complete. Real-device NT1 remains separate; historical items require additional individual revalidation if their correctness must be certified.

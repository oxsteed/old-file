# Station service continuity and exception review

This local successor starts at `7844677bb3da1175863998c9d63370e5aeff2225`. It reuses the [staffed Station desk](staffed-station-evidence.md). The four review items below have **partial source evidence**. All four still require operational acceptance.

[The only online entry point for this batch](../server/staging/staffed-station/desk.js) is the unmounted test function `review`. It checks the test environment, private database name and exact disposable PostgreSQL socket. It serializes on the existing site link before resolving the duty, device, live shift, store, membership, current permissions and training. A ready shift and a named lead are required. Existing guest, pending handover and closed phases block review. The harness supplies identity and simulated service observations. Neither is a trusted external attestation.

[The additional SQL](../server/staging/staffed-station/continuity.sql) is outside the migration runner. It adds immutable evidence with no runtime grants. There are no changes to S07, the live finder, production roles, activation, cash or stock paths.

## S02 · Service availability

The existing [Credit finder](../server/services/creditStationsService.js#L1265-L1295) presents flags and digital inventory. [Parcel discovery](../server/services/oxsteedLogisticsService.js#L474-L484) lists active sites. Neither establishes current physical capacity.

[The fixture projection](../server/staging/staffed-station/availability.js) tests food, pickup and Haiti cash-out independently. Each input belongs to the exact site and desk revision. It needs an explicit schedule, holiday state, pause state, acceptance signal, eligible duty and device evidence. A pickup candidate additionally needs space evidence. A cash-out candidate additionally needs the canonical flag and explicit HTG evidence. No wallet balance is treated as cash in a drawer.

- A paused cash-out desk and full depot can coexist with a food candidate. Only a different, same-country pickup candidate can be suggested. Contradictory pause evidence wins. Suggestions never redirect a shipment.
- Missing, future, stale, expired or contradictory inputs cannot establish readiness. The test feed has a one-minute maximum observation window. The projection lasts at most five seconds and is bounded by earlier evidence, assignment and training expiries. These are fixture limits. Refresh before any real interaction.
- Still needed are authenticated service-specific signals, monitored device health, capacity and physical cash verification, pause ownership and propagation, approved holiday calendars and freshness policies. Customer discovery, accessibility, language, landmarks and distance ranking need a separately reviewed interface. No department was paused or advertised by this work.

## S04 · Eligibility and reassignment

The [training lifecycle](../server/migrations/950_training_lifecycle_and_staff_documents.sql#L97-L110) supplies versioned attempts and expiry. The existing desk pins a particular completion, employee, module and store. The new review path additionally requires a finite unexpired completion for lead and worker. It deliberately withholds eligibility on missing expiry. This is a conservative fixture decision pending training policy.

[Routing](../server/staging/staffed-station/continuity.js) persists the original duty and each successor with the responsible lead and expected revision. An expired worker cannot submit or read work. A qualified lead can replace them without their login. A shift change leaves the former assignment visible to the next lead for reassignment. Duplicate requests acknowledge the original write. Concurrent replacements of the same revision have one winner.

A restaurant qualification proves no regulated capability. Sector-specific certification, agent registration, bond and tier review, inspection, suspension, renewal and training-room/class scheduling remain open. Expiry of the only supervisor before handover requires an independently approved recovery path.

## S08 · Exception references

| Evidence held internally | Checks and limits |
|---|---|
| [Shipment and destination arrival](../server/migrations/20261217110000_oxsteed_logistics_parcels.sql#L54-L115) | Require the shift's opening or accepted snapshot, matching destination and shipment, no pending handoff, and one exact `arrived_dest` event at that Station. Missing, changed or ambiguous evidence blocks new routing. Staff see only the opaque task and review status. [Logistics party rules](../server/services/oxsteedLogisticsService.js#L805-L850) cannot be inferred from POS roles. |
| [Restaurant case and order](../server/migrations/320_restaurant_support_cases.sql#L7-L16) | Require the case's exact order, restaurant and assigned location. Follow [case access](../server/controllers/restaurantSupportController.js#L250-L303), including archive exclusion. Require current `support.view` to see food references and `support.manage` plus lead scope to route them. Only an eligible subset of active statuses is considered. Preserve the case due time where supplied. |
| Offline submissions | An operator can review their own minimal submission statuses. The current lead can review the site's statuses. Missing evidence, source changes and stale revisions stay visible. |

[Support unification](../server/migrations/20261224060000_support_case_unification_phase1.sql#L170-L201) links migrated conversations to restaurant cases. It does not establish a pickup dispute's seller line or journal. A restaurant payment reference, transport escrow, similar names, amounts and timestamps cannot establish that relationship. No link is guessed. No notes, customer details, wallet entries, release decisions, payment claims or settlement actions are accepted here.

**The disputed pickup to exact payment check remains open.** It requires authoritative case, shipment, seller-line and ledger references, explicit Logistics and support entitlements, approved escalation owners and deadlines, and independent correction evidence. Appointments and stock movements also remain unlinked. The fixture has no dispute-resolution or financial command.

## S09 · Interrupted work

The [driver outbox](../client/src/components/delivery/driverOfflineOutbox.js#L1-L17) retains unresolved items. [Local Economy sync](../server/services/localEconomyService.js#L2100-L2168) scopes replay by submitter. [Restaurant offline permits](../server/services/restaurantTerminalOffline.js#L1-L20) have separate financial semantics. The Station fixture reuses the first two patterns with a smaller [submission allowlist](../server/staging/staffed-station/submission.js). It never imports payment permits or invokes another sector's commands.

- [A disposable SQLite outbox](../server/staging/staffed-station/outbox.cjs) persists only fixed draft reasons or scan references. Recovery is partitioned by business, site link, person, duty and bound device. A disconnect leaves work pending. Reopening the database and retrying a lost acknowledgement creates one server observation.
- Each reconnect rechecks the online desk. Reusing an ID with changed intent conflicts. A new ID cannot repeat the same parcel observation for the same duty and revision. A foreign parcel is never imported. A changed desk, missing arrival or changed shipment remains a review item. Lost authority keeps pending work local. An incoming worker cannot inherit the previous device user's submissions.
- The local store is a test double in the temporary cluster directory. It proves neither physical possession nor secure device storage. A deployed client still needs authenticated installation and capture provenance, privacy reset, safe retention and deletion, protected storage, recovery of stranded drafts, and supervisor conflict handling. An irreversible operation would require a separate fresh online authorization and canonical transaction. Neither offline nor online review can execute one.

## Verification and independent acceptance

Run `bash server/staging/staffed-station/test.sh` with PostgreSQL 16 tools, btree_gist, Node 22 and the existing server pg module. The sparse checkout used `NODE_PATH` pointing at the existing server dependencies. Each run creates a private socket-only cluster and removes its temporary directory. Node 22 reports its built-in SQLite implementation as experimental.

**74 passed, 0 failed, 0 skipped** on PostgreSQL 16.16 and Node 22.22.3. The original 42 checks ran alongside [32 new checks](../server/staging/staffed-station/continuityChecks.cjs). The latter comprise eight for S02, five for S04, seven for S08, eight for S09, two shared S08/S09 cases and two isolation checks.

The tests use synthetic contracts and the actual permission and store resolvers. They observe blocked independent PostgreSQL backends during training changes and device revocation, race replacements and retries, force a routing failure and check rollback, deny an unrelated PostgreSQL role, and compare upstream rows before and after rejected actions. Positive writes use the disposable owner. No runtime permission model or real installation is validated.

Independent review is required for authority, time limits, source ownership, privacy, role isolation, durable cross-sector references and any future schema or rollout. No migration slot was used. Browser, hardware, full production schema, hosted CI, providers, financial operations and physical custody were outside this run.

## Independent review and protected verification

The exact cloud source `340f5731b0a9ba985b8dcec1c1cf777047ca0e15` (tree `4a6a2347addb9ac9901c75333040b1f5412ca642`) was cherry-picked onto the independent first-batch CI successor and its staged files matched byte-for-byte. Native PostgreSQL/SQLite reproduction passed **74/74** with no skips. The existing protected staffed-Station step executes the extended harness through the same `desk.test.cjs` entry point; no additional CI route or permission is needed. Contact-read inventory now names the added synthetic test fixture's user-country update (no contact read).

Independent review found a bounded synthetic offline integrity gap: the original SQLite state column accepted arbitrary strings, and the device status getter could surface a corrupted local value such as `paid` or `released`. The reviewed successor permits only pending/conflict or the four review-only server outcomes, validates persisted request IDs and states even if a local/legacy file bypasses its CHECK, and refuses malformed acknowledgements or an acknowledgement for another request. The extra test bypasses SQLite's constraint deliberately to reproduce corruption, verifies all recovery entry points fail closed and no upstream observation is created, then restores pending and confirms ordinary replay. Final **75/75** native tests pass. A valid-looking local review state is still not trusted server, physical handoff or payment evidence; real local authentication, device storage isolation and expiry/retention are operational requirements.

The service-availability result is a short-lived fixture candidate, not an advertisement or sector permission. Observed qualification and grants are rechecked on the desk connection; unresolved upstream mutations, timing after observation, same-expiry replacement of device credentials, independent physical/cash attestations and concurrent permission-policy updates remain gates. Source references for food cases require current support scope; parcel task output withholds shipment and custody-event IDs. The fixture owner remains the only positive write principal, and bystander denial is not proof of production least privilege. Offline data is local review evidence only; unresolved submissions after handover, revocation or a lost device require an approved recovery workflow. No true settlement, dispatch, pickup, print or durable cross-sector dispute/financial link is asserted. No live route, migration, production roles, provider or money path was added.

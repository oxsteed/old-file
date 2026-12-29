# Parcel depot review evidence

This test-only successor starts at `340f5731b0a9ba985b8dcec1c1cf777047ca0e15`. The four review items have **partial source evidence**. No real parcel can be accepted, rerouted, released, returned, charged or refunded by this experiment.

## Boundary

The [existing Logistics service](../server/services/oxsteedLogisticsService.js#L793-L815) owns shipments and determines parties. [Shipment and custody event IDs](../server/migrations/20261217110000_oxsteed_logistics_parcels.sql#L54-L115) anchor the [supplemental observations](../server/staging/parcel-depot/evidence.sql). Each observation records a request, prior revision, scoped actor, device, site, timestamp, and exact upstream references. There is no new parcel status, custody owner, wallet entry or WMS quantity. No route, runtime grant, migration slot, activation or change to the assisted tracking reference is included.

The [review entry point](../server/staging/parcel-depot/depot.js#L316) runs only against a named disposable database and private test socket. [Synthetic inputs](../server/staging/parcel-depot/fixture.sql) supply identity bindings, quote snapshots, dimensions, scales, service positions, manifests, labels, seals, return authorizations and signature references. They are examples of required evidence. They establish no physical facts. The test uses Station owners for site actions because the current Logistics party check has no equivalent proven delegation to a staffed desk.

## Findings and tested behavior

### D03 · Intake and exact consent

[Creation](../server/services/oxsteedLogisticsService.js#L782-L786) records the sender and origin. [Intake](../server/services/oxsteedLogisticsService.js#L1103-L1197) can adjust the total, initiate a refund, update custody and record a reweigh. [Sender consent](../server/services/oxsteedLogisticsService.js#L978-L1026) can move money. None of those write functions run here.

The [intake proof](../server/staging/parcel-depot/depot.js#L60-L146) checks the origin, shipment, category, dimensions, weights, seal, device, scale, condition, photo consent, declared value, insurance, quote identity and expiry. It calls Logistics' existing prohibited-category and sender-reweigh-due helpers. The HTG example changes from 1,000 to 1,255 minor units. Only the named sender may acknowledge the exact 255 adjustment, same currency and revised total. Recipient fees remain separate. Changed terms, invalid amounts, unsupported partner payments and missing evidence block acceptance. No rate is calculated.

A pre-intake refusal can reference the original creation. Later cancellation or refusal retires a prospective hold and requests financial review. An acknowledgment proves neither funding nor a refund. An actual reweigh needs an immutable quote version retained before mutation, a trusted measurement and an authorized review before movement. Decreases, partner funding, refund amounts, claims, premium retention, label reprints, media handling and cancellation of real custody remain with the canonical services and require separate acceptance.

### D04 · Storage and alternate-site choice

A [whole-consignment hold](../server/staging/parcel-depot/depot.js#L89-L97) uses one site-specific shelf, cage or locker, with an ambient envelope, load limit and finite expiry. Missing limits and unsupported cold chain fail closed. A parcel lock precedes ordered station locks. The capacity read occurs after waiting under READ COMMITTED. The [fixture occupancy helper](../server/staging/parcel-depot/fixture-scope.sql) checks holds across shipment visibility boundaries and returns a boolean. Competing reservations cannot both win. A replay after expiry cannot renew a hold.

When the original site is full or closed, the fixture can record a same-country alternative, recipient choice and separate sender acknowledgment of the exact revised price. It checks alternative space again. The destination stays unchanged, and a preference never occupies an alternate position. Recipient choice and sender repricing are conservative test assumptions pending policy approval.

Real operation still needs an authoritative depot map, environmental controls, counts, misplaced-piece search, forecasts, inbound-to-occupied transitions and recovery after expiry. A revised destination must update the authoritative route and secure capacity atomically. A physical parcel must never lose its occupied space because a quote expired.

### D05 · Per-piece arrival and corrections

[Arrival](../server/services/oxsteedLogisticsService.js#L1480-L1505) and [handoff confirmation](../server/services/oxsteedLogisticsService.js#L1546-L1588) operate on a whole shipment. The [piece checks](../server/staging/parcel-depot/depot.js#L187-L229) require the canonical pending leg, dispatch and handoff events, assigned driver, matching destination, manifest cardinality, label, piece and seal. They consult the existing Logistics custody assessment and station-owner/driver conflict check.

Driver presentation represents manifest evidence. A destination operator separately records a scan or a missing piece. With two scans out of three, the third keeps its dispatch and driver references. A later correction cites the missing record and reason. The original record remains visible. Replays do not create a second observation. A later canonical arrival blocks further scans on the stale leg.

No piece actually changes hands. Authoritative manifests, calibrated or authenticated scanners, correction authority, claims and reconciliation across partial arrivals are still needed. In particular, the existing whole-shipment confirmation cannot be invoked for a partial receipt.

### D13 · Return evidence

[The current return action](../server/services/oxsteedLogisticsService.js#L1658-L1677) sets returned status and disputed escrow in one transaction. The experiment treats that event as a reference only. It requires a matching destination arrival and return, a separate fixture authorization and a sequence for each piece.

Destination authorization → departure → carrier acknowledgment → origin receipt → inspection → sender acknowledgment or authorized disposition.

Each terminal record requires a distinct evidence reference bound to the authorization, piece, parcel, person, site, action and inspection revision. Competing final acknowledgments cannot both succeed. The other pieces remain unresolved. The canonical escrow stays disputed.

The example covers a destination-origin route with the retained assigned driver. It needs a real pre-departure authorization and routing source, trusted signature verification, independent disposer eligibility, exception handling and canonical custody integration. A signature reference alone cannot establish redelivery or lawful disposition.

## Verification and review gates

Run `bash server/staging/parcel-depot/test.sh` with PostgreSQL 16 tools, Node 22 and the existing server pg dependency. The sparse checkout used `NODE_PATH` pointing at the existing server dependencies. The harness creates a separate socket-only PostgreSQL cluster, synthetic schema and restricted NOLOGIN roles. It removes its own temporary cluster on exit.

**32 passed, 0 failed, 0 skipped** on PostgreSQL 16.16 and Node 22.22.3. [Tests](../server/staging/parcel-depot/depot.test.cjs) cover two independently observed lock waiters, cross-scope capacity, rollback after insert, cancellation races, replay, expiry, wrong parties and parcels, partial receipt, correction history, stale legs, return sequence, signature substitution and competing acknowledgments. Restricted roles are denied upstream writes, observation modification and out-of-scope rows. No live endpoint, full migration chain, provider, physical device, browser or hosted CI was exercised.

The harness uses its owner to freeze synthetic inputs with compatible table locks and select an explicit restricted role before the evidence operation. All grants and row policies are confined to the private fixture. These test roles, locks and the cross-scope helper require independent design review before any integration. The entry point enforces sequencing. The fixture schema alone does not implement the full business state machine. No runtime role should be granted direct evidence insertion.

## Independent review and protected verification

Exact cloud commit `b1db4ba86317ccdd294fe401862fa8b4d8263c80` (tree `6352c8d9a3e3cf9e68189798ac183d4da722f33c`) reproduced **32/32** native tests before changes, reconciled on the independently reviewed Station continuity successor without touching the cloud checkout. The review confirmed exact safe-integer native minor amount and sender consent comparisons (not tariff computation or payment proof), whole-consignment prospective capacity under ordered advisory locks, alternate-site preference without route mutation/alternate hold, exact per-piece dispatch/pending/arrival/return anchors and immutable-reference replay without real custody, claim or financial action.

One concrete flaw was independently reproduced on the original candidate: the read-scope actor roles also had direct INSERT on the proof table. A destination actor's raw SQL could append a first `reserve` with no intake, sender consent, quote or capacity validation; the RLS policy accepted the otherwise scoped kind/actor/anchor, and the cross-scope occupancy boolean became true. Nothing physical moved, but a synthetic slot was incorrectly blocked. The corrected rehearsal makes actual caller LOGINs read-only under RLS and separates a non-superuser, non-owner trusted synthetic dispatcher LOGIN. Caller logins cannot SET ROLE to dispatcher, owner or another caller, execute append/lock functions, or append rows. The dispatcher itself has no direct INSERT or ownership/schema CREATE; it uses an explicitly selected scoped actor role for validation, then resets to its own login and calls an owner-definer append function. That function rechecks its trusted session, actor/device/site/visible shipment, action kind and anchor before appending. A no-login non-superuser owns the fixture schema/functions; PUBLIC execution is revoked and function search paths are fixed. A fixture-only lock function retains the original source locks without granting UPDATE/DDL to the dispatcher. The synthetic harness binds to its actual private socket/pinned database marker and exact runtime login. The adapter no longer selects `s.*`; explicit shipment columns exclude synthetic contact/pickup hash, and the caller column permissions also exclude them. Immutable proof records reject rewrites.

Final **33/33** native tests pass with no skips. The added regression uses an actual independent caller login, rejects the same forged reserve (slot remains unoccupied), rejects caller role escalation, owner/dispatcher function invocation and private columns, checks exact runtime and owner/function ACL, and then accepts legitimate synthetic inspect/consent/reserve through the trusted dispatcher. The earlier concurrency, source-change, return, exact replay and injected rollback tests remain intact. Protected CI now includes the separate native harness and rejects staged depot runtime/migration references. Existing contact-read inventory 2/2, live classification gate unchanged, YAML/config parse, JS/bash syntax and diff checks pass; no new users-contact candidate required.

This is a **trusted server dispatcher** boundary, not arbitrary-SQL production authorization. Its synthetic credential is privileged to select actor reads, acquire fixture locks and invoke a narrowly scoped append function; it must never be issued to callers. The JS adapter supplies the deeper sequence, amount, capacity, manifest and signature decisions. Raw dispatcher credentials are not an independently authenticated person and may bypass that application validation if compromised. Fixture-only role grants and SQL are not production ACL; even scoped raw synthetic observations include operational identifiers and quote evidence, and the real user-facing projection needs specific role/column/privacy review. Physical measurements, immutable pre-mutation quotes, actual depot position/thermal/occupied custody, safe transfer and correction authority, true return signature/disposition eligibility and separate escrow/refund/settlement remain unimplemented operational gates. No live grants, real parcel, external provider, live route, money or production migration was touched.

# Pricing fence: atomic controlled schema-first transaction proof

Source-only adapter on exact refreshed pricing candidate
`c12f30cfff2e9b07437ffc5d54ae0c0ff2e4cf94`. This is not the installed
release observer, not an executable production script, and not an actual
DDL/owner authorization. No live connection, build, credentials, provider,
or route operation is included. The existing ordinary zero-schema
coordinator, stopped-old money coordinator (equal schemas), and key-wrap
wrapper (old live while staging) do not implement this additive transaction.
The older `apply-reviewed-web-schema.cjs` DDL+marker helper does not
capture all-rule evidence under the same lock. Do not reuse its static
historical plan.

## Narrow reviewed adapter

`scripts/pricing-scope-schema-bridge.cjs` has no CLI, process.env, filesystem,
DB connect, shell, remote host or provider operation. It accepts only the
single exact pre-reviewed migration
`20261229124900_pricing_scope_publication_fence.sql`, exact SHA-256
`0888ffdc9a78fdcdc447a09b4eea95535c23025a00d657d5a0c099548c8538dd`.
No generic arbitrary SQL or user-supplied migration scope. The caller
must supply explicit bytes from the exact tested artifact (not a mutable
checkout), base/target catalog arrays `{filename,checksum}` for **all**
files from verified immutable Git objects/images, and independently pinned
source/target SHA/tree/digest/schema. It validates unique catalogs, exact
existing byte hashes/status, zero unknown or null-checksum marker, exactly
one additive file, exact expected target schema increment, complete
protected check report for the merged default (minimum 21 successes,
all required complete). It never baselines historical checksums.

Approval must be exact owner intent bound to base and target image/source
identities, tree, this filename/checksum, complete old stop, retained
fence on rollback, controller source SHA, scope
`pricing-publication-fence`. A boolean is only a validated receipt shape;
trusted operator must independently prove actual owner approval. The
adapter does not obtain it, cannot make mock proof real, and should not
be imported into an ordinary service or automated release.

### Expected operator interfaces

* `capturePricingBaseline({client,plan,baseCatalog,targetCatalog})`:
  explicit, already-connected read-only operator client after durable
  externally enforced writer exclusion. READ ONLY repeatable read;
  exact old markers and absence of pre-existing fence function/trigger;
  deterministic ordered JSONB SHA-256 over **every** rule and audit row
  including attribution and windows; count and max quote ID, count of
  published scoped rule rows. Never returns actual row values. Bounded
  10,000 rules / 100,000 audit rows and statement timeout. If over bound
  refuse; use a separately reviewed streamed ordered census. Quote counts
  signal unchanged snapshots under complete stop, not a cryptographic
  proof of every quote content. The independent baseline must be stored
  privately and bound to exact recovery/maintenance window, not inferred
  from same transaction after a write.
* `applyPricingFence({client,plan,approval,baseCatalog,targetCatalog,
  migrationBytes,expectedBaseline,ops})`: dedicated injected database
  session only, no pool hopping. `ops.proveGate(plan,{phase,
  schemaBackendPid})` must independently reverify exact default and
  protected CI, durable ordinary inhibit, all 7 ingress points closed
  (website/api/cloud-edge/mac-edge/cloud-direct/mac-direct/worker-direct),
  complete stopped-old listeners and pools, no unknown sessions/queued
  writes/competing migration, old worker stopped/provider drain,
  verified pre-backup and authenticated restore, exact old-code rollback
  image digest and single pinned schema compatibility manifest. Callback
  must be bounded and **must not query tables locked by this transaction**.
  During under-lock/after-commit phase it receives exact sanctioned backend
  PID to exclude only that session from drain census. The callback must
  derive evidence from trusted live/private controller sources, not merely
  echo the plan or synthetic fields. No host/provider access in adapter.
* `ops.record(record)`: separate trusted fsync durable maintenance journal
  returning true only after exact record persisted. Contains metadata and
  private baseline hashes/counts, no raw values. Persist pending schema
  transaction and pending COMMIT **before** effects, then independently
  verified postflight. Closure/inhibit is independent of this process,
  journal and DB lock lifetime. Missing/journal failure keeps closure.
* `ops.openIndependentReadClient()`: distinct already-connected session
  with release callback; same object or backend PID refused. Rechecks
  entire target marker catalog, exact all-rule/all-audit digests and
  counts, expected quote count/max, installed trigger/function fingerprint
  and ACL. Independent READ ONLY repeatable-read transaction. Both
  callbacks and DB driver must be bounded externally; a timeout cannot
  imply a remote operation didn't happen. Never send keys to logs.

### Exact transaction

After preflight and durable closure, acquire common transaction advisory
lock key 88421931 then **one same-session**
`LOCK TABLE public._migrations, public.pricing_quotes,
public.pricing_rule_audit, public.pricing_rules IN ACCESS EXCLUSIVE MODE NOWAIT`.
The full-stop requirement means this intentionally blocks even reads of those
tables for the short DDL; no separate connection holding a competing table
lock. Confirm actual four granted locks and same backend PID + xid,
exact pinned old marker catalog and no pre-existing fence function/trigger,
compare digest against independent preflight. Strip only the allowlisted
outer BEGIN/COMMIT wrapper from exact byte-verified migration, execute
its reviewed body, insert exact marker in same transaction, verify target
catalog/trigger type31/ordinary invoker/no PUBLIC execute/pinned search path
and raw-independent SHA-256 function fingerprint, compare unchanged data
again, re-prove external gate and same backend/xid/locks. Persist pending
COMMIT, commit, persist postflight pending, re-prove external closure,
run independent metadata-only readback. No automatic observer resume,
provider action, price publication or route opening; return metadata
`schema_verified_keep_closed`. Any precommit fault rolls back; failed/lost
COMMIT or postflight uncertainty preserves external closure and journals
reconciliation_required. **Never retry or issue automatic rollback after
attempting COMMIT**; inspect exact state first. Caller owns bounded
dedicated session cleanup without assuming transaction result.

`verifyRetainedRollbackSchema` is a separate read-only checksum/data
proof for a reviewed old-code rollback artifact with exact one-migration
compatibility allowlist. It **does not attest that old image actually runs**;
actual all-role old runtime identity/worker/ingress validation is separate.
It never removes fence or marker. Use during the same closed maintenance
window; it deliberately refuses changed pricing/audit/quote metadata.
Never attempt ordinary old image startup without compatibility manifest.

## Testing and remaining live prerequisites

`node --test scripts/pricing-scope-schema-bridge.test.cjs` uses only
synthetic injected mock clients, exact reviewed SQL bytes, state/journal
model. Five suites cover independent readback and retained-fence rollback,
read-only baseline, incorrect approval/checksum/catalog/default, competing
advisory/table locks, old marker/digest changes, DDL/marker failure,
wrong trigger, lock loss, gate failure, lost commit ACK and independent
postflight mismatch. No native database, Docker, provider or live state
is accessed by this successor. Earlier native pricing trigger fixture
was separate; this new **transaction adapter itself** still needs true
disposable PostgreSQL rehearsal, including actual lock mode, catalog
search_path representation, atomic DDL+marker failure and lost-ACK
recovery as appropriate. Fresh protected CI and exact default proof,
trusted host-specific operator transport, persistent gate/old process
drain, real backup/restore receipt, exact image/compatibility manifest,
owner authorization and controlled schema deployment are **not proven**
by these mocks. Schema-only proof is not full application rollout; keep
closed through actual target image/role readiness, sole worker handoff,
postbackup, verified Coolify history and separately approved resume.

For disabled clinic/practice releases this is a candidate **pattern**, not
a generic adapter: those require independent allowlisted migration set,
transaction compatibility, schema-specific invariant measurements (PHI
or sandbox isolation where relevant), rollback bridge, launch gate OFF
and native protected migration-chain proof. Do not use the pricing-only
checksum or pricing snapshots to authorize another schema or runtime.

### Hosted native PostgreSQL fixture

Protected CI's existing native PostgreSQL step now runs the mocked adapter
contract and `server/scripts/pricingScopeSchemaBridge.test.cjs` with only
`PATH` and `NODE_ENV=test`. The native suite starts one fresh PG16 socket-only
cluster with trust restricted to its private temporary directory, creates a
fresh database per scenario, applies the exact original registry and correction
SQL, and seeds synthetic scoped history, audit, immutable quote and exact base
markers. The fixture exercises:

- One actual transaction containing the reviewed DDL and checksum marker, with
  a different backend proving each of the four table locks and advisory lock
  unavailable and the uncommitted trigger invisible.
- Distinct backend readback, denied scoped mutation, and retained schema
  rollback compatibility metadata.
- Actual concurrent ROW EXCLUSIVE lock refusal, and journal refusal before
  COMMIT restoring both marker and trigger absence and the exact baseline.
- Real successful COMMIT with synthetic lost acknowledgement, same-backend
  readback disguised as a separate object, and a postcommit audit drift
  observed by the separate reader. Each refuses success and keeps maintenance
  closed; no automatic rollback or retry after COMMIT.

This is executable synthetic proof only, not a host gate, backup, owner approval,
provider drainage, exact image/rollback compatibility or production release.
Native execution is delegated to hosted CI; local source syntax and mocked
tests are not counted as a native pass.

### Pricing-specific stopped-old orchestration contract

`scripts/pricing-schema-first-orchestrator.cjs` is a source-only coordinator
with explicit injected trusted operations and journal; no CLI, default
transport, installed controller, SQL connection, provider, or activation.
It accepts only the exact one-migration pricing publication fence. A separate
owner approval binds exact base release identity, merged green target SHA/tree,
migration checksum, pinned controller, complete old stop, controlled sole
worker admission, retained-fence rollback, and public reopening. Candidate
source or matching synthetic values cannot authorize this operation.

The ordinary equal-schema controller cannot run it. Its `stage` and `handoff`
require an old healthy worker and both old/new app schema counts to agree.
Ordinary recovery also assumes unchanged schema. The source-only distinct
orchestrator verifies and journals these ordered operations:

1. Prove externally durable ordinary inhibition, exact current default/CI and
   existing serving base. Build exact target while old site is healthy using
   the existing build-only adapter; verify both ARM64 image identities and
   the separate retained-schema rollback artifact. A tiny rollback image
   from the exact old combined image may add only an approved migration
   compatibility manifest for this exact checksum. Its runtime catalog is
   still the old count, its physical DB count is the new count. Verify old
   code/entrypoint and all three roles on isolated restored schema; do not
   reuse the stale November web-only GHCR bridge recipe as a substitute.
2. Fresh three-location encrypted backup and separately authenticated restore
   bound to the exact old release; no ordinary backup receipt alone proves
   restore. Close authenticated persistent public edge responses and direct
   ingress. Initial public closure precedes graceful stop of all old web and
   worker roles, restart disabled, admission revoked, zero old/unknown DB
   sessions, jobs, queued DML, accepted requests, leases or unresolved
   provider traces. No provider calls, replay, or cancellation in this proof.
3. Confirm all seven ingress paths closed, capture independent baseline,
   call the frozen native-tested `applyPricingFence` through a separately
   trusted DB transport. Its internal lock and fsync precommit/commit/
   postflight journal are mandatory, not replaced by the parent stage
   journal. No target runtime before exact independently read schema proof.
4. Start private managed combined standby with no provider egress, active
   marker, admission or public/direct bypass. Recheck old drain and closure;
   admit the sole new worker under quarantine. Then start private delegated
   web roles (their bootstrap requires active worker, so no stale old
   fallback). Verify both exact new private origin identities plus active
   worker, target schema, old absence, unchanged activation gates.
5. Prefer fresh target backup under closure. The actual root backup producer
   must independently prove it can identify the private target; otherwise
   stop for explicit revised owner sequencing, not fabricated receipt or
   silent reopen. This implementation refuses any failed postbackup and
   keeps closed. Recheck default, closure, private readiness and old absence,
   reopen only exact target, verify all five actual readiness endpoints.
   Then publish normal truthful Coolify history (its verifier requires real
   live public endpoints); verify the exact live target once more. Healthy
   target with history transport failure can stay open only after independent
   exact recheck and durable pending journal, ordinary lane stays inhibited.
6. No automatic resume, old restart, rollback or retry. Any ambiguous commit,
   failed postflight, old/direct bypass, failed backup, partially reopened
   route or lost durable journal stays closed or is independently reclosed.
   Reconciliation must retain trigger/marker if committed. Only distinct
   owner review may invoke separately rehearsed old-code rollback bridge
   and retain its physical schema proof; no ordinary success receipt for
   that bridge and no schema decrement. Explicit owner resume after exact
   default/live/new history/backup proof must be implemented separately.

Actual host adapters still required: installed launchd observer stop/disable
and child census, shared ordinary flight lock and durable sticky inhibition,
authenticated persistent two origin maintenance responders (TCP pointer
alone is insufficient), direct ingress containment and worker/provider
reconciliation, exact independent PG connections and trusted private fsynced
journal, isolated combined admission and new web construction, physical
rollback-image and target backup labeling checks. None is implied by mocked
callbacks. Current source-only maintenance adapter is equal-schema payment/
allocation oriented; do not impersonate its preconditions or repurpose its
rollback logic. The new schema orchestrator has no operation that automatically
resumes ordinary or starts a rollback image.

#### Receipt binding and validation-before-completion

The separate pricing coordinator now generates a fresh random 256-bit challenge
for every trusted measured result (including inhibition/default, base,
rollback artifact, backup/restore, closure/drain, private/public role readiness
and history). The measured adapter must return the challenge, operation stage,
exact base identity, target SHA/tree, target identity once built, fresh UTC
measurement time (within the invoking request and not older than ten seconds)
and result. This binds the evidence to the invocation; it is not a replacement
for independent actual host measurements and a pinned trusted transport.
Each receipt is validated before marking a proof step completed. Mutation
command acknowledgements have separate independently measured proof stages.

The native schema transaction also requires its own caller-generated random
operation nonce, persisted alongside exact base/target/tree/checksum before
attempting the schema operation. It challenges each internal gate separately
with a fresh observation time and the operation nonce (the under-lock gate
still cannot access locked relations and must finish before idle transaction
timeout). It returns only metadata: exact base and target SHA/digest/schema,
tree, operation nonce, baseline count/digests, migration checksum and installed
function digest. The parent refuses any mismatch, including a valid stale
receipt from another operation. Pre/post backup receipts must be fresh for the
actual operation, distinct snapshots, and authenticated pre-restore proof binds
the exact base and snapshot manifest. Sole new combined worker and Coolify
history receipt also bind exact target digest/schema rather than generic
success. Any stale or failed proof remains incomplete in the journal, closure
is preserved/reestablished and automatic resume remains forbidden.

#### Trusted host evidence validation (not an installed transport)

The selected ordinary observer's local LaunchAgent source reference was
read independently at review time. This historical source comparison is not a
current host attestation; repeat the exact pin check against the actual
selected bundle and serving release immediately before any authorized
maintenance. The unlanded pricing filename was retimestamped after the
merged clinic schema without changing its exact SQL/checksum; the bridge
remains one-addition only after all prior releases are verified. Its pinned bundle commit
`50de501eda9900c2942ad5ba56d3a6a5b8fae389` has 16 files; all observed
bytes matched its manifest, exact Git source and protected default
`415abfea0f85e53a2869f3e40ce7b083d6891d22`. The source-only
`pricing-schema-first-host-evidence.cjs` contract pins those hashes. A change
to the selected observer or its files requires new independent inspection,
not automatic repinning. No service state, env, key, DB, provider or remote
host operation was needed to establish this source comparison.

The new pure verifier accepts only sanitized measurements from a future
independently pinned host transport. It binds exact old/new release SHA,
digest, schema, source tree and a fresh challenge and observation time. It
requires disabled + booted-out ordinary observer, no competing observer or
children, exact owner flight and fsynced durable inhibition/journal; seven
fresh direct/public probes including authenticated maintenance responses,
no old TCP connections; all three exact old container IDs/images/roles
stopped, restart disabled, successful graceful exit, no OOM or old marker,
zero identity-complete session/request/worker/cron/provider backlog and no
unknown orphan operations. Exact new combined standby and active sole-worker
proofs distinguish network membership, restart policy, marker, actual
readiness SHA/digest/schema, broker admission and sole lease. No generic
Docker/SSH runner, credentials, CLI or mutation is supplied.

This verifier is deliberately not a gate that can be authorized by matching
JSON. A trusted real transport must measure actual launchd process tree,
Docker ID/image and sanitized role predicates, root-owned persistent
authenticated maintenance endpoints and independent direct paths, session/
lease/queue/provider census and broker/worker state, then provide fresh
bound evidence. If Cloudflare returns an unsigned origin-unavailable error
instead of the authentic maintenance response, or a direct path is not
independently probed, this verifier refuses closure; do not weaken it.
Protected source tests are synthetic only and do not install or start
anything. Exact real host transport, rollback bridge artifact, DB client
binding and owner maintenance authorization remain outstanding.

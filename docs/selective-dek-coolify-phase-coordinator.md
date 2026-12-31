# Staged private selective-DEK configuration phase coordinator

This source combines the authenticated age recovery handoff, exact existing
Coolify runtime-only literal row CAS and append-only rotation journal. It is
**not a production operator**. `runSelectiveDekCoolifyRotation()` always
throws; the injected coordinator fixture is only exported in NODE_ENV=test
and requires explicit syntheticOnly. There is no live Docker/CLI entrypoint,
automatic invocation, runtime import, or deployment hook.

## Protocol and boundaries

- Independently pin the authenticated package and all three full config
  digests, exact owner intent/backup/source/fence digests and one-use operation
  nonce. The fixture also requires independently pinned initial raw Coolify
  snapshot, production row ID and DB identity fingerprint. Every fence/current
  observation binds the same nonce, source, intent and fence digests.
- The real owner age adapter verifies original and both candidate configs,
  re-authenticates one-use phase capability and independently re-reads the
  full config while the fence is held. Within its synchronous private callback,
  extract the exact single KEYRING assignment bytes (no JSON reserialization).
  The existing CAS verifier compares byte digests against the authenticated
  package and exact current Coolify complete raw row snapshot.
- The native program builder pins exact model/trait/source hashes. It accepts
  **only public metadata** (application UUID and CAS digests/ID), and builds a
  fixed PHP program; it never spawns a process. A future reviewed private
  host transport must authenticate the exact native image/container, ensure no
  competing deployment and pass only the raw candidate assignment on private
  stdin (bounded to 1 MiB). Never argv, environment, raw stdout, log, shell
  tracing or plaintext file. Native PHP suppresses exception details and
  returns only strict receipt metadata. No owner recovery identity leaves the
  local private process. The real transport/authority remains unimplemented.
- Flush `intent-recorded` and the exact phase-entering journal event before
  any possible native CAS commit. The journal's exclusive directory and
  append-only fsync prevent process restart replay; even incomplete events
  consume the nonce. No automatic retry, original key restoration or reopen.
- Verify the exact post-CAS receipt, then read the entire target's raw
  snapshot via an independent native PostgreSQL backend. The initial,
  writer and readback DB identity fingerprints must match; the writer and
  readback PIDs must be distinct. The independent snapshot, row ID, raw
  encrypted value digest, logical ring digest, row count, flags and preview
  presence must exactly match the acknowledged write. Re-read complete
  raw config bytes from the fenced authority. A valid row transaction does
  not establish actual runtime restart or worker admission.
- Only a separately authenticated encrypted recovery and isolated no-network candidate crypto probe verifier with exact phase/package/config/
  snapshot binding permits the fixture's `compatibility-verified` or
  `active-verified` stamp. It must affirm the old fleet remains stopped, no worker starts, no competing writer exists and productionRestartVerified=false. It must assert syntheticOnly; these test receipts are not actual runtime checks. No compatibility-phase production restart is permitted; old production app and workers remain stopped across both row phases and the later atomic ciphertext operation. The fixture ends at active-verified and
  closes the journal; it does not run or authorize ciphertext writes, recovery
  backup, journal completion, public reopen, or subsequent rotation.
- On missing native ACK, readback discrepancy, failed isolated candidate/recovery proof or
  revoked fence after a possible mutation, stamp reconciliation-required
  and refuse the next phase; if journal stamping itself failed, preserve
  entering/partial state and fail closed. Before the first mutation, safe
  refusal stamps aborted-before-mutation. A compatibility rollback after
  active ciphertext may exist requires an independent owner-approved
  recovery action and new nonce; never replay this journal or restore the
  original ring. A running host implementation must separately authenticate
  actual owner approval, maintain independent fleet/worker/deployment
  admission fence and provide real isolated candidate and post-write production restart/postbackup proofs; ordinary
  automatic deployment may not perform these transitions.

## Tests

`NODE_ENV=test node --test server/scripts/selective-dek-coolify-phase-coordinator.test.cjs`
explicitly uses disposable age identities and real journal I/O plus synthetic
transport/fence/isolated candidate callbacks. It covers success, lost ACK, bad/missing
readback, wrong DB/PID, isolated candidate proof rejection, revoked fence, exact preflight
and durable restart replay refusal. Protected CI invokes this path, never
the native opt-in.

For explicit local-only native isolation, use
`NODE_ENV=test OXSTEED_NATIVE_SELECTIVE_DEK_FIXTURE=1 node --test server/scripts/selective-dek-coolify-phase-coordinator.test.cjs`.
This additionally pins cached Coolify4.7.13 and PG15 image IDs, creates
unique ephemeral PG15 with network none and bounded tmpfs/RAM, and launches
separate PHP processes sharing only that loopback. Uses synthetic keys, fake
application and environment records, no host application config/database/
volumes/network, no provider or real custody. Only actual generated
synthetic assignment bytes enter PHP stdin and a fixture-only private
full-config reconstruction reads this synthetic row. No raw values are
printed. Cleanup is by exact generated container IDs, verifies absence.
The native cases exercise real compatibility+active CAS/readback and an
actual committed compatibility write whose ACK is deliberately discarded:
the journal stays reconciliation-required, never runs active transition
or retries. Fleet restart, external fence authority, production approval and
retirement remain unverified.

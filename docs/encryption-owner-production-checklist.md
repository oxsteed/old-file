# Owner production encryption checklist (preparation, not execution)

**Status:** Code-side preparation only. No production key, database,
Coolify configuration, backup, sweep, TLS switch, or destructive migration
has been accessed or executed as part of this checklist. The owner explicitly
approves each live change at the corresponding checkpoint; no source gate is
authorized by an inference from a merge, a dry run, or a synthetic test.

## 0. Confirm recovery before changing keys

- [ ] Identify the actual production app, worker(s), deployment commit,
  database, Redis instances, backup source and independent recovery target.
  Record only non-secret evidence; do not export environment values.
- [ ] Agree on maintenance window, responsible operator, incident/rollback
  owner, current healthy deployment, application smoke checks, and recovery
  point objective (one hour PITR target; separately verify WAL archiving).
- [ ] Use the encrypted-only runner in
  [encrypted-backup-streaming-runbook.md](encrypted-backup-streaming-runbook.md)
  after approving the actual scope, destination, capacity and independent
  mirror. Keep private age identity(s) offline and under the owner/split
  recovery policy. Only public recipients go on the backup host.
- [ ] Verify the actual paired ciphertext snapshot and do the isolated
  authenticated offline restore rehearsal using trusted source provenance,
  matching PostgreSQL major/extensions, and no network. A valid checksum
  or pg_restore listing is **not** recovery proof. Verify application
  database, Coolify recovery, uploads/object-store, and PITR coverage
  separately. Preserve older backups until retention and recovery are approved;
  do not delete possible sole recovery copies.
- [ ] Intentionally switch the legacy schedule/monitor only after verification
  and approval. A merged script does not replace an installed scheduler.

## 1. Verify key posture; prepare only the required changes

- [ ] Confirm the current configured mode and active key IDs through the
  secret-free status interface; check that all intended purposes exist.
  Do not read, print, paste into chat, put on the command line, commit, or
  screenshot actual key values. Do not collect any raw key in a report.
- [ ] If already explicit-wrapped, preserve the existing ring and retired
  entries; do **not** rerun the bootstrap generator or rotate all keys by
  default. If still bootstrap-derived, plan the migration per
  [encryption-keyring-runbook.md](encryption-keyring-runbook.md), retaining
  the legacy v1 key and all readable bootstrap/retired DEKs. The bootstrap
  generator emits secrets and only carries the bootstrap generation forward;
  use it solely on a trusted owner-operated, non-recorded environment when
  appropriate. Existing TIN/HMAC keys and their dedupe behavior must not be
  replaced incidentally.
- [ ] Owner provisions and enters the three required Coolify values in a
  secure secret interface: `OXSTEED_KEK`, `OXSTEED_DEK_KEYRING`,
  `OXSTEED_BLIND_INDEX_KEY`. Preserve the previous environment for approved
  recovery, segregated from the database and offline backup key.
  Preserve an existing valid dedicated blind-index key unless a deliberate
  reindex is planned; changing it invalidates old equality indexes.
- [ ] Review exact proposed non-secret config changes and rollback limits.
  Owner separately authorizes deployment; verify startup keyring checks,
  readiness, database connectivity and worker health before proceeding.

## 2. Leg 2 production sweep and evidence

- [ ] Leg 2 reader inventory and writer coverage are complete; all release
  checks pass; additive schema and domain classification are deployed;
  older writers are drained. Strict reads remain OFF.
- [ ] Owner authorizes and runs the reviewed sweep dry-run and actual sweep
  using the intended configured app environment. Record persisted run ID,
  count-only result, deployment/target confirmation, timestamp and active
  key IDs. If actual sweep/errors or unknown old ciphertext fail, stop
  and investigate without deleting or guessing data.
- [ ] Follow [encryption-users-contact-readiness.md](encryption-users-contact-readiness.md).
  If needed, first approve bounded index-only dry-run and separate apply,
  then rerun actual sweep. Verify the exact persisted successful sweep
  and complete read-only census using the current explicit keys. Require
  `ready: true`, fresh actual sweep, no incomplete/mismatched/corrupt/unclassified
  data, current contact ciphertext generation and current blind indexes.
  A non-null blind index or zero missing count alone is not proof.
- [ ] Review evidence together, ensure key continuity, enforce exact email/
  phone search and partial names/IDs, and rehearse authentication/OTP,
  recovery, notifications, admin scope and user contact-sensitive workflows
  on synthetic fixtures first. Owner explicitly approves separate source-gate
  activation release. Verify live leg 2 without revealing contacts/keys.

## 3. Leg 3 is a separate decision, not automatic

- [ ] Verify live strict reads, all readers/writers/scripts/views/triggers,
  constraints and schema/registry gate, compatibility with backups and
  restore procedure, and appropriate observation/rollback window.
- [ ] Prepare a reviewed destructive migration and CI ratchet that forbids
  plaintext reappearance. Rehearse on disposable synthetic schema and
  independently prove the recovery restore. Only owner-approved execution
  after actual leg 2 evidence may drop plaintext. Once dropped, a prior
  binary expecting plaintext is not a viable rollback.

## 4. Other field, JSONB, message and upload batches

- [ ] For each bounded family, confirm additive columns/markers, single
  writer, reader coverage, owner proof, keyring/AAD compatibility and
  protected CI. Any enabled writes/backfill must be a reviewed deployment
  with appropriate key posture; preserve legacy copies until explicitly
  authorized to remove. JSONB in-place conversion needs compatibility
  readers deployed everywhere before it; keep non-sensitive query semantics.
- [ ] Review the individual batch runbooks; require complete scoped census
  and failure counts, not just a successful job exit. Message encryption
  is at rest, not E2EE. Do not claim storage encryption for unrelated
  JSONB keys, message copies, attachments, external object stores or areas
  not yet proven. Retain provider/key custody; no mass deletion of uploads.

## 5. Transport and sessions

- [ ] Review [postgres-redis-tls-runbook.md](postgres-redis-tls-runbook.md).
  Confirm actual private topology, CA/SAN/hostname verification and
  actual application/worker handshakes. Strict TLS config is not live
  handshake proof. Stage and approve the switches separately and test
  readiness before considering them active; no global TLS bypass.
- [ ] JWT/session changes need compatibility evidence for existing sessions,
  token types, rotation/logout, and dependent OTP/HMAC uses; do not rotate
  the JWT secret or invalidate sessions incidentally.

- [ ] The three staged Phase 4 IP families require separate, purpose-specific
  HMAC key material and stable non-secret generation identifiers only when
  their own source activation is separately approved. Do not reuse a DEK,
  KEK, blind-index key, JWT secret, or existing pepper; preserve existing
  generations and rehearse reindex/rotation independently:
  - Discover analytics: OXSTEED_IP_HMAC_KEY and OXSTEED_IP_HMAC_KEY_ID
    ([scope and runbook](encryption-phase4-ip-hmac-checkpoint.md)).
  - Access-gate recovery audit: OXSTEED_ACCESS_GATE_IP_HMAC_KEY and
    OXSTEED_ACCESS_GATE_IP_HMAC_KEY_ID
    ([scope and runbook](encryption-phase4-access-gate-recovery-audit-ip-checkpoint.md)).
  - Last-login IP: OXSTEED_LAST_LOGIN_IP_HMAC_KEY and
    OXSTEED_LAST_LOGIN_IP_HMAC_KEY_ID
    ([scope and runbook](encryption-phase4-last-login-ip.md)).
- [ ] Last-login INET equality is deliberately distinct from Discover
  normalization and unrelated security signals. Require actual PostgreSQL
  canonical family/mask parity, all writer coverage, complete authenticated
  scoped discovery/grouping and affiliate hold/fraud parity before strict
  reads. A new account with NULL IP and no shadow cannot establish
  post-drop null coverage; solve that separately before removing the
  original column. Do not change proxy/IP trust or existing risk policy
  during the encryption transition.

## Stop and rollback

Stop on unexpected target, unknown key, failed backup/recovery, missing
writer or reader coverage, partial sweep proof, certificate mismatch,
authentication failures, incorrect scope, or unresolved CI. Keep current
keys and legacy columns until verified recovery; after v2 writes or
in-place JSONB conversion, a reader-incompatible binary is not a safe
rollback. For failed strict reads while legacy dual-write is intact,
prepare a reviewed compatible gate-off forward fix; never restore or
drop against production automatically. Preserve audit evidence and
agree on the precise next action with the owner.

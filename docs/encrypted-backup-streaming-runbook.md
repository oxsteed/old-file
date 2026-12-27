# Encrypted-only host backup and offline verification (code-side preparation)

This is an opt-in alternative to the existing installed host job
(`scripts/backup-coolify-production.sh`). It is not activated by source
merge. No installed LaunchAgent, scheduler, Coolify schedule/R2 configuration,
backup destination, existing archive, production database, tunnel token, or
actual custody key was accessed or modified for this change. The operator must
perform the cutover deliberately. Until then the old installed runner and
its configuration remain the actual backup path; do not report the production
backup encryption requirement as complete.

## Why a separate strict job

The existing runner permits plaintext when its encryption flags are unset,
writes four plaintext artifacts to a temporary directory even when age is
configured, and only removes them after encryption. It creates checksums after
publishing the local directory and creates the mirror directly. An interruption
can therefore leave cleartext staging or an apparently dated but incomplete
copy. The new runner avoids those failure modes without silently disabling the
currently installed backup.

- `scripts/backup-coolify-encrypted.cjs --run` requires explicit configuration,
  existing private (0700) local and mirror roots, valid public age recipients,
  and an explicit scope. There is no plaintext fallback and no local-only
  success mode. Setting either legacy require flag to 0 fails rather than
  switching off a required control.
- PostgreSQL custom dump, Coolify SQL and (if expressly selected) recovery
  config and tunnel token stream from existing source into the native
  authenticated **age** CLI over anonymous pipes. Compression is streaming.
  The staging filesystem receives only age ciphertext, non-secret JSON
  metadata and ciphertext checksums. No plaintext dump, archive, copied
  credential, decrypted verification file or plaintext hash is produced.
- The stream is checked with pg_restore --list (custom dump), gzip -t
  (SQL compression), gzip -t plus tar listing (configuration archive), or
  nonempty-source check (tunnel token). All producers, validators and age
  must exit successfully; an early validator still drains the stream.
  These are structure checks, not proof that a real database has restored.
- Both independent directory trees are prepared in private staging within
  their respective filesystems, fixed allowed names and complete hashes
  are verified, and directory entries are synced before individual atomic
  renames. A completion marker is written only after both ciphertext
  directories are present and checked. The final pair is read and checked
  again before reporting success. Only this invocation's staging/published
  paths and locks can be removed on failure. There is no retention deletion.
- Two separate filesystems cannot share a single atomic rename. If a
  process is uncatchably killed or a volume disappears, an encrypted orphan
  or one completion marker may remain. **The health check must require both
  markers and matching full ciphertext checksums.** An offline operator may
  recover one independently verified committed ciphertext copy; that is
  not evidence the interrupted pair completed. The fail-closed lock is never
  automatically stolen. Review abandoned locks/orphans before removal.
  Ordinary command, validation, mirror, publication and signal failures
  invalidate completion markers and remove only this invocation's paths.
- `MANIFEST.json`, `SHA256SUMS` and `COMMITTED.json` contain format, scope,
  archive names, sizes, ciphertext hashes and timestamps, not identities,
  passwords, recipient values, container IDs, plaintext hashes or dump
  contents. The checksums/marker detect accidental corruption and inconsistent
  copies; they are **not signatures or proof of source provenance**. An attacker
  with a public recipient could create their own authenticated age ciphertext.
  Trustworthy source custody, immutable storage, access controls and audit
  records remain necessary.

The runner accepts a single native age public recipient per purpose: classic
X25519 or the standard newer native hybrid recipient supported by the installed
age CLI. The CLI itself validates recipients in a preflight before reading any
source. Private identity files, passphrases, SSH recipient paths, or plugins
are not accepted by the host job. The app's online DEK keyring is deliberately
not reused: an online app compromise must not automatically yield the offline
backup decrypt authority. Age operates standard authenticated encryption;
there is no custom encryption/signature scheme.

## Operator decisions and configuration (names only)

| Name | Meaning |
| --- | --- |
| `BACKUP_SCOPE` | Explicit `databases-only` (app PostgreSQL and Coolify SQL) or `full-recovery` (those plus legacy Coolify config/storage and tunnel token). Database-only is **not** a complete host-disaster-recovery claim. |
| `BACKUP_ROOT`, `BACKUP_MIRROR_ROOT` | Explicit absolute existing private directories, nonoverlapping canonical paths, ideally separate mounted volumes/devices and independent/off-host recovery copy. Code checks separation of paths, **not physical device independence**, mount identity, or object-store immutability. Use new strict roots rather than mixing with legacy dated archives. |
| `BACKUP_AGE_RECIPIENT` | Owner-provisioned public age recipient for database artifacts. |
| `BACKUP_AGE_SECRETS_RECIPIENT` | Required and distinct only under full-recovery scope. Explicitly authorizes the legacy recovery-critical config and tunnel-token bundle; omission does not silently use the data recipient. |
| `APP_DB_CONTAINER`, `COOLIFY_DB_CONTAINER` | Explicit actual source container IDs/names, distinct, healthy; no hard-coded live defaults. |
| `COOLIFY_CONTAINER`, `CLOUDFLARE_TOKEN_FILE` | Required only for explicit full-recovery; token source absolute, regular nonempty file with no group/world permissions. The code does not collect extra host credentials. |
| `DOCKER_CONTEXT` | Defaults to the repository's approved Colima context; set intentionally. All calls include the context. |
| `AGE_BIN`, `DOCKER_BIN`, `PG_RESTORE_BIN` | Trusted executables if an absolute path is needed. Backup's pg_restore runs inside the database container, offline verifier's locally. |
| `BACKUP_TIMEOUT_MS` | Positive bounded maximum operation time (default six hours); interrupted runs do not publish a successful pair. Filesystem/device errors can require manual cleanup. |

Both database dumps may contain private information and configuration even with
`--no-role-passwords`; they remain sensitive encrypted data, not anonymized
exports. The separate secret recipient governs the explicit environment/storage
and tunnel credential artifacts, not a guarantee that no credential exists
inside the database. If the recovery policy requires a stricter split of the
Coolify SQL database too, choose and validate that additional boundary before
deployment. The offline key(s), split recovery, two-person access, retention,
independent mirror volume, immutable/off-host storage, and provider approvals
remain owner responsibilities. Never put a private identity on the production
host or in Coolify, a repo, a ticket, chat or CI.

## Deliberate cutover (not executed)

1. On the approved offline custody system provision and recover-test the
   public recipients and their separate identities under the existing two-person
   policy. Validate the actual age version supports the intended native
   recipient format. Keep only public recipients on the backup host.
2. Confirm actual required source/scope, health and restore coverage. Choose
   **explicit** full-recovery only if backing up the legacy environment/storage
   and tunnel credential is approved. Check application uploads/object storage
   and any other external systems separately; these host snapshots do not
   capture every independent service.
3. Prepare distinct private existing roots; verify the mirror is truly on
   the intended mounted/independent recovery target (a separate directory on
   the same drive is not disaster recovery). Plan disk space, retention and
   monitoring because the strict runner does not delete older backups.
4. Stage the strict scripts and reviewed private environment in the operator
   installation location using the normal deployment procedure. Existing
   launchd templates and the legacy installer still point to the old runner;
   **do not merely merge this code or reinstall the legacy templates and assume
   encryption is active.** Owner selects when to stop/replace the old schedule.
   Run the new job deliberately with the approved values:

   ```sh
   # Run only after the owner configures the required environment.
   node scripts/backup-coolify-encrypted.cjs --run
   ```

   The success JSON gives an `encrypted-<UTC>-<UUID>` snapshot ID. A nonzero
   exit/explicit failure code is a failed run; investigate instead of manually
   creating a completion marker. No caller should log child stderr or secrets.
5. Check the named **pair**, with no private keys present on the host:

   ```sh
   node scripts/verify-encrypted-backup.cjs --check-pair \
     "$BACKUP_ROOT/$SNAPSHOT_ID" "$BACKUP_MIRROR_ROOT/$SNAPSHOT_ID"
   ```

   Integrate the strict job's exit/result and this exact paired check with the
   owner's cadence/freshness monitoring and alerting. The legacy monitor has
   a different archive-name/manifest contract, and is intentionally unchanged.
   Do not use its existing OK record as evidence for the new job.
6. Securely transport the ciphertext copy to the approved isolated offline
   recovery environment, following trusted custody provenance. On that
   environment only, the authorized key holders may run:

   ```sh
   node scripts/verify-encrypted-backup.cjs --offline-decrypt-check \
     /OFFLINE/CIPHERTEXT_SNAPSHOT --data-identity /OFFLINE/DATA_IDENTITY
   # Full-recovery scope additionally requires:
   #   --secrets-identity /OFFLINE/SECRETS_IDENTITY
   ```

   The verifier reads encrypted bytes and uses age to stream each decrypted
   artifact into the appropriate structure validator, without extraction or
   decrypted output. It revalidates ciphertext hashes after reading. Identity
   files must be private regular files. A failed/missing/wrong identity,
   corrupted ciphertext, invalid archive or unexpected file is a failure.
   Ciphertext and metadata reads reject symbolic links and nonregular
   files; the decryption input is the opened ciphertext stream. Its output deliberately has `databaseRestorationVerified:false`: a TOC or
   archive listing is not an actual restore.

   For an **actual app PostgreSQL restore rehearsal**, on an owner-controlled
   offline disposable VM/machine, additionally provision trusted native age
   and PostgreSQL tools matching the source major version and all required
   extensions (including the actual PostGIS version where applicable). Use a
   dedicated unprivileged OS account and an existing private 0700 directory
   on isolated encrypted disposable storage. Keep the path short (Unix socket
   limit); it must not overlap the ciphertext snapshot. Disconnect networking
   and do not mount host/production data or expose credentials. A PostgreSQL
   dump can execute SQL/code during restoration, so restore only a snapshot
   of trusted provenance in that isolated environment, not an arbitrary age
   ciphertext. The isolation flag confirms these operator prerequisites; it
   does not configure or verify the machine's network isolation or disk
   encryption.

   ```sh
   AGE_BIN=/OFFLINE/TOOLS/age PG_BIN_DIR=/OFFLINE/POSTGRES/bin \
     node scripts/verify-encrypted-backup.cjs --offline-app-restore-check \
     /OFFLINE/CIPHERTEXT_SNAPSHOT --isolated-offline-disposable \
     --scratch-root /OFFLINE/PRIVATE_SCRATCH --data-identity /OFFLINE/DATA_IDENTITY
   # Full-recovery scope also requires --secrets-identity as above.
   ```

   This mode authenticates every artifact first, creates a fresh disposable
   PostgreSQL cluster, disables TCP listening, and selects only that
   cluster's private Unix socket and freshly created database. It strips
   ambient libpq connection settings; no existing database can be selected.
   It streams native age directly into pg_restore --exit-on-error
   (without restoring ownership, grants or external tablespaces). An
   incompatible archive, missing extension, incomplete authenticated stream
   or failed cleanup is a failure. A successful result distinguishes
   `appPostgresRestoreVerified:true` from
   `coolifySqlRestoreVerified:false` and
   `applicationSemanticChecksVerified:false`. No real restore of Coolify SQL
   or app-specific recovery invariants, grants/roles, extensions outside the
   archive, or app integration is asserted.

   Unlike decrypt-only structural checks, the disposable database necessarily
   contains **restored plaintext data** on the scratch disk. The command
   stops its own server and removes its newly created directory before
   success, but deletion is not secure erasure (SSD snapshots, swap, backups,
   uncatchable kill/device failure may retain data). The operator is
   responsible for offline encrypted scratch, disabled or encrypted swap,
   secure disposal of the entire disposable storage/VM, and reviewing an
   interrupted workspace before any reuse. Never run this on production,
   a connected database server, shared storage, or a machine with sensitive
   unrelated data. No decrypted dump/archive file is written. Existing
   legacy restore scripts accept plaintext files and are not substitutes.

   The owner still must approve and perform separate Coolify SQL restoration,
   extension/version compatibility and app-specific semantic checks with
   both participants/key holders before relying on disaster recovery.
7. After a successful owner-controlled run, paired check, independent recovery
   rehearsal, and alerting acceptance, switch the actual schedule, verify
   several unattended intervals, and archive/retire legacy paths only under
   owner-authorized retention. Review old host plaintext archives, deleted
   plaintext staging remnants, Coolify native local/R2 exports and independent
   ClickHouse/upload/object stores. This new code neither rewrites existing
   archives nor configures those separate jobs. No claim is made about their
   actual encryption status without owner verification.

Point-in-time recovery/WAL shipping, the 1-hour RPO target, independent R2
object encryption/immutability/retention and application restore proof are
separate operational work. Do not label them implemented merely because a
logical snapshot is encrypted.

## Synthetic verification

The code-side tests use freshly generated test identities, fake Docker
transport and an actual PostgreSQL cluster confined to a private temporary
Unix socket directory (`listen_addresses=''`). No real Docker context,
account, source data, key, backup, scheduler, provider or external endpoint
is called by these tests. They verify actual age authenticated encryption
and decryption and stream the app database archive **straight through age
into pg_restore in an isolated synthetic database**, then query the exact
fixture row and verify its primary key still rejects duplicate rows. The
test cluster, synthetic identity files and directories are removed afterwards.
They test both classic and current native hybrid age recipients.

Run with trusted, disposable or system-installed **test-only** tools:

```sh
AGE_TEST_BIN=/TEST/TOOLS/age AGE_KEYGEN_TEST_BIN=/TEST/TOOLS/age-keygen \
  PG_TEST_BIN_DIR=/TEST/POSTGRES/bin \
  node --test scripts/encrypted-backup.test.cjs
```

The test requires actual PostgreSQL tools (including initdb, pg_ctl, pg_dump,
pg_dumpall, pg_restore, psql and createdb) and a recent age/keygen supporting
both recipient formats; it refuses to connect to any ambient database. It
does not install host services, make network requests, or use real key files.
Do not run on an operator's production backup roots. Review its explicit
fixture prerequisites before adding it as a CI gate.

Local code acceptance: native age v1.4.0 and PostgreSQL 19.0 (Postgres.app)
were obtained from their official release assets into temporary test storage,
with SHA-256 checked against release metadata; no host package/service
installation occurred. The isolated suite passed all nine scenarios, including
paired publication failure after a first rename/marker, authentic ciphertext
tampering even after rewriting untrusted hashes, wrong identities, symlink
rejection, failed/empty producers, failed validators/encryption/mirror, and
signal cleanup. The actual synthetic database restore passed. This is not
a production snapshot, custody, mirror-device, PITR or restore attestation.

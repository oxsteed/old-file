# Opt-in encrypted-only host schedule: owner cutover checklist

**Code only.** This introduces a separate scheduler entrypoint, not an installed
LaunchAgent or a production schedule change. It does not modify the existing
host LaunchAgents, Coolify scheduler, old archives, R2, keys or production.
It never calls the legacy plaintext-capable backup script. Use the existing
[encrypted streaming and offline restore runbook](encrypted-backup-streaming-runbook.md)
for cryptography, source scope and offline recovery.

## What the new entrypoint reports

- `--plan` checks the allowlisted owner configuration and private existing
  nonoverlapping directories, and prints only the intended scope, maximum age,
  artifact count and requirements. It does not run a producer, open the
  tunnel-token source, contact Docker or any network, install anything, or
  perform a backup. It is not a proof of available sources, valid age
  checksums, mirror mount identity or recovery.
- `--backup` acquires an exclusive schedule lock in each root, runs only
  the strict age runner with explicit sanitized environment (no inherited
  Docker or credential overrides), and then independently verifies the exact
  newly reported pair, scope, both commit markers and ciphertext hashes.
  A nonzero exit is a failed job; preserve existing archives and investigate.
- `--monitor` holds the same locks while checking the newest final-name
  candidate across both roots. A newer orphan, corrupt/missing commit, wrong
  scope, future creation/completion time, or stale acquisition time fails.
  No automatic fallback to a previous archive. Distinct snapshots started in
  the same second are conservatively ambiguous. With optional R2 configuration,
  this also performs independent full remote ciphertext SHA-256 readback.
- `--monitor-local` checks exactly the same local/mirror pair and freshness
  under the same locks but intentionally never invokes the provider, even
  when R2 is configured. It explicitly reports `monitorMode:"local-only"`
  and `offsiteVerification:"not_checked"`. It is not a fallback for a failed
  full monitor or a substitute for that monitor's separately tracked cadence.
- A busy lock is **not** an OK reading. The monitor may report busy during
  an active backup or verification; distinguish an expected short-lived
  contention from a hung lock with the backup job's independent exit status.
  Never remove a lock without proving no corresponding process is running.
  The nested runner also locks both roots. Do not manually invoke another
  runner during the schedule's backup or monitor interval.
- Successful checks explicitly report `pairedCopiesVerified:true`,
  `authenticatedDecryptionVerified:false`, `databaseRestorationVerified:false`,
  and, for local-only checks, `offsiteVerification:"not_checked"`. A second local directory or mounted
  mirror is not evidence of a separate device, offsite object or recovery.
  The marker/checksums are not signed provenance.
- The wrapper contains no retention/prune function, no private identity
  options and no upload when offsite configuration is omitted. Provider stderr is not printed.
  Ensure alerts capture the exit status of **all** jobs, not merely the last
  successful monitor output: a failed new backup may leave a valid, still-fresh
  older pair. Check disk capacity separately; the legacy monitor also checked
  readiness/health and free space, and must not be mistaken for the new archive
  monitor. Provide independent system readiness and disk alerts before switch.

## Prepare a private configuration, only after owner approval

Choose an operator-owned, mode 0700 installation directory outside macOS
Documents privacy controls (e.g. a **new** application-support directory).
Copy the reviewed exact revision of `encrypted-backup-schedule.cjs`,
`backup-coolify-encrypted.cjs`, `encrypted-backup-offsite.cjs`, and
`encrypted-backup-lib.cjs` there with
mode 0700. No dependency install is required by these files. Record the
revision and hashes independently. Use a trusted absolute Node executable
that is accessible to launchd. Do not copy an executable or source from an
unreviewed checkout. Prepare new dedicated 0700 primary/mirror directories
owned by the scheduled user; verify intended mounted devices separately, with
sufficient space. Do not mix legacy backups with the new roots.

Create a mode 0600 owner-private JSON file (replace the placeholders locally;
this sample is intentionally not runnable):

```json
{
  "BACKUP_SCOPE": "full-recovery",
  "BACKUP_ROOT": "/NEW-PRIMARY-ROOT",
  "BACKUP_MIRROR_ROOT": "/NEW-INDEPENDENT-MIRROR-ROOT",
  "BACKUP_AGE_RECIPIENT": "<OWNER PUBLIC DATA RECIPIENT>",
  "BACKUP_AGE_SECRETS_RECIPIENT": "<DISTINCT OWNER PUBLIC SECRETS RECIPIENT>",
  "AGE_BIN": "/ABSOLUTE/TRUSTED/age",
  "DOCKER_BIN": "/ABSOLUTE/TRUSTED/docker",
  "DOCKER_CONTEXT": "<OWNER APPROVED CONTEXT>",
  "APP_DB_CONTAINER": "<APP DB CONTAINER>",
  "COOLIFY_DB_CONTAINER": "<COOLIFY DB CONTAINER>",
  "COOLIFY_CONTAINER": "<COOLIFY CONTAINER>",
  "CLOUDFLARE_TOKEN_FILE": "/ABSOLUTE/PRIVATE/EXISTING/TOKEN-PATH",
  "PG_RESTORE_BIN": "pg_restore",
  "BACKUP_TIMEOUT_MS": "21600000",
  "MAX_AGE_HOURS": "30"
}
```

For explicitly approved database-only recovery use `databases-only` and
omit the secrets recipient, Coolify application container and token **path**.
No private age identities, passphrases, actual token contents, R2 credentials,
or arbitrary environment values belong in this file. The token field names
an existing owner-approved private source file (only full-recovery mode).
The public recipients are not passwords; validate them with the owner's
offline custody process. The strict runner preflights actual recipient syntax
with native age before touching backup sources.

Run only the safe preparation check first, replacing the paths:

```sh
/ABSOLUTE/NODE /ABSOLUTE/NEW-INSTALL/encrypted-backup-schedule.cjs --plan --config /ABSOLUTE/NEW-INSTALL/config.json
```

This check intentionally does not contact production. Review the actual scope,
mounts, source names, public recipients and support alerting. Obtain explicit
approval for the subsequent live backup and schedule switch. The prior manual
one-off R2 verification is not recurring R2 verification.

## Exact launchd adoption plan (not executed or auto-installed)

The legacy repo installer `install-production-backup-launchagents.sh` points
to the old plaintext-capable script. Do **not** run it as an encryption
cutover. Prepare two new owner-reviewed plists (three with approved recurring
offsite verification) and validate them with
`plutil -lint` before loading. Use these labels, arguments and keys; all
paths are owner-substituted absolute paths. The backup job intentionally has
no RunAtLoad, avoiding a source read merely from loading a plist.

| Key | New backup | Local monitor | Full offsite monitor (optional) |
| --- | --- | --- | --- |
| Label | `com.oxsteed.encrypted-production-backup` | `com.oxsteed.encrypted-production-backup-monitor-local` | `com.oxsteed.encrypted-production-backup-monitor-offsite` |
| ProgramArguments (array of five strings) | absolute Node, absolute installed scheduler script, `--backup`, `--config`, absolute private config | same, with `--monitor-local` | same, with `--monitor` |
| StartInterval (integer) | 21600 | 900 | 86400 (illustrative daily cadence; owner approves) |
| RunAtLoad (boolean) | false | false | false |
| ProcessType (string) | Background | Background | Background |
| LowPriorityIO (boolean) | true | true | true |
| Nice (integer) | 10 | 10 | 10 |
| WorkingDirectory | new private install root | same | same |
| StandardOutPath/StandardErrorPath | distinct paths in new owner-private log directory | separate local log paths | separate full-monitor log paths |

A full monitor downloads the complete newest snapshot once per invocation;
backup publication independently downloads it before and after COMMITTED.
At a nominal 0.6 GB snapshot, a 15-minute full monitor would read about
57.6 GB/day (96 runs), compared with about 0.6 GB/day for one daily full
monitor. Four six-hourly backup runs additionally read about 4.8 GB/day
(pre/post commit verification), not counting small metadata overhead.
These are illustrative byte-volume estimates, not provider fees. Confirm
actual snapshot sizes, bandwidth, local disk I/O and operational needs with
the owner. Prefer daily or backup-aligned full remote verification, plus
15-minute local/mirror checks and independent disk/site readiness alerts;
do not schedule the full remote reader every 15 minutes by default. Avoid
overlapping jobs, and use distinct success/failure/freshness alerts for
each (including offsite proof age independent of local monitor success).
Full-monitor cadence and maximum permitted offsite evidence age need explicit
owner approval before activation.

Do not put EnvironmentVariables or recipient material in the plist. Restrict
plist and log permissions. No activation by code merge, no automatically
loaded replacement, no auto-generated credentials.

At the separately approved maintenance/cutover window:

1. Confirm a successful independently checked encrypted snapshot and isolated
   restore with the intended scope, owner custody and independent copy. Confirm
   the owner-approved R2 gating below before claiming offsite adoption.
2. Stage and lint the new plists and set up separate job exit/freshness/disk alerts.
   Record live legacy job labels, intended cadence and last actual backup.
   Pause the old host schedule (backup **and** old format-specific monitor)
   using the owner's launchctl session; ensure no old writer is in flight.
   Review Coolify's separate schedule with the owner. Do not infer that
   pausing host launchd also stops provider backups or plaintext staging.
3. Manually run the new `--backup --config` entrypoint once under the precise
   launchd user environment, followed by `--monitor-local --config` and, if
   offsite is configured, `--monitor --config`. Require all applicable
   successful exit statuses and the same snapshot ID/scope. If any fails,
   stop: keep all ciphertext and previous recovery copies, investigate.
   Do not restart a plaintext writer as an automatic fallback.
4. Only after the approved verification, load the approved new plists into the
   owner GUI launchd domain. Inspect installed labels, exact arguments and
   future interval/exit history. Ensure the legacy backup job is not active,
   and check after the next unattended backup interval rather than relying
   solely on a manual run. Confirm independent offsite readback for that
   unattended snapshot and continue monitoring.

## Independent R2 gating and rollback

Without offsite configuration this entrypoint still reports
`offsiteVerification:"not_checked"`. Optional recurring ciphertext publication
and independent full-byte readback are implemented, but **not installed,
configured or verified against live R2**. The owner must authorize a dedicated
private bucket/prefix and credential profile, and confirm the provider behavior
before cutover. Existing one-off R2 readback does not establish recurring proof.

Add **all six** of the following keys to the same owner-private config, or omit
all six for local/mirror-only operation. These names are not credential values:

| Key | Contract |
| --- | --- |
| `R2_AWS_BIN` | absolute trusted AWS CLI v2 executable with S3 conditional PUT support |
| `R2_PROFILE` | dedicated owner-provisioned AWS CLI credential profile name |
| `R2_ENDPOINT` | exact HTTPS account R2 endpoint, `https://<32 hexadecimal account ID>.r2.cloudflarestorage.com` |
| `R2_BUCKET` | approved private bucket name |
| `R2_PREFIX` | dedicated `encrypted-backups-v1/<scope-specific-name>` prefix, initially empty; never reuse a plaintext namespace |
| `R2_TIMEOUT_MS` | explicit per-command timeout in milliseconds |

Use separate dedicated prefixes for different recovery scopes. Scope/country
changes or switching credentials require operator review. The profile and its
local AWS CLI configuration/credential provider must be trusted and private,
with only required List/Get/conditional Put authorization to the approved
namespace, no delete or public-access authority where supported. Verify the
actual policy independently; an S3-compatible provider may have coarser
permissions. The CLI is invoked without inherited AWS credential/endpoint or
legacy environment overrides, metadata service discovery, interactive prompt,
or automatic provider retries. No secret keys or private age identities are
accepted in this scheduler configuration. A credential profile name is not
proof of credential isolation. Do not use a profile that changes endpoints,
TLS trust, or runs unreviewed credential commands.

Under the existing pair locks the backup verifies exact canonical metadata,
allowed ciphertext names, scope and freshness. It stages **one** verified
ciphertext/metadata object in private local scratch before conditional
`put-object --if-none-match '*'`. It refuses over-5,000,000,000-byte objects:
no multipart or unconditional-put fallback. Ensure private scratch can hold
the largest object plus operational headroom. It lists the exact remote
object set and streams every GET back through an independent full-byte
SHA-256 check, then publishes COMMITTED last, then repeats full readback
including COMMITTED. The monitor independently checks the newest committed
local pair against the remote namespace and full bytes, not an upload
response/ETag. No decrypted output or restore claim. Its success field is
`offsiteVerification:"ciphertext_full_sha256_readback"`; decryption and
database restoration remain false.

Any existing target key, extra key, malformed/incomplete remote snapshot,
newer/ambiguous remote snapshot, truncated listing, stale pair, failed GET,
digest mismatch, conditional-write conflict or ambiguous timeout fails closed.
Partial remote writes are intentionally preserved for investigation; no automatic
resume, overwrite, deletion or marker fabrication. A subsequent run refuses
an unresolved incomplete namespace. Namespace census is bounded at 1,000
objects (at most 142 complete full-recovery snapshots or 200 database-only
snapshots per dedicated prefix; no automatic rollover). Older namespace
members are checked for complete exact names, not re-downloaded at each run;
only the reported newest snapshot receives full SHA verification. Owner must
plan capacity and approved retention/rollover before the bound. No automatic
pruning, retention change or new bucket creation.

Before actual adoption, run the fake-provider test suite locally, then at an
owner-approved separate synthetic provider prefix verify conditional PUT
semantics (second create must fail), complete listing and full GET bytes,
read/write scope, TLS certificate validation, and absence of public access.
The adapter uses the documented [AWS CLI S3 PutObject conditional option](https://docs.aws.amazon.com/cli/latest/reference/s3api/put-object.html)
and [Cloudflare R2 S3 API conditional operations](https://developers.cloudflare.com/r2/api/s3/api/).
The actual installed CLI version and configured R2 endpoint must support
and enforce the conditional write. Provider verification is a separate
gate; no real endpoint/credentials have been exercised by these tests. Do not
activate scheduling if any gate fails. Review actual largest-artifact size,
temporary disk, bandwidth/command timeout and namespace capacity in advance.
A failure after a possibly accepted commit marker remains ambiguous until
independent owner inspection; a later monitor must verify every byte.

Only an isolated offline restore with owner-held identities demonstrates
recoverability. Owner approval for actual provider configuration, recurring
job activation, legacy job retirement and retention remains required.

If a new job fails after switching, disable the new job and its associated monitors;
assess the last known verified encrypted copy and estimated recovery point.
Preserve backups and locks pending investigation. Restore the last reviewed
**encrypted-only** script/config version or use an owner-approved manual
encrypted run; repair the schedule before re-enabling it. Do not quietly
resume the plaintext-capable legacy runner. Any change to an existing
provider schedule, removal of plaintext archives, new key placement or
production restore requires its own owner approval. Keep historical evidence
without reporting it as fresh backup proof.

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
  the same second are conservatively ambiguous.
- A busy lock is **not** an OK reading. The monitor may report busy during
  an active backup or verification; distinguish an expected short-lived
  contention from a hung lock with the backup job's independent exit status.
  Never remove a lock without proving no corresponding process is running.
  The nested runner also locks both roots. Do not manually invoke another
  runner during the schedule's backup or monitor interval.
- Successful checks explicitly report `pairedCopiesVerified:true`,
  `authenticatedDecryptionVerified:false`, `databaseRestorationVerified:false`,
  and `offsiteVerification:"not_checked"`. A second local directory or mounted
  mirror is not evidence of a separate device, offsite object or recovery.
  The marker/checksums are not signed provenance.
- The wrapper contains no retention/prune function, no private identity
  options and no upload implementation. Provider stderr is not printed.
  Ensure alerts capture the exit status of **both** jobs, not merely the last
  successful monitor output: a failed new backup may leave a valid, still-fresh
  older pair. Check disk capacity separately; the legacy monitor also checked
  readiness/health and free space, and must not be mistaken for the new archive
  monitor. Provide independent system readiness and disk alerts before switch.

## Prepare a private configuration, only after owner approval

Choose an operator-owned, mode 0700 installation directory outside macOS
Documents privacy controls (e.g. a **new** application-support directory).
Copy the reviewed exact revision of `encrypted-backup-schedule.cjs`,
`backup-coolify-encrypted.cjs`, and `encrypted-backup-lib.cjs` there with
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
cutover. Prepare two new owner-reviewed plists and validate them with
`plutil -lint` before loading. Use these labels, arguments and keys; all
paths are owner-substituted absolute paths. The backup job intentionally has
no RunAtLoad, avoiding a source read merely from loading a plist.

| Key | New backup | New monitor |
| --- | --- | --- |
| Label | `com.oxsteed.encrypted-production-backup` | `com.oxsteed.encrypted-production-backup-monitor` |
| ProgramArguments (array of five strings) | absolute Node, absolute installed scheduler script, `--backup`, `--config`, absolute private config | same, with `--monitor` |
| StartInterval (integer) | 21600 | 900 |
| RunAtLoad (boolean) | false | false |
| ProcessType (string) | Background | Background |
| LowPriorityIO (boolean) | true | true |
| Nice (integer) | 10 | 10 |
| WorkingDirectory | new private install root | same |
| StandardOutPath/StandardErrorPath | distinct paths in new owner-private log directory | distinct paths in same private log directory |

Do not put EnvironmentVariables or recipient material in the plist. Restrict
plist and log permissions. No activation by code merge, no automatically
loaded replacement, no auto-generated credentials.

At the separately approved maintenance/cutover window:

1. Confirm a successful independently checked encrypted snapshot and isolated
   restore with the intended scope, owner custody and independent copy. Confirm
   the owner-approved R2 gating below before claiming offsite adoption.
2. Stage and lint both new plists and set up job exit/freshness/disk alerts.
   Record live legacy job labels, intended cadence and last actual backup.
   Pause the old host schedule (backup **and** old format-specific monitor)
   using the owner's launchctl session; ensure no old writer is in flight.
   Review Coolify's separate schedule with the owner. Do not infer that
   pausing host launchd also stops provider backups or plaintext staging.
3. Manually run the new `--backup --config` entrypoint once under the precise
   launchd user environment, followed by `--monitor --config`. Require both
   successful exit statuses and the same snapshot ID/scope. If either fails,
   stop: keep all ciphertext and previous recovery copies, investigate.
   Do not restart a plaintext writer as an automatic fallback.
4. Only after the approved verification, load the two new plists into the
   owner GUI launchd domain. Inspect installed labels, exact arguments and
   future interval/exit history. Ensure the legacy backup job is not active,
   and check after the next unattended backup interval rather than relying
   solely on a manual run. Confirm independent offsite readback for that
   unattended snapshot and continue monitoring.

## Independent R2 gating and rollback

This entrypoint does not have R2 credentials and **never claims** R2 verified.
Before offsite scheduling can be accepted, the owner must approve the existing
private backup bucket and provider integration, separate least-privilege
write/readback authority, object versioning/retention and custody policy.
The publisher must upload only the independently checked ciphertext files
and their fixed manifest/checksum metadata, then publish the commit marker
last. Use unique snapshot-specific keys and no public URLs. A separate
readback verifier must fetch the exact object set into a private ciphertext-only
scratch root, check allowed names and hashes including the commit marker against
the independently verified local manifest digest, enforce scope/freshness,
and retain metadata-only evidence tied to that snapshot ID. Missing or stale
readback must alarm; provider upload success/ETag alone is insufficient.
Authenticate with owner-approved provider credentials outside source/config
and never log them. No automatic deletion/pruning. Exercise missing, tampered,
wrong-scope and stale object cases with synthetic data before integration.
Only an isolated offline restore with owner-held identities demonstrates
recoverability; a successful ciphertext readback is not a decrypted restore.

If a new job fails after switching, disable the new job and its monitor;
assess the last known verified encrypted copy and estimated recovery point.
Preserve backups and locks pending investigation. Restore the last reviewed
**encrypted-only** script/config version or use an owner-approved manual
encrypted run; repair the schedule before re-enabling it. Do not quietly
resume the plaintext-capable legacy runner. Any change to an existing
provider schedule, removal of plaintext archives, new key placement or
production restore requires its own owner approval. Keep historical evidence
without reporting it as fresh backup proof.

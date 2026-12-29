# Verified two-host automatic release

The new controller is a locally installed, pinned control-plane bundle, not a script automatically executed from the next Git commit. It observes the protected default branch and requires the exact default commit's 21 required successful checks and matching branch protection. Never re-enable the old single-host observer or the old Coolify auto-deploy configuration while this controller is active.

## Production model

- Google Cloud builds the exact Git archive for ARM64, validates the image revision and pushes to the existing private registry. The Mac pulls the exact verified image; it does not compile the application.
- Cloudflare continues to route to the two private stable web edges. The controller changes private pointers using atomic compare-and-set; no recurring Cloudflare edits.
- There is one authoritative PostgreSQL/Redis and one active combined worker. The Mac is web-only. The new separate private worker readiness broker admits only the current and candidate workers and refuses ambiguous combined ownership. Existing data connections are not restarted during worker handoffs.
- Cloud and Mac standbys start privately, with the candidate worker holding no active marker or external egress. After exact private web readiness, each pointer changes, a fresh private connection through that stable proxy must prove the new revision, then its superseded web drains while the other origin and original worker remain healthy. This forces pooled tunnel connections to reconnect before public readiness verification. Only after both origin verifications does the worker handoff transfer the single lease; all five readiness endpoints must confirm the same commit, digest and schema.
- Pre- and post-release encrypted snapshots must match on the cloud, Mac and R2, with full offsite readback verified. Snapshot capture rejects a release change mid-backup. The old rollback containers and images are preserved.
- Coolify's private **OxSteed Verified Release History** resource receives a real deployment of a small static, immutable receipt image only after both web origins, the sole worker and the encrypted snapshot are verified. The legacy Coolify resource is not the controller; its old deployment history is not rewritten.

## Release gate

Automatic promotion is deliberately conservative. Ordinary client/docs/release-helper-only changes can progress after exact CI and unchanged migration catalog. Server runtime, dependencies, workflows, Dockerfile, or other compatibility-sensitive changes need independent review of the exact base release, commit tree and paths using the protected local compatibility record. A candidate may not declare itself safe. Any historical migration edit is blocked; new SQL requires a separate exact reviewed additive-schema bridge and tested rollback. No automatic destructive migration or production encryption activation. The initial WMS/contact-read-disabled runtime policy is pinned: if either was activated separately, the controller stops before building rather than disabling that feature or activating it implicitly; update the trusted policy after verified activation.

## Recovery

The fsync-backed journal serializes release effects. A pending network or worker ownership operation after a crash is ambiguous, so the controller stops rather than repeating it. Inspect actual pointers, worker admission/lease, running containers and readiness before any manual reconciliation. If release succeeds but backup or history fails, healthy serving origins stay live; the exact post-release backup or immutable history receipt can be retried without running the rollout again. Subsequent releases wait for this recovery.

The currently installed initial configuration is a one-time controlled operational bootstrap. Do not run the staging scripts again on an already configured host. All commands require access to the authorized Mac and private Google IAP route. Never copy credentials into Git or print runtime environment files.

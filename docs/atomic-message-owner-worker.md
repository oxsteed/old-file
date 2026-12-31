# Private one-shot owner worker (source only)

This is the transport companion to the installed owner adapter. It does not
install the trust policy, generate keys, approve a user operation, inspect
production, establish host fences or run from the application server.
The operator must separately verify the signed exact owner answer, current
backup and keyring, physical Docker network, private unexposed DB, stopped
fleet/worker/cron, independent continuous maintenance leases, immutable
candidate source and actual schema/census. No test-mode or synthetic path
exists in the executable. Do not deploy it as an application CLI or service.

The root-only disposable worker uses a pre-existing authorized Docker runtime
image and the exact immutable candidate source+lockfile runtime dependencies,
mounted read-only at the reviewed application path. Pin the actual image
digest rather than a mutable tag, no default image entrypoint, no TTY, no
ports, no host networking or Docker socket, no privileged container or
additional capabilities; use the independently attested existing private
DB network and named container identity. Mount the independently installed
root-owned policy at its fixed path
`/etc/oxsteed/atomic-message-owner/policy.json` (0400), and the private
owner journal directory at the exact policy path, mode0700, writable and
durable outside the throwaway container. Never mount any actual app .env,
real recovery identity or Docker daemon socket. Keep root UID only to read
the private trust policy. No core dumps, no provider credentials, and no
capture/TTY/logging driver that retains stdin or protocol output. The
trusted host controller must hold the maintenance/host-network fence
throughout; keep the app stopped if the outcome is uncertain.

**Process entry:** `node /reviewed-source/server/scripts/runPrivateAtomicMessageOwnerWorker.cjs`.
The operator's trusted host supervisor must construct its own reviewed
container invocation using the observed image, network, mounts and policy,
not copy example placeholder values into production. No positional options
or flags. Start with private pipes and no environment PG* overrides,
NODE_ENV=test, or active read/write/cutover switches. Run exactly once for
one approved operation; no automatic retries or restart policy.

Wire protocol: compact JSON lines encoded UTF-8, exactly one LF per frame;
use JavaScript JSON.stringify-compatible representation (no duplicate keys,
pretty formatting, BOM, CRLF or pipelining). Parent holds stdin open until
the terminal response, and does not log request contents. First and only
secret frame (max 1 MiB, 15 s):
- type `request-v1`
- approval: exact signed canonical owner envelope `{body,signature}`
- expectedCensus: exact ten-family approved census
- env: exactly ENCRYPTION_KEY, OXSTEED_KEK, OXSTEED_DEK_KEYRING, raw values
- expectedMessagingKeyId: pinned active messaging key ID
- databasePasswordBase64: canonical base64 of the private password bytes
  (base64 is framing, not protection; keep the pipe private).

The executable emits six `{type:"fence-challenge-v1",challenge:{...}}`
frames in this exact order: reserve, connected, locked, precommit,
readback-connected, readback-verified. Each contains a fresh random nonce,
signed approval intent digest, lease scope, exact host binding and target
digest, actual physical identity and other-client count when available.
The host independently rechecks the real held leases, stopped fleet,
container/network/published-port evidence and physical DB condition, and
uses its externally trusted fence signer to produce the fresh reply. Return
only `{type:"fence-reply-v1",phase,nonce,reply:{body,signature}}` within
12 seconds; no speculative/pipelined/late reply. The adapter itself checks
the actual signature, exact challenge hash, lease continuity, writer absence
and expiry; the worker framing is not authority. A challenge reply is
bounded to 128 KiB; protocol output frames are bounded to 32 KiB.
Maximum operation protocol window is 10 minutes.

Terminal success is `verified-v1` with ten family totals and the four
atomic/readback/source/gate booleans, no user identifiers, ciphertext,
keys, config, source text, raw driver errors or row digests. Any refused
frame, process exit, missing receipt, expired/revoked lease, disconnect or
unknown response is not permission to retry or restore service. Inspect
the actual durable atomic journal and reconcile independently; specifically
a commit-entering or ambiguous journal keeps the maintenance fence held.

Raw input frame buffers and decoded password buffer are zeroed after use;
configuration references are cleared and the disposable process exits.
JavaScript JSON strings/driver-internal strings cannot be guaranteed
forensically erased, so isolated no-swap/no-core-dump execution and prompt
container destruction remain required. Never persist the cleartext input.

# Canonical two-scope release admission bridge

This source-only guard-bridge consolidates the independent Station/parcel
and manual business-invoice guards on exact protected base 6670000.
No schema, product price, launch, provider, data or settlement change.
Single common primitive server/services/scopedReleaseFence.js pins two
scope definitions, operation names, fixed filenames, and error behavior:
Station/parcel throws the existing operational 503 AppError; manual invoice
controller returns its existing scope-specific 503 response. Independent
generations/counters mean closing one scope never closes the other.

Both product adapters bind a fixed singleton at module load; no request
input, env-controlled file path, arbitrary scope route, or dynamic
operation name. Existing tests use explicit injected state in isolated
factory only. Canonical parsed root-owned read-only file format, bounded
inode read, no symlinks, no write authority. Two exact localhost diagnostic
GET routes are mounted immediately after requestContext and BEFORE origin
lock/canonical/maintenance middleware, because normal public origin
protection otherwise denies a local probe. The diagnostic itself requires
actual local and remote socket loopback, rejects forwarded headers, returns
404 for remote, sets no-store and never accepts writes. No health endpoint
or Cloudflare readiness changes.

Use the separate product documents for exact route census, runtime
lease/worker and schema gate details. Provision both exact scope control
files open before the one common guard-only rolling release. Verify
both origins and the sole worker have the guard, no old unguarded
origin/connection remains, and each real process status/RO root file. Then
close only the scope whose release is next, same exact generation on
both hosts. Read active counts through each exact live process and verify
database writer/transaction drain; a new/restarted PID with zero counters
is not proof that previous work settled. No unrelated user operation or
general health pause. Keep scoped control closed if any uncertainty,
and reopen only after verified intended release on both origins and
sole worker, backed up, and separately authorized. Product-specific
files remain independent; no broad money-stop or global maintenance.

Messaging currently deliberately has no entry in registry: PR #1629
125100 quote currency snapshot allows legacy NULL inserts while old
routes still permit quote conversion/approval/schedule/payment-request
without verified snapshot. Exact commerce scope must account for the
business quote controllers, chat share/revise/respond/schedule, in-chat
Credit/request/refund/proof, business policy approvals, expiry worker and
other real writers/readers before extending the allowlist. Do not fence
all messaging or infer complete authority from migration. A future
reviewed scope may reuse this mechanism with its own fixed control and
operation list. No speculative new scope mounted.

Proof: independent prior six Station/parcel and three invoice synthetic
tests plus two shared scope/early-diagnostic tests. Actual deployment
requires protected CI and source/role/mount preflight. No live testing,
provider call, or production change by author.

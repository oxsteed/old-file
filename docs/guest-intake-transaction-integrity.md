# Guest client intake transaction integrity — verified independent fix

No migration, activation, provider or external delivery change. This change addresses the existing intake writer integrity defect, not JSONB field encryption.

## Reproduced on real isolated PostgreSQL 16.16

Using the actual controller handlers, provider JWT authentication and live guest-thread permission scope, actual guest token verification, actual guest chat/intake and marker migrations, and a fixture-only socket mock:

1. Forcing the marker INSERT to fail caused createIntake to return HTTP 500 while one new open intake row remained committed without a corresponding message. Similar nontransactional follow-up/response writes could persist the mutation before a marker or parent-counter failure.
2. Two actual simultaneous database connections submitting the same open intake both returned HTTP 200. The original response SELECT FOR UPDATE was a standalone pool query and its lock ended before UPDATE/message/count.
3. Two actual simultaneous follow-ups both returned HTTP 201, but the final intake had only the original q and one q_2 field; the second concurrent addition was lost.

These red reproductions were run independently against the unmodified default base before the fix. Native test uses fresh private Unix socket and datadir with no TCP listener or host database credentials.

## Narrow correction

All create/follow-up/response writers share a single READ COMMITTED transaction per operation and use a stable lock order: parent guest session, exact scoped intake (for an existing intake), actual marker INSERT and parent count/times. Follow-up discovers parent ID without taking an intake lock, then reloads the exact intake under the locked parent and current provider reply scope. The provider path uses the existing guest-inquiry helper/business membership and effective permission rules with an optional transaction client; for this path only, membership/overrides are evaluated on the current transaction after parent lock, without stale permission cache or populating that global cache. Default other callers keep their existing cache/pool semantics. The verified guest path checks the same middleware-provided token and profile binding on the locked parent using existing token hash, verified-at and expiry predicate at the current statement time. No new account/role/guest grant or capability is introduced. Existing GET intake access is unchanged.

The three existing literal marker writer calls use the same guest message encryption helper, with its explicit transactional option, so a future staged writer does not start its own independent transaction. Its source gates and exact marker payload remain unchanged. The original field normalization/duplicate-suffix handling, 12-new-fields per round, required/effective response merge semantics, intake state/return body, sender and counters remain unchanged. Repeated response on the now-completed intake returns the existing 409, and concurrent follow-ups see each other's committed fields. Invalid/missing input, withdrawn intake or forbidden caller returns the existing denial without mutation. Failed INSERT/UPDATE/encryption/counter rolls back the whole transaction; the socket broadcast is invoked only after COMMIT. Existing parent status, guest claim, storage and retention/erasure policy remain untouched.

## Evidence

`chatClientIntakeTransaction.test.js` supports a local synthetic PostgreSQL 16 binary cluster via `INTAKE_TEST_NATIVE_BIN=/opt/homebrew/opt/postgresql@16/bin` and a PGlite sequential fixture when `PGLITE_MODULE` is supplied. The real native two-connection tests reproduce and then verify concurrent responses and follow-ups. Sequential tests exercise provider JWT/member/owner scope, removed/nonreply members and fresh deny override, token/parent scope and guest token expiry between middleware and locked write, forced marker/counter failure rollback, stage encryption key failure rollback, existing empty/absent/case-sensitive merge semantics, exact staged marker decrypt, complete counters and postcommit broadcasts. No provider, production user, database, key, deployment, or remote operation. Existing in-chat commerce unit fixtures were updated for the actual parent/counter/guest-token contract; the original exact sixteen guest marker writer callsites census remains unchanged.

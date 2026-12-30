# Business invoice manual review: scoped release admission and compatibility

Source only; no deployment or owner authorization inferred. The exact guard-only
predecessor adds no schema, financial policy, environment setting, provider or
public-facing page. Existing /ready and /api/health remain unchanged. Candidate
#1601 a855c1b2 has one additive reviewed migration at 20261229125000, SHA256
1dbebb03db7d16603eff73ba02539188ce715e871f8bada536992775c5df6644. Re-evaluate
timestamp and exact catalog against actual default after practice or any other
pending migration; never rewrite landed migrations or silently skip an unknown.

The two actual exported controller functions are wrapped, not a CDN path
filter: POST /api/businesses/:id/invoices/:invoiceId/pay/proof (submitProof)
and /pay (confirmPayment). Every invocation goes through the wrapper after
existing authentication/finance access guards. grep of the exact base shows
only these controller routes, no worker call site. Other business, helper,
superadmin, card/Credit/Stripe, reminder and settlement paths retain existing
rules. This does NOT certify the separate superadmin manual mark-paid route,
provider settlement, or real bank evidence.

Root-owned metadata file /app/server/runtime/release-metadata/business-invoice-manual-release-fence.json
is canonical JSON {generation:<64 lowerhex>,state:"open"|"closed",version:1}
in key order shown, LF terminated. Directory and file root-owned not group/world
writable, file visible read-only through the existing volume; root must verify
actual mount and inode in every exact web/worker runtime. Atomic replacement of
control bytes on each host, independently verify same closed generation.
Missing, malformed, unreadable, symlink or unknown production control denies
only these operations (503); no request/header/env path override. Tests and
local development retain their existing workflow. Production role proof must
establish NODE_ENV=production. Actual admitted controller Promise remains
counted until finally, including committed/rolled-back work and notification,
not until transport closes. No automatic retry or cancel of admitted writes.

Direct app-container loopback GET /internal/release/business-invoice-manual-fence
returns only state/generation, exact two active counters, total and PID;
Cache-Control no-store. Mounted before origin-lock/public middleware solely
to avoid giving diagnostics an origin credential. Strict req.socket remote
and local loopback, no proxy headers; public/nonloopback returns 404. Verify
actual ingress/direct routes cannot obtain diagnostic data through proxy path,
and independently inventory every real process (including any worker import).
A zero count on one process is not proof for another. A queued auth request
reaching actual handler after close is denied by the same control.

Recommended sequence (requires owner-approved controlled rollout and actual host
proof, not executable here):
1. Independently verify exact default, all current CI, artifacts, rollback and
   encrypted recovery. Deploy the guard-only base code as a **reviewed old
   compatibility image**, not the unguarded old image. Keep file open while
   existing routes intentionally still serve. A standalone immutable
   server/migration-compatibility.json in that bridge image contains version:1,
   migrations mapping ONLY the exact reviewed invoice file to the SHA above.
   Existing migrationCompatibility and webSchemaPreflight already recognize
   exact applied marker/checksum only; normal unmodified old readiness would
   otherwise reject 125000 and cause downtime. Rehearse exact role identities
   old expected catalog before/after and rollback against expanded schema.
   Do not commit blanket compatibility bypass to ordinary target source.
2. Close the manual gate in every actual process with same generation, prove
   old unguarded processes/listeners/admission gone, verify direct-path denial
   plus zero counters across all guarded web and applicable workers. Independently
   confirm authorized current DB sessions and no competing migration; no provider
   calls/real receipts. Keep general site, provider webhooks, admin paths and
   unaffected worker jobs serving.
3. Under original advisory migration lock, exact current catalog and hash source,
   no preexisting columns/table/functions/markers, bounded 1s lock acquisition,
   exact reviewed DDL (strip only verified outer BEGIN/COMMIT), insert exact
   migration marker same transaction. Verify all 6 columns, immutable empty
   ledger, 3 exact functions/triggers and revoked public execute/table access,
   existing invoice balances/status/history unchanged within locked transaction.
   Nonmanual amount writers may legitimately continue after the transaction:
   do not assert all live balances frozen afterward. Abort on lock timeout or
   unexpected namespace/evidence; unknown COMMIT acknowledgement stays closed
   and requires separate read-only reconciliation, never auto-replay.
4. Independently verify new schema marker+catalog and existing old bridge
   readiness, deploy new reviewed writer to both web origins/sole worker with
   control CLOSED. Verify new exact readiness, sole worker, old guarded
   process drain, role privileges, retained prior payout keys/real encrypted
   recovery, actual pending evidence policy (source docs require retention/
   anonymization before retiring keys). Only separately approved reopen once
   old writers gone and actual admission generation is consistent. If rolling
   back, retain additive schema/fence, return to exact guarded old compatible
   artifact and keep manual routes closed; never re-enable old vulnerable writer.
   Old cached UI missing version receives 409; new UI requires reread.

Independent exact native disposable PG16 bridge rehearsal:
- conflicting old row lock times out in 200ms, rollback leaves no marker/ledger;
- exact one-transaction 125000 DDL plus marker commits with same prior money;
- old proof clears binding; old confirm fails without receipt; exact new simulated
  same-transaction bound consumption works, old repeated marker fails;
- provider/admin-style no-marker amount and helper write remain intact;
- triggered ledger immutability and PUBLIC execute revocations verified.
This complements existing #1601 full mounted route+keyring tests; fixture uses
synthetic ciphertext marker, not real encryption/real payment validation.

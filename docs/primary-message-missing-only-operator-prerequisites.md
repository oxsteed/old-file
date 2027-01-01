# Owner-only primary-message missing-copy prerequisites

Source-only: the checked-in owner approval literal remains false. No production
route, CLI activation, runtime feature switch, migration, key change, plaintext
removal or provider request is authorized by this document.

## What the bounded repair does and does not do

The actual `security/primaryMessageMissingOnlyMaintenance.js` operator uses the
existing dedicated messaging key. Its AAD binds the source message ID, conversation
ID, sender ID, message type and client message ID. Its bounded full corpus check
authenticates every retained existing copy under the expected current key, checks
deleted/redacted dispositions, reads only eligible missing body bytes, inserts one
new shadow (no upsert), verifies each inserted envelope, then checks the complete
post-corpus and exact original envelope fingerprints. Existing rows and metadata
are not changed. There is no activation of broad or scoped writers, strict reads,
erasure changes, history rewriting, notification, search or export behavior.

In an arbitrary synthetic native PG16 fixture, 41 source messages and 34 original copies
include exactly seven missing bodies (four nonempty text and three attachment
messages with empty bodies and synthetic attachment metadata). The actual operator
fills seven and authenticates all 41, preserves all 34 existing ciphertext/version/
timestamps and every source row including attachment JSON, and refuses a stale
retry. Empty plaintext authenticates a legitimate zero-length ciphertext payload,
not a missing value. This does **not** encrypt, download, read, alter or claim
protection of attachment metadata, file names, storage objects, or signed URLs.
Those are separate scopes. The fixture is not a production baseline or authorization.

The actual live count-only receipt must independently pin the exact current
database identity, migration ledger digest, current messaging generation, total,
deleted, existing-shadow, missing eligible and canonical erased counts. Reconfirm
the expected missing type/body-shape breakdown under the exclusive writer fence:
the current operator enforces the total/missing/lifecycle counts and typed AEAD,
not a separate attachment-metadata or per-type count input. Refuse any drift,
noncanonical type, malformed scope, unexpected erasure/corruption or orphan.
No identifiers or content should be published in the receipt.

## Role and authority

A normal application login, owner/superuser, role with BYPASSRLS, role membership,
CREATEROLE, CREATEDB, replication permission, inheriting or non-login role is not
eligible. The isolated, temporary operator LOGIN must be separately owner-approved,
authenticate directly (session_user=current_user, never SET ROLE), be limited to
one private operation and one connection; never embed credentials in tracked
source, command arguments, logs or receipts. Root/administrator provisioning and
later full revocation are external to this module. If an already-approved exact
role doesn't exist, obtain explicit approval for creating a temporary role and
the exact grants, or stop. Do not broaden the ordinary application's grants.

Effective grants on the four reviewed relations only:

| Relation | SELECT | UPDATE | INSERT | DELETE/TRUNCATE/REFERENCES/TRIGGER |
| --- | --- | --- | --- | --- |
| public._migrations | yes | yes | no | no |
| public.users | yes | yes | no | no |
| public.messages | yes | yes | no | no |
| public.message_content_envelopes | yes | yes | yes | no |

No relation ownership, role membership or grant option; no column-level additional
INSERT/REFERENCES grant; no schema or database CREATE; no mutation privileges or
ownership on other user-schema ordinary/partitioned/foreign/view relations.
The source-only strengthened proof checks this exact effective privilege matrix
before and after the bounded repair. It intentionally does not create, modify,
grant or revoke a role. Native PG16 proves that column-only UPDATE cannot acquire
either required lock: SHARE and SHARE ROW EXCLUSIVE need table-level UPDATE for
this grant design. Do not pretend this credential is physically insert-only;
it can update the four named tables. The trusted operator source is intentionally
the only code invoked. No source UPDATE is issued. If the owner requires physical
insert-only enforcement, a separately reviewed restricted lock-authority
mechanism is required; do not weaken the table locks.

Before installing or using that temporary credential, independently inspect the
actual database for effective PUBLIC/inherited reads, sequence usage/update,
application SECURITY DEFINER EXECUTE, default privileges, additional object
ownership, database/session authentication, network exposure and competing
sessions. Existing system catalog/public-extension reads are not certified by
the four-relation proof. Unexpected authority requires review; never silently
revoke PUBLIC permissions on shared production objects as a workaround.
Independently verify actual migration-derived body invalidation function and
trigger **definition** (AFTER UPDATE OF content, FOR EACH ROW, exact function
deleting only the corresponding sidecar in the same transaction), primary key,
FK cascade, version constraint, relation persistence and absence of RLS/partitions/
inheritance/extra writers or shadow-side triggers. The module verifies the expected
ledger hash and enabled named trigger, not a complete live catalog definition or
independent server/receipt provenance.

## Controlled execution sequence (not a runnable production instruction)

1. Pin exact default/deployed tree, reviewed owner maintenance source bytes, current
   migration journal and catalog checks; fresh hosted mandatory native proof.
   Obtain authenticated current backup and independently verified recovery with
   the same existing keys. Pin privately the current dedicated non-bootstrap
   messaging key identity and independently prove key continuity. Never print,
   rotate, regenerate or replace any key.
2. Obtain explicit one-shot owner approval for the actual count-only scope and
   temporary credential grants, maintenance boundary, private operation artifact
   and restoration; no broad activation or plaintext deletion. Keep protected
   default and public deployment source-OFF. A separate, exact reviewed private
   one-shot artifact may enable only the owner literal after these proofs. It
   must not be merged, installed in an ordinary worker, or used with a generic
   SQL shell. No runtime environment override or test-only enabling path in a
   real operator.
3. Hold the existing release/backup/maintenance exclusion and pause automatic
   deployment. Close/drain all app and workers, scheduled delivery, erasure,
   notifications, old DB sessions and independent writers; verify actual
   current source and no competing configuration/DDL/role writer. Preserve the
   prior public/config state and backup provenance. Reconcile exact fresh
   private count-only shape while fenced; perform no repair if counts or
   attachment/body-shape drift or any disallowed case exists.
4. Verify direct temporary LOGIN identity and exact role facts, immutable private
   operator and inputs; invoke once using reviewed local transport. The transaction
   takes NOWAIT SHARE locks on migrations/users/messages and SHARE ROW EXCLUSIVE
   on sidecar, authenticates the full corpus, inserts only absent copies, checks
   all old fingerprints unchanged and exact final counts, commits once.
   Do not retry against the stale pre-counts after timeout or unknown ACK.
5. On failure with known rollback, verify exact prior corpus and no new copies
   before any separately approved retry. On unknown commit ACK, keep writers/
   ingress closed, never replay; use an independently authenticated read-only
   census of full current-key corpus and original immutable evidence to determine
   whether it is still the old or exact complete new state. Unexpected partial/
   corrupted state is a reconciliation blocker, not an instruction to overwrite
   or delete rows. No plaintext/source mutation is needed to revert a successful
   additive copy; do not remove newly authenticated copies merely to restore
   application code. If recovery truly needed, invoke a separately authorized
   verified restore policy, never ad hoc DELETE.
6. After a confirmed commit, independently verify exact new authenticated count,
   zero missing/orphans/invalids, unchanged source and prior-copy fingerprints,
   unchanged keys/catalog/config, and sole expected runtime authority. Revoke
   the temporary role's exact grants, remove credential and LOGIN, verify no
   residual role/session/grant or private owner-on artifact in the live app.
   Use authenticated final encrypted backup/offsite/recovery evidence and
   restore the same previously approved source-OFF application/readiness/worker/
   deployment posture under existing maintenance recovery protocol. Only a
   verified terminal state may reopen normal operation.

A repaired current corpus is not a global completeness claim. The ordinary
legacy code may add new messages or invalidate copies; separately approve
writer coverage and strict-read cohorts. No attachment, message history,
notification, FTS, export, erasure or plaintext-retirement work is inferred.

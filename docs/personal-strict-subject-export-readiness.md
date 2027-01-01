# Personal strict subject-export readiness

This is a hard-off source candidate. Both `READ_PERSONAL_STRICT_SUBJECT_EXPORT`
and `PERSONAL_STRICT_SUBJECT_EXPORT_APPROVED` remain false. The existing
whole-primary and whole-subject strict flags remain unchanged. No enrollment,
migration, role permission, production data, key, backup, export or email is
authorized here.

## Actual reader and scope

`server/services/primaryMessageSubjectExport.js` is shared by the verified
self-service privacy ZIP route and the CCPA access delivery workflow. Existing
subject/recipient eligibility remains exact: a named canonical personal party
with a canonical sender, or the named business customer. An ambiguous authored,
business-side or third-party relationship refuses the **entire** export.
Unenrolled data follows the existing legacy behavior when the personal stage is
OFF. Whole-primary/whole-subject strict export remain separate and cannot be
combined with the new personal stage.

When the personal stage is eventually activated, a relevant enrolled subject
export cannot fall back to plaintext even if this independent export gate is
still OFF: the metadata-only plan detects a marked row and refuses. Unmarked-only
exports retain the existing data/recipient contract. The new stage-specific
reader checks the complete bounded candidate set and all parent scopes:

1. Begin a bounded transaction. Read a metadata-only plan, with the existing
   candidate eligibility and cap (10,000 rows), before opening any body or
   shadow. An independent stricter cap of 128 planned parent conversations
   prevents unbounded parent locks; exceeded cap explicitly requires a larger
   delivery workflow. Neither cap silently truncates the export.
2. Lock planned parents in sorted order using the existing strict cohort
   helper, even unmarked parents (owner enrollment uses the same lock).
   READ COMMITTED observes current marker state after locking rather than
   accepting a stale enrollment snapshot. Current canonical retained parties,
   marker generation and exact existing messaging key are rechecked for
   enrolled parents. The actual restricted non-owner, non-bypass login and
   marker-read-only structural policy must pass. Any scope/lock change refuses.
3. A single authoritative candidate+budget statement masks every marked
   original using CASE and budgets marked ciphertext vs unmarked original
   bytes. Exact metadata plan equality is mandatory (identity, sender,
   receiver, timestamp, conversation, business, marker); a new/moved/deleted
   candidate means refuse, not a partial or misleading export. Newly marked
   rows never project their original even if the initial plan raced.
4. Load the exact marked IDs using strict full projection (no original body),
   same locked parent, current sender and recipient, exact timestamp, current
   dedicated-key authenticated envelope and text-only immutable cohort shape.
   Every body must authenticate, including unedited historical rows. No
   fallback, overwrite, receipt, notification, search or content mutation.
   Return the original allowlisted DTO fields and order only after all rows
   pass and actual total clear bytes remain within the existing bounded export
   budget. Commit read/lock transaction once; rollback on refusal.

No new attachment metadata or file is exported or encrypted in this cohort.
Existing legacy attachment entries continue to export the same body (including
empty) and legacy DTO fields. The staged immutable personal schema explicitly
requires jobless non-business canonical retained parties, plain nonempty text,
no attachment metadata, replies, edits, system artifacts, business mirror,
departure or scheduled work. A conversation containing such material cannot
be enrolled merely because all primary body copies now authenticate. Soft-deleted
rows are excluded by the existing export policy. A partially erased marked
conversation may make a complete legal export unavailable under the present
strict retained-party contract; an independently reviewed retention/subject
disclosure policy is required before activation. Never invent a replacement
content or silently drop the entire thread to report a complete legal export.

## Caller and delivery boundary

The self-service route still requires the current authenticated subject,
verified password/email-code token, unexpired/unconsumed record, full data
assembly and one-use claim before response. Under the scoped stage, impersonated
requests refuse before verification lookup. CCPA admin access delivery still
uses the recorded subject request and verified current email, existing admin
permission, encrypted-at-rest artifact, hash/TTL/single-use authenticated
subject download and notice-only email. Scoped impersonation refuses and the
current delivery email now must match **before** opening message bodies. These
changes leave legacy OFF behavior unchanged; no real recipient, file, delivery
or provider is used in these tests.

Activation requires an actual full mounted verified ZIP/CCPA success and failure
proof under the same restricted role/schema, not just helper tests. Verify
complete multi-family export scope, exact current request/role and contact
generation, concurrent token claim/expiry, no provider or log exposure,
encrypted artifact/authorized download and legal erasure/disposition. Preserve
the existing legal workflow; a user whose scope cannot be completely verified
must receive an explicit unavailable/review result, not a partial archive. The
existing test-mode optional-source bypass for full self-service export is not
evidence of mounted native success.

## Proof and remaining release gates

The existing mandatory native primary caller fixture invokes the exact shared
service on a disposable PG16 restricted LOGIN and actual staged cohort schema:
arbitrary synthetic marked authored/received texts, unmarked legacy text and
empty attachment body, deleted and unrelated records; both canonical subjects,
recipient/DTO parity, no originals returned from marked path, explicit hard-off
marked refusal, owner/superuser denial, valid-shape wrong-AAD denial, actual
parent NOWAIT contention and a concurrent candidate insertion between plan and
read, no source/receipt/fanout changes and post-erasure refusal. Production
source literals remain false; approved variant uses in-memory fixture-only
source compilation. Ordinary legacy/global subject-export rehearsal and
mounted request refusal tests remain distinct.

Before any actual enrollment or strict read: independently authenticate backup/
recovery, dedicated existing messaging key and exact count-only corpus, owner
immutable marker classification and full eligibility, current role/trigger
catalog/grants, all old writers drained, enrolled current-key AEAD of every
retained body, complete actual route coverage (including remaining admin,
support, global FTS/search, exports, receipts, history, lifecycle/erasure and
attachment handling), body-free notifications and no stale artifact or standby
path. Keep original plaintext and rollback/runtime gates untouched. A missing-
copy backfill, including authenticated empty attachment bodies, proves only
body-copy coverage, not attachment metadata/objects or strict enrollment.

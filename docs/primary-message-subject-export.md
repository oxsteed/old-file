# Primary message subject export correction (source candidate)

The prior self-service privacy ZIP used a nonexistent `messages.receiver_id`
column via an optional query that could falsely return an empty export; the
admin access export used that same absent column with SELECT *. Both also
refused the entire message export if strict message-body reads were enabled.
This candidate uses the same bounded, explicit projection for both consumers,
without enabling encryption or changing any retention policy.

The direct case includes non-deleted messages in a personal two-party
conversation where both author and current export subject are the named
participants. The recipient is the opposite named participant. The business
customer case follows the existing named-customer message-read authority:
an inbound message's recipient is that customer; for the customer's own
message to the business, receiver_id is null rather than inventing an
individual recipient, and business_id identifies the business. It never
turns a staff, owner, manager or delegated business inbox permission into
a personal bulk export of other people's conversations. Where an identified
subject authored a message or is named in an otherwise ambiguous business
or noncanonical (crew/site-contact/third-party author) thread, it reports a
scope-review error without decrypting or delivering anything. Deleted
messages are not resurrected. Other message stores, retention exports,
historical staff membership, shared-workspace recipients, and access rights
in exceptional cases still require an explicit policy and reviewed delivery
workflow; this is not a claim of complete privacy-law compliance.

One statement takes an MVCC-consistent scope and bounded read. It checks
all related canonical metadata for ambiguous records before selecting bodies,
then applies an exact 10,000-row cap and 16MiB stored-body ceiling before
building an aggregate. Excess does not produce a partial export. In strict
mode the only body SQL reads the authenticated message envelope and its
row/conversation/sender/type/client-request AAD; the plaintext column is
not selected, measured, or used as fallback. Missing, malformed or
cross-row ciphertext fails the entire export. Only seven outward columns
survive; no internal envelope, index, credential, provider, attachment
or metadata values are emitted. An ambiguous or oversized self-service
request is not consumed; a rejected access request is not stored, mailed
or marked accepted.

The native PostgreSQL fixture uses a private, synthetic socket-only PG16
cluster and an isolated PGlite run exercises the identical SQL:
direct sent and received messages, business-customer directions, foreign
message exclusion, soft-deleted message exclusion, noncanonical authors
and business-side denial, strict source-only reads, missing/tampered
envelopes, and both byte and row limit refusals. Actual user data, provider
requests, production keys, activation, and migration changes are not part of
this candidate. Keep the remaining content search and retention gates closed
until independently verified.

## Independent first read-only cohort (exact base 9c020a9d1336569838f3bf338f8dc1b8b06932c0)

The already-staged primary message bodies should not require simultaneous search, gallery, edit history, thread receipt or notification cutover merely to verify the subject-owned primary export reader. This is an independently bounded **source read cohort**, not approval to activate. The two actual production call sites are the self-service authenticated/password+email-verified privacy ZIP and the authorized CCPA access-request compiler. They call the same helper without runtime strict options. New `READ_PRIMARY_SUBJECT_EXPORT` and `PRIMARY_SUBJECT_EXPORT_APPROVED` literal switches remain false; an independent enablement requires both explicit approval and `STAGE_PRIMARY_MESSAGES` (new canonical writes must retain exact shadows); broader primary read, search, edits, notifications, and other family read flags need not be enabled. Existing global strict read still implies strict export. Production callers cannot override via options/environment; test-only strict helper requires explicit test context.

The read SQL remains the same single bounded MVCC statement and exact subject eligibility policy described above. No receipts, user disclosure, provider or mutable state touched by the helper. Caller-level review remains critical: self-service ZIP builds all data first and then claims the export verification token; recognized ambiguity/limit/cipher errors return explicit 409/503 without consuming it. CCPA access compilation checks the verified delivery profile before writing an encrypted artifact/email delivery and status record; failed compilation exits before these. Existing entire-ZIP/CCPA data and delivery policy is unchanged; other export families are not covered, no claim entire legal export is encrypted/compliant. Current self-service route's NODE_ENV=test optional-source bypass means source and helper proof does not count as a new mounted end-to-end ZIP test. Actual full route, response/cache/log controls, identity/expiry and failure/consumption semantics, scope decisions for exceptional records, exact current role and full source-key/read tests remain activation gates.

Expanded existing rehearsal now applies actual 20261227034000 envelope table and invalidation trigger: any old same-value body update invalidates the canonical shadow; strict reads fail without fallback; stale/oversized original plaintext cannot be treated as proven covered. Authenticated wrong-AAD, missing body, row cap, **ciphertext** byte cap, deleted/foreign data and ambiguous business/third-party author are tested. Positive strict read works under metadata-only SELECT and exact sidecar column permission, while direct plaintext SELECT is denied42501 and legacy export query under that role fails explicitly. Native PG16 test uses a distinct authenticated synthetic LOGIN over the same private socket (fixture owner separately pins exact native cluster/socket/data path); PGlite repeats SQL on a restricted fixture role. The test compiles in-memory literal variants only, proving unapproved or unstaged independent enablement refuses, verified synthetic gate selects strict SQL while global read remains false, and production wrapper with caller-supplied strict option cannot force it. Actual checked-in constants remain false. This is not a production ACL grant, deployment, actual key operation, or live corpus proof.

Before activating even this cohort: independently verify complete lawful eligible current corpus and envelope coverage/current key from authoritative snapshot (including actual ambiguous-scope disposition), source-off→staged writer enablement and old-writer drain, authenticated recovery and rollback, least-privilege effective reader and two exact mounted consumer proofs. Never infer 139 prior staged values imply all future writes/compliance reads are ready. The existing primary history endpoint has a due-scheduled-write side effect and separated decrypt→receipt updates; those are intentionally outside this read-only cohort. No global cutover or plaintext retirement.

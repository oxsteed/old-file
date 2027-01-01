# Confirmed career application private text — source OFF

Reviewed exact #1671 source 76f7788dbccfc372a7bb0481411216b57e2913e5. No active migration, production connection, keys, provider call, registry promotion or activation. All writer, strict reader, maintenance and explicit cutover gates remain false.

## Existing schema: confirmed screener answers

`public.career_applications.screener_answers` is an existing JSONB column. The new successor distinguishes opening-bound typed snapshot `{scopeVersion:"opening-v1",content:{$encPath:...}}` from the earlier row-only staged wrapper. No reinterpretation or silent fallback between formats. Bind to exact immutable bigint application ID and opening ID, purpose jsonb and exact table/column/path. Whole exact six-field answer records are authenticated as canonical typed JSON; no arbitrary nested fields, duplicate question IDs, malformed payloads, proxies/accessors, wrong opening/row/key or unknown wrapper versions. Actual normalized question types, finite tenth-resolution number answers, bounded prompt and shift choices preserved. Historical row-only/plain values remain compatible only while strict is OFF. Strict requires writer and explicit cutover approval. Existing row-only synthetic backfill is not a real opening-bound owner operator; runtime backfill refuses even if an old maintenance gate is accidentally selected.

The mutable `user_id` is not in AAD: existing verified guest claiming can attach the same application to a user without reinterpreting ciphertext. Actor authorization is separately enforced:
- Signed-in apply: actual application/current opening row lock, exact user identity, non-erased active user under lock.
- Guest confirmation: same current opening/application row lock, guest application still unclaimed, exact confirmed guest request ID/opening/application binding under lock; caller already authenticated token/opening/expiry and wrote its confirmation in the same transaction. No token values copied or emitted.
- Exact CAS update of screener snapshot and existing pass/fail operational flag. No intermediate plaintext SQL write when active. Current dedicated explicit wrapped JSONB key and exact persisted scope/content/decision readback before commit. Source actor, opening, application lifecycle, marker/payload/decision drift fail closed.
- Prepare the encrypted receipt before received notifications or related writes; actual existing evaluation and auto-reject order retained. A receipt is usable only for the same caller transaction object and screen evaluation and only once. OFF calls no additional SQL and preserves original legacy update.

Read surfaces: employer list/detail already authorize opening/business/location scope before calling presenter; list does not include answers, hidden identity detail returns null without decrypting even a corrupt marker, visible detail authenticates exact opening scope. Pass/fail remains operational. Applicant DSR export selects application rows by exact authenticated user_id and decrypts only that authorized opening-bound snapshot. Worker/quick-apply/withdraw/offer responses and learner transition expose explicit application fields, not raw internal wildcard rows. Erasure already clears screener_answers and cover_letter in its authorized transaction; typed stale anonymized marker refuses, no new retention or legal-hold behavior. Protected mounted/CI, actual bounded counts, current key/role/recovery and reviewed scoped owner conversion are still needed before activation.

## No existing encrypted cover-letter successor: additive schema sketch only

`public.career_applications.cover_letter` remains S3 plaintext-debt. `server/staging/career-application-cover-letter/schema.sql` is deliberately outside the active migration runner. Proposed sidecar `public.career_application_cover_letter_private.cover_letter_encrypted`: S3 encrypted (classification proposal only, not promoted), AAD exact application ID + opening ID, static schema/table/column/content path, reuse dedicated JSONB key. `application_id` is an O1 immutable foreign key proposal. No runtime writer/reader, active DDL or backfill in this change.

The existing registered-user and guest-confirmation writes must be independently adapted to capture the canonical cover letter under the same current actor/opening row lock, with exact typed null/absence distinction, persisted current-generation authentication, no intermediate plaintext in a future authoritative storage design. The proposed sidecar is additive compatibility only; it cannot retire plaintext by itself. Parent-trigger invalidation removes stale copy on cover text, opening, application identity or erasure revision changes, and FK cascade on deletion. Current guest claim may attach user while content remains bound to immutable application/opening. PUBLIC table/function access revoked, fixed SECURITY DEFINER search path; role grants require separate actual operator review. No arbitrary table access.

Read inventory for future cover migration:
- `services/careers/applications.js`: register and confirm INSERT, employer presenter hides identity/cover letter until offer, only visible detail/list displays cover; internal wildcard rows must not be exposed. Candidate application/quick-apply/withdraw/offer result controllers return explicit IDs/stages only.
- `services/careers/privacy.js`: applicant user-scoped data export; must preserve authorized text, not publish opaque markers.
- `services/careers/retention.js`: authorized legal-hold-aware anonymization clears canonical cover and screener. Proposed sidecar invalidates/deletes, no change to retention decisions.
- Other wildcard internal reads (offers/background/billing/learner handoff) consume operational data/explicit DTOs; complete future reader inventory and mounted tests required before strict activation. No additional user-facing behavior now.

**Boundary:** The pending guest cover/screener JSON work is not end-to-end protection while confirmed cover_letter and any legacy confirmed screener answers remain plaintext. Do not activate pending strict cutover as if this boundary were closed. Only source scaffolding exists for cover letter.

## Evidence and proposed count-only preflight

Native PG16 disposable exact application/guest migration slices and real restricted LOGIN: signed-in/guest actor+opening checks, concurrent actor/request row fences, current typed snapshot without intermediate plaintext, reader compatibility, guest claim continuity, altered persisted decision rollback, scoped denial, staged cover sidecar ACL/invalidation/cascade and retention null. Legacy PGlite row-only/OFF source proof remains green. Targeted actual service presenter/export and transaction-bound receipt consume/replay proof; focused Jest regression added for hidden/visible/export behavior. Mandatory hosted native checks added. No real data.

Suggested owner-only read-only aggregate preflight (not executed; actual exact relation/columns and full RLS visibility must be independently guarded, no identifiers/values returned):

```sql
SELECT count(*)::int total,
 count(*) FILTER (WHERE cover_letter IS NOT NULL AND cover_letter<>'')::int cover_nonempty,
 count(*) FILTER (WHERE jsonb_typeof(screener_answers)='array')::int legacy_answers,
 count(*) FILTER (WHERE jsonb_typeof(screener_answers)='object' AND screener_answers ? 'content' AND NOT (screener_answers ? 'scopeVersion'))::int row_only_marker,
 count(*) FILTER (WHERE jsonb_typeof(screener_answers)='object' AND screener_answers->>'scopeVersion'='opening-v1')::int scoped_marker,
 count(*) FILTER (WHERE anonymized_at IS NOT NULL AND (cover_letter IS NOT NULL OR screener_answers IS NOT NULL))::int erased_nonempty
FROM public.career_applications;
```

Shape counts never establish authenticated coverage. Actual owner/role/key/retention, count stability, complete writer/read inventory, compatible rollback and downstream mounted approval still required.

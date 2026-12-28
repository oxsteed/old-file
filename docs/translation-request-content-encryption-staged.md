# Staged translation request raw/normalized history (source OFF)

Existing translation platform schema migration 275, request table
translation_requests.source_text and normalized_source_text (both nullable).
One physical writer: translationRepository.createTranslationRequest, called
by translationService.translateText from synchronous, legacy batch, and
worker batch flows. Exact originals and existing normalized strings are
separately retained. completeTranslationRequest and failTranslationRequest
mutate status/provider/cache key/warnings/metadata, not text. Existing shared
translation access continues exact requester_user_id + cache_key EXISTS.
Only text read: listTranslationHistory, authenticated /translate/history,
existing own requester equality, count, created-at order, page/offset and DTO.
That DTO exposes sourceText, not normalizedSourceText. NULL requester never
matches the history equality, not a guest history grant. No changes to
provider routing, batch lease/progress, cache TTL or hash, review policy,
status, requestType, response metadata or error handling policy.

Dedicated 1:1 sidecar: explicit wrapped messaging-DEK v2, exact row UUID +
current nullable requester UUID + field AAD. Authenticated typed framing
distinguishes null, empty, and every exact string (including leading tag
characters). Stage atomic insert+returned-row exact parity. A legacy text
or requester update invalidates the shadow, including the existing user
ON DELETE SET NULL FK. Original request remains retained, without granting
guest or other requester access. Existing row deletion cascades. Cache key
finalization, status changes and language FK unlink do not mutate the body
or its owner and do not invalidate it. Strict own history authenticates both
fields from explicit projected metadata/ciphertext; returns original DTO
with sourceText only; unavailable/corrupt data fails entire response with no
plaintext fallback. New stage failures are generic; existing provider/status logging and warning/error metadata remain outside this stage.

64KiB UTF-8 each value, exact typed wrapper and bounded envelope. Existing
service limits normalized characters, not raw bytes: oversized historical
or staged raw values are blocked, not truncated or normalized differently.
Controlled owner tool requires source gate before DB, explicit
--owner-approved-bounded-run, --after-id START/UUID, --limit 1..100,
--backfill/--verify/--rotate only. Exact locked requester metadata before
body. Known pseudonymized subjects blocked without old body reads. A NULL
requester can be a genuine guest or a historical unlinked former user:
missing shadow blocks without reading or inferring prior owner. New staged
guest writes bind exact NULL; existing valid NULL-owner shadow verification
and rotation reported separately, not assumed historical guest evidence.
No new retention/erasure mechanism or claim of cleanup. Owner proof requires
all retained rows from START and zero failures, missing, oversize, active-key
mismatch, erased-blocked, or NULL-owner-blocked; unresolved historical
attribution and policy continue blocking activation.

Both original source columns remain plaintext debt; all three source gates
literal false. Shared cache44800, Redis, other metadata, error/warning
copies, batch input/result JSONB and unkeyed hash remain separate blockers.
No real provider/credentials/requests/data; no production execution.

Synthetic evidence: 85/85 Jest tests, eight suites, zero skips. Actual
PGlite canonical schema and repository methods demonstrate atomic rollback,
typed null vs empty/exact raw vs normalized, own pagination/count and
unrelated/NULL denial, completion/failure/cache-key reference preservation,
old update invalidation, corrupt hidden normalized field blocks whole
history page, per-row owner proof/rotation, historical missing NULL shadow and
pseudonymized owner skipped before body SELECT, exact existing account unlink
and row cascade, oversized retained unchanged. Prior shared cache and
translation/provider-mocked legacy regressions and bearer ownership passed.
Registry: 20,878 columns, 1,698 tables, 553 JSONB, 96 encrypted, 5,613 debt
unchanged, 265 hashed; contact inventory 564 exact, zero pending. History
passes exact parent7abefbee5. Parent integrates other parallel migrations
before publication.

# Staged shared SQL translation cache encryption (source OFF)

Existing translation platform schema migration 275. Scope is exactly
translations.normalized_source_text and translations.translated_text.
One physical writer: translationRepository.saveTranslation, shared exact
cache_key upsert. Three read contracts: findApprovedTranslationByCacheKey
(internal, approved only), getTranslationById (exported internal method),
getTranslationForRequester (public GET, exact signed-in request ownership via
EXISTS matching current cache_key and requester_user_id; guests have inline
POST results but no lookup by ID). Existing worker, provider, legacy batch,
message translation and other content workflows remain unchanged.

The cache row is genuinely shared across requesters. translation_request_id
is only the first stored request pointer; ON DELETE SET NULL, not ownership.
No guessed creator/owner binding. Dedicated additive one-to-one sidecar, both
fields explicit wrapped messaging-DEK v2 with exact row UUID/cache key/source
and target language/field AAD. Staged insert or same-key conflict update uses
original repository SQL and verifies returned persisted source identity/text
plus actual output, then writes and authenticates each shadow in the same
transaction. Old body or bound-context updates invalidate the shadow;
existing cache-row deletion cascades. No change to request FK unlink or
review metadata. Strict projected rows authenticate both fields even on
translated-only legacy DTO; no plaintext fallback, no broadened predicate
or ciphertext disclosure. Original field values retained and nonnull schema
preserved; empty string is not null.

Bounded exact 64KiB UTF-8 per field and canonical ciphertext cap; unsupported
larger retained values block proof rather than truncate. Controlled owner
tool requires source gate before DB, explicit --owner-approved-bounded-run,
--after-id START/UUID, --limit 1..100, --backfill/--verify/--rotate.
One row lock and both actual original text byte equalities; bounded SQL
ciphertext fetch; rotates only authenticated existing shadows. Full proof
requires all retained rows from START and zero missing, failed, oversized,
or active-key mismatch. No automatic deletion/retention or external
translation; counters only.

Activation blockers:
- Current raw/normalized translation_requests history; original batch
  input/result JSONB and miscellaneous provider/glossary metadata copies
  remain separate. Neither cached hash nor payload is proof of subject.
- Redis translation-platform cache still contains translated JSON payloads
  with existing 30-day TTL; separate detection keys (7-day) and legacy
  translation cache exist. This stage does not alter lookup, TTL, cache
  availability, provider routing or Redis behavior.
- Existing SHA256 normalized text/context cache key is not a keyed blind
  index; dictionary resistance and replacement need separate exact
  compatibility proof. No new hash/search semantics in this stage.
- No observed existing shared SQL cache expiry sweep. Source/translation rows
  can be shared across users and guests; first-request FK can become null
  when requests are removed and user FK can become null on account deletion.
  Historical mixed-requester subject erasure and retention policy are
  unresolved. No invented owner proof or generalized purge.

All three source gates literal false; no production or live provider access,
real translated messages, keys, or data cleanup. Both original columns still
named plaintext debt. The SQL stage alone is not complete message encryption.

Synthetic verification: 69/69 across six focused Jest suites with actual
disposable PGlite canonical schema and real repository methods. Same key and
concurrent request submission (single engine serializes), stable row/create
date, two independent requester grants, unrelated and guest denial, approved
filter vs scoped detail, exact DTO, fail closed on mismatched input/conflict,
atomic rollback after update, legacy trigger, field/row/language/cache key
binding, corrupt source blocks translated-only lookup, rotation and active key
proof, oversized historical refusal, cache-row cascade, existing request and
account unlink while other requester retains access. Existing translation
platform and user-content regressions passed. Registry gate: 20,873 columns,
1,697 tables, 553 JSONB, 94 encrypted, 5,613 named debt unchanged, 265 hashed.
Contact inventory unchanged (563 exact candidates, none pending). Migration
history against exact stacked parent d18237da8 passed. Parallel 43800/44000/
44400/44600 integration remains coordinated by root.

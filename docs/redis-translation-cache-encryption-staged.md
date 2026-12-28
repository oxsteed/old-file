# Staged Redis translation cache envelopes (source OFF, no SQL migration)

Actual active source: modules/cache/translationCacheService.js, called by
translationService.translateText. Existing key
translation-platform:v2:translation:<SHA256 of exact existing normalized
text, source/target languages, tone, glossary ID/version, model policy
serialized context>; GET JSON.parse and SETEX JSON.stringify with TTL
2,592,000s (30 days). Shared cache identity, not user ownership; existing
requester validation and optional glossary permission happen upstream.
Inline translation results, own history and SQL approved cache behavior
unchanged. Cache JSON includes translatedText and existing provider,
model, confidence, warnings, glossary hits, translation ID and optional
provider attempts/latency; envelope protects exact serialized payload.
Provider's needs_review output currently may be cached as before; no new
review or approval rule. Cache miss still falls through to approved SQL
cache and then existing provider path. No external calls in this work.

Legacy utils/translationCache.js has no active import found in reviewed
source, but exact existing whole-string cache operations are covered:
translation:<source>:<target>:<MD5 raw text>, GET/SETEX, MGET/pipeline
in same positional order, DEL exact key, 2,592,000s TTL. Empty string is
still a miss. Identity/same-language and whitespace short-circuit remain.
On miss the existing translateService.translateTexts path remains, including
its 24-hour bounded in-process cache and existing fallback to originals.
No new legacy route or provider behavior. Language detection caches store
language codes only and are unchanged: translation-platform:v2:detect:
<SHA256 text> and lt_detect:<MD5 trimmed text>, 604,800s (7 days).

New helper uses existing explicit wrapped messaging-DEK v2, canonical
full authentication tag, AAD actual namespace/full original key and
payload kind (platform JSON vs legacy string). Strict plaintext/corrupt/
wrong-context or missing-key entries are ordinary cache misses, never
returned as source text. Bound serialized platform JSON at 256KiB, legacy
UTF-8 string at 64KiB; malformed type, oversized data, unavailable keyring
or failed cache writes skip the cache only, not the already returned
translation. In strict legacy batch each item's miss is independent and
SETEX only writes authenticated valid values, preserving ordering, duplicates,
TTL and deletion. Writes never fall back to plaintext when gates on.
Retired key is usable when explicitly in configured keyring; no read repair
or TTL extension on read.

No schema migration, new key family, hash, TTL, retention, requester scope,
promotion or provider semantics. Existing hashes are unkeyed and still
susceptible to dictionary inference; do not claim that value encryption
encrypts key names or the detection metadata. No Redis scan, purge, rewrite,
backfill, live cache access or key custody. Old entries naturally expire or
miss after reviewed cutover. Critically, older legacy binaries can interpret
raw ciphertext value as translated text. All three literal gates remain
false; write/read are required to activate together only after explicit
cutover approval and a coordinated fleet drain. A rollback to any older
legacy reader also requires coordinated safe handling of still-present
encrypted values; do not turn these gates on using a mixed deployment.
Historical shared-cache subject attribution and retention unresolved, raw
SQL copies, request histories, batch JSONB, provider copies and legacy
in-process cache separately reviewed. No production or real translation.

Synthetic verification: 53/53 tests in eight suites, zero skips. Actual cache
modules with isolated in-memory Redis mock (all GET/SETEX/MGET/pipeline/DEL
recorded) and actual translation service using mocked SQL/provider functions:
unchanged legacy plaintext key/TTL and both detection caches, authenticated
payload round-trip, context/key/kind swaps and tamper miss, retired-key
readability, invalid/oversized/unconfigured writes skipped, SQL-approved
fallback then mocked provider/review and cache-hit reuse, different requesters
keep existing per-request history call, Redis read/write/pipeline failures
nonfatal, legacy per-item order and duplicate/empty behavior, exact deletion
and no TTL extension. Existing Redis config/lifecycle, translation service,
SQL request/cache PGlite and contact-inventory regressions passed.
No actual Redis connections, provider requests, real text or data.
Registry unchanged 20,899 columns/1,702 tables/553 JSONB/101 encrypted/
5,613 plaintext debt/267 hashed; contact inventory566 exact/zero pending.
No new migration; exact wave12 parent f6f9b952 history passes.

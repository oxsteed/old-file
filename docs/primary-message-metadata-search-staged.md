# Primary message metadata-only search: source OFF

This is a strict-reader coverage change, not a new search index, search
algorithm or E2EE. The actual primary encryption read/stage/cutover
source flags stay hard OFF. Existing normal content searches are
unchanged except the separately verified exact empty-offset count fix.
No live data, provider, real key, activation, reindex, cleanup or deploy.

## Independently reproduced pagination correction

Separate commit 27e484b6689011dc85ba200b7b1f36e9e275af7b. Actual
PostgreSQL synthetic before/after: the in-thread, global all-message and
conversation-list searches had matching totals 2,3,2 but returned
0,0,0 for an offset beyond the last page. COUNT(*) OVER has no result
row to carry the count when a page is empty. Keep original page query
and exact filter, FROM/JOIN and WHERE scope; only on no rows and
offset>0, run same scoped count without LIMIT/OFFSET. No change to
actual result ordering, predicates, selection or hasMore formula.
Count is current at the follow-up query, not a new repeatable-read
snapshot. Normal nonempty first page unchanged.

## Narrow strict reader coverage

In-thread `messageController.searchMessages`: parse existing query and
filters, when strict only q-empty may proceed. Existing exact participant
check including canonical business helper/owner/effective membership,
site contact, crew fallback, conversation ownership, sender me/helper,
date range, attachment presence, deleted-row exclusion, LIMIT/OFFSET,
count and response shape retained. Strict projection uses primary
authenticated fullProjection rather than SELECT m.*: no content_tsv
or legacy plaintext body in the SQL projection. Authenticate exact row
and conversation for each result before returning, strip sidecar fields;
missing/invalid body fails rather than emitting partial or fallback.
No new attachment URL policy: existing metadata/result contract
unchanged; attachment storage encryption and URL safety independent.

Global `messageSearchController.searchAllMessages`: q-empty only in
strict mode, preserve current canonical view grant including existing
site contact (not adding crew route to global search), active and
nonarchived conversations, live nondeleted messages, sender/date/
attachment metadata filters, exact existing ordering, result fields,
limits/count, no exposure of unrelated business memberships. Strict
bodyProjection + present for each exact row/conversation. Existing
global message-level hasFiles/needsAttention behavior not changed.
No plaintext or new index. Corruption on an unauthorized/excluded
row cannot affect authorized results; corruption on an authorized
selected row fails entire body response.

In strict mode nonempty q returns explicit
primary_message_encrypted_search_not_available. Existing normal search
remains fully available while gates OFF. No substitution of metadata
results for a content request.

## Remaining search, gallery and export blockers (unmodified)

- In-thread escaped ILIKE substring; global/conversation
  English plainto_tsquery over trigger-maintained content_tsv with
  GIN OR escaped substring ILIKE; trigram index on original body
  (657 migration), admin message-text ILIKE and main activity search.
  These are distinct actual semantics; existing ASCII scoped HMAC
  helper would miss Arabic/CJK/other script text, partial words,
  stopword-only search and stemming/diacritic behavior. Do not
  silently replace or persist any new plaintext index. Current
  original tsvector/trigram debt remains until approved search design,
  owner-verified coverage and explicit cutover.
- Full conversation-list search deliberately stays blocked even q-empty:
  SELECT always computes has_unread_quote from actual embedded
  `mq.content LIKE '%[quote:business|' || bq.id || '|%'`; needsAttention
  repeats it. business_quotes.conversation_id exists but not proven
  equivalent for historical structured marker rows. The existing
  latest-preview lateral query also lacks deleted_at filtering:
  no silent scope change in this stage. Need independently approved
  authenticated operational reference proof with historical exact
  semantics before enabling that reader.
- Thread gallery: exact current newest 500+1 candidate rows where
  attachments nonempty OR original body ILIKE '%http%'; links extracted
  using existing URL regex, same-message dedupe and count/truncation,
  attachment keys removed and URLs authorized/resigned. Do not return
  attachment-only silently or store derived plaintext has-link index.
  A bounded exact decrypt-only scan could be considered after proving
  literal matching/collation, false-positive candidate semantics,
  long-history completion and authorization; not implemented.
- Privacy ZIP and CCPA compileUserData existing receiver_id query
  references field absent in actual canonical messages migration.
  ZIP optional read can omit message section; CCPA compile fails.
  Direct two-party received-message scope and authored messages vs
  business delegated/site/crew/internal/historical/deleted scope
  require separate product/legal authorization. No expansion,
  reconstruction, silent narrowing or export-policy change here.
  Strict primary export remains explicitly unavailable.

Other message mirrors and notification/provider copies are independent
families. No debt reduction or new schema in this stage; registry 55
encrypted/5,613 unchanged debt and exact review inventory unaffected.
No source gate enabled.

## Synthetic verification

Actual PostgreSQL route fixtures cover baseline offset count failure,
source-OFF content q and exact after-last-page count, strict metadata
thread/global sender/date/attachment filters, authenticated output
with no content_tsv or ciphertext leakage, direct current owner,
site contact, assigned/view-all/owner, denied/foreign/revoked expiry
or override, archived global exclusion, deleted message exclusion,
wrong scope/corrupt body and nonempty q/conversation strict refusal.
Existing search/permission/thread/gallery/primary/contact regression
suites run; no live database, storage signer, or provider operations.

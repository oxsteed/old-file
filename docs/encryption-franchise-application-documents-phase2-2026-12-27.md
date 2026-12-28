# Bounded franchise application documents: staged encrypted object shadow

Scope: existing local private `franchise_application_documents` UUID
rows (identity, entity, financials, territory-plan), not Didit/provider
identity images, franchise compliance evidence, SOP signatures, territory
brand assets or any other family. Original source
`franchise-documents/<application UUID>/<128-bit random>[extension]`.
The earlier separate repair preserves the existing audience after approved
handoff, rechecks the actual open territory in the upload/review transaction
and durably reserves original bytes. No retention, hold, legal approval,
financial or review-state change in this additive stage. Application and
uploader foreign key behavior is unchanged; all retained rows including
rejected and nullable uploader are in scope. No source deletion/sweep,
no new file type restrictions in the legacy route.

Migration 20261227043800 adds three operational metadata fields (opaque
random 256-bit shadow pointer, fixed format and timestamp), classified O1;
original filename, review notes and other data are neither reclassified
nor removed. Source-hard-OFF writer and reader; no environment, request or
test can enable production. Future writer requires explicit wrapped
uploads key and OXSTEED_KEK, both durable exact source/shadow reservations,
source read-back with actual declared stored size and magic MIME and exact
supplied bytes, canonical full authenticated v2 envelope. AAD includes
immutable document UUID, application UUID, category, original and opaque
shadow key, MIME, byte size and exact filename. Mutable uploader/reviewer
IDs (can be NULL by FK retention), review status and territory owner are
not cryptographic identity. Existing generic multipart accepts more
audio/video formats than UI comments; strict matching follows its actual
accepted magic types and preserves legacy behavior. NULL/zero size,
unrecognized type, noncanonical parent key or missing storage fail proof,
never reconstruct or silently skip. 10 MiB input cap, bounded canonical
envelope, two concurrent decrypt operations and provider wait, exact
full tag/readback. No real provider or actual records accessed.

OFF both applicant and HQ retain existing 600-second signed URL detail
and on-click remint contract (legacy safety scope check applies). Strict
detail bundles omit all ciphertext pointers, format and timestamps, expose
no signed URL and advertise only capability if metadata present. Existing
applicant/HQ authenticated remint route returns safe metadata, then
`?content=1` authenticates bytes. Applicant current exact detail predicate:
nondead owner OR original applicant before approved/launched (rejected/
archived original applicant read preserved). HQ retains original
requireAdmin/live TOTP/global manage_operations chain; strict reads
recheck actual active/nondeleted user role and TOTP plus current global
grant (super-admin existing bypass), repeat current scope and exact
document metadata after decrypt before release. No unsupported new role
or access grant. No-store, attachment disposition, nosniff, CSP, no signed
ciphertext route. Both actual UIs use the same scoped Blob helper; auth
epoch/current application guard, stale result cancellation, length check
and temporary URL revocation. Legacy on-click signed URL behavior
unchanged. Strict capability never falls back to a legacy URL.

Cleanup checks every retained document row, including rejected and unlinked
uploader, for either source or shadow under exact queue lock; no direct
delete on uncertain transaction. Explicit owner CLI supports bounded <=10
backfill, verify, rotate and aged **shadow-only** orphan reconciliation,
never enumerates original plaintext. No scheduler. Old delayed remote put
after process death remains existing distributed orphan risk, mitigated
only for staged shadow via bounded owner inventory. Physical parent
cascade, retention, any legal holds and historical raw filename copies in
activity/notifications/review remain separate review/debt; do not invent
legal retention policies or sweep historical source documents.

Owner proof before any separate activation: verify explicit wrapped active
uploads DEK and key custody, deployed writer coverage, complete repeated
quiesced row census from zero UUID cursor (all statuses incl nullable
uploader), identical retained original/shadow authenticated bytes and
actual MIME/size, current key generation, no missing/corrupt/old/failed
or skipped rows, independent storage/restore verification. Wait out existing
legacy signed URL TTL before source read cutover. A page, local test,
merge, or timestamp is not activation. Separate reviewed owner decision
required for writer/read flags and future plaintext removal.

Verification uses only memory storage, disposable PostgreSQL WASM and
synthetic data. Actual 7 server suites 50/50 passed (16 optional migrated
DB tests skipped), real router/strict HTTP with mid-read handoff, account
or HQ grant/TOTP change, authenticated binary and real migration/current
key/nullable uploader/rollback worker checks. Registry and immutable
migration gate passed. No production data, provider, notifications or
identity documents used.

Actual browser fixture passes applicant and HQ controls (legacy URL,
strict authenticated Blob, changed account and selected dossier cannot
release deferred bytes). All mock routes local loopback; no real
document downloads or upload. Final browser 1/1.

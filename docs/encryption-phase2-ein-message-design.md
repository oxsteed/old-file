# Encryption Phase 2 checkpoint: EIN applied slice + message design

Date: 2026-12-21. Base: origin/backup 70adf2aba. Quality/long-term
prioritized, default ON, decisions D-2441 to D-2444 (flippable).
No production sweep, custody change, or deploy in this checkpoint.

## Brief

- System it builds into: the Phase 1 v2 envelope keyring
  (`server/utils/encryptionKeyring.js`), the blind-index primitive
  (`server/utils/blindIndex.js`, D-2380), the JSONB key-path classifier
  (D-2381), the classification registry, and the rotation/plaintext
  sweeper. No new crypto, no new key custody.
- What it deletes: plaintext EIN writes on business create/update; the
  full EIN in API serializers; the EIN (and its ciphertext/blind index)
  in `business_audit_log.after_state` JSONB snapshots on create/publish;
  the settings-form blank-EIN wipe of the stored value; the lying
  migration-034 comment (corrected via COMMENT ON COLUMN, applied
  migrations stay byte-immutable).
- Gate: `encryptionBusinessEin.test.js` (round-trip, AAD transplant
  failure, blind-index normalization, serializer/audit stripping,
  fail-closed, writer/sweeper/registry wiring, message word index
  scoping) plus the classification-registry verify script. Registry
  debt stays honestly at 5,748: `businesses.ein` remains tagged
  plaintext-debt until the sweeper reports zero and a later checkpoint
  drops the column.

## Applied slice: businesses.ein (spec 6.1 + 7)

Storage: `ein_encrypted` (v2, purpose `tax`, AAD bound to business id),
`ein_blind_index` (HMAC, purpose `identity-tax`, identifier normalizer,
so `12-3456789` and `123456789` dedupe to one index), `ein_last4`
(display only). Legacy `ein` is dual-read only; the plaintext sweeper
gained a guarded `businessEin` surface (convert + null in one update,
error rows left untouched, remaining-plaintext count in the report).
Serializers expose `ein_last4`/`ein_on_file` only, through the single
`withBusinessCapabilities` home, so SELECT * rows cannot leak any
storage form. Full-value reveal behind step-up+audit (spec 6.1) is not
built because no surface needs the full value; decrypt exists only as
a server-side helper. Blank tax id on update keeps the stored value;
managers cannot touch tax identity (unchanged rule, now enforced on
the encrypted columns too).

Remaining identity-tax debt after this slice: W-9 signature data,
verified identity fields, signature storage keys, plate, license
numbers, sanctions birth dates (registry phase2-identity-tax).

## Message encryption design (spec 9.1, not yet wired)

Audit finding: `messages.content` is read/written across roughly 140
server files, and `messages.content_tsv` is a plaintext full-text index
that leaks content even if the column is encrypted. Wiring content
encryption in one checkpoint would break search, moderation, previews,
and notifications in unreviewed seams, so this checkpoint lands the
search primitive and names the cutover instead of pretending.

Landed: `messageWordBlindIndexes(text, scope)` tokenized HMAC word
index (casefold, diacritic strip, stopwords dropped, deduped). The
scope (thread id or user id) is mixed into every token HMAC, so the
same word in two scopes is unrelated and the index reveals neither
words nor cross-thread frequency. Unscoped or unkeyed use fails closed.
Accepted leakage, named: token count per message and within-scope word
equality. Ranking loss vs tsvector must be measured before cutover.

Cutover sequence for the message phase checkpoint(s):
1. Additive `content_encrypted` + word-index table (message id, scope,
   token index) with dual-write behind the single message-insert helper
   surface after consolidating the direct INSERT sites.
2. Dual-read decrypt-on-read for participants; support/dispute/moderation
   reads audit-logged; admin bulk decrypt behind step-up.
3. Search moves to word blind indexes scoped per user/thread; measure
   quality against the tsvector baseline; then delete `content_tsv`.
4. Sweeper converts legacy rows, zero-plaintext proof, drop plaintext
   `content`. Copy in five locales says encrypted at rest, never
   end-to-end (9.2 E2EE evaluation remains a separate design decision
   for Emile with dispute-escrow and recovery design).

## JSONB (spec 8)

This slice applies the classifier rule to a real payload: audit
`after_state` snapshots no longer carry the S2 `ein` key or its
ciphertext/index forms. The remaining 542 JSONB debt columns still
need per-surface key-path classification and per-value encryption;
unknown-key strict gating stays opt-in per writer until each payload
shape is inventoried, because blanket strict mode would break
unclassified legacy writers in production.

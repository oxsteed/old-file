# Offline snapshot key continuity and optional contact sample

Source-only descendant of bootstrap continuity helper `1401bf20378aa1fde7dab3d9c4758e5825128a3f`, reviewed default `7031d363e0261c25e35844da4ad1554a4d6cc674`. Agent used only generated synthetic inputs, no production keys, actual backup files, restored data, SQL, provider, credentials, live configuration, activation or network. This harness is owner-operated only after independent review inside the encrypted network-isolated recovery VM; it is not a runtime import, migration, sweep, or deployment tool.

## Interface and privacy

`node server/scripts/offlineSnapshotKeyContinuity.cjs` accepts exactly raw app.env bytes on stdin (bounded 2 MiB), and optionally `--samples-fd3` for a private bounded JSON row-array stream on file descriptor 3 (2 MiB, maximum 64 rows). It has no DB client, SQL execution, filesystem read except these explicit descriptors, process.env key fallback, provider, file output or candidate patch serialization. CLI emits exactly one metadata/count JSON line; refuses with stable code/nonzero status, no stack/raw values. Buffer inputs and ephemeral KEK bytes are cleared best-effort; JS strings/crypto internals cannot promise physical zeroization, so run in a short-lived isolated process and destroy recovery environment per existing custody procedure. No plaintext temporary file, stdout/terminal/tee for input, shell substitution of secret values, or debug tracing.

Parser matches the current trusted runtime adapter's raw Docker env-file grammar (one LF-separated KEY=value per line; first equals only; no sourcing, interpolation, shell quotes, comments or permissive dotenv). UTF-8 strict, reject BOM in key, CR/NUL, missing/invalid key name, duplicate **any** key, internal blank lines and malformed selected value. Retains only ENCRYPTION_KEY/OXSTEED_KEK/OXSTEED_DEK_KEYRING/OXSTEED_TIN_HMAC_KEY/OXSTEED_BLIND_INDEX_KEY; unrelated values are UTF-8-validated and discarded, not returned. Existing optional empty values remain as supplied. Selected outer whitespace/shell quotes are refused rather than interpreted. If actual archived config format differs, stop and have owner verify the precise live parser/format; do not relax or infer secrets. Existing nonempty explicit keyring is refused for separate rewrap review, not silently rotated.

Generates fresh ephemeral KEK only in process, calls the frozen continuity helper against parsed old env, verifies all 12 current bootstrap DEKs with exact same active IDs/bytes, bidirectional synthetic v2, preserved legacy string and TIN/BI roots. Reports only scalar booleans, mode, purpose count and BI source; no raw keys, values, candidate patch, hashes/probes, row IDs, ciphertext, BI or plaintext. No actual new key material persisted or configured. Old keyring continuity proof does not assert a particular restored row is decryptable, hence optional independent sample proof.

## Authenticated contact sample

Exact source: `server/security/contactFields.js` canonical users writer, `server/security/userContactReadAudit.js`, `server/utils/blindIndex.js`. AAD is purpose contact, table users, column email_encrypted or phone_encrypted, rowId exact canonical lower-case UUID. Email trim+lower, phone trim (not phone_number/phone_e164); BI phone normalization strips punctuation/digits while preserving leading +. Each sample row must be active (deleted_at null), unique UUID, exact eight column names/types: id,email,phone,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index,deleted_at. Required email; optional phone null requires null cipher/index pair. For nonempty plaintext, count both-null missingPairs versus one missing/empty partialPairs, accept only well-formed v2 exact contact-bootstrap-1 active generation, authenticate using old and ephemeral wrapped rings with row-bound AAD, compare both decoded values to exact normalized plaintext and both computed indexes to stored lowercase 64-hex BI. Unknown/v1/other generation, wrong row/auth, missing/partial, null inconsistency, plaintext/index mismatch, invalid/duplicate/deleted rows fail the **sample**, not a false positive. Counts only. Empty/invalid sample carries no coverage. Key continuity result remains independent; sample failure does not hide a successful synthetic wrap, and overall CLI status fails requested bad sample.

A verified sample is **not** a complete sweep/census, persisted production sweep proof, contact readiness, encryption activation, or proof every restored record is readable. Use full owner-authorized current-key census/sweep separately. This sample does not verify stored TIN hashes or noncontact ciphertext; continuity helper proves mathematical equivalence only. Sample selection must not pretend missing rows are eligible or filter all missing ciphertext away.

## Proposed private offline transfer (not executed by agent)

1. Confirm exact authenticated runtime-config archive and **exactly one** reviewed app.env member using existing manifest/archive member verification, then stream that member only (e.g. trusted decryption command → `tar -xOf - <exact-member>` → Node stdin). No extraction to disk or displaying config, no command substitution holding secret data. Check all decryption/tar/subprocess exit statuses; a Node result alone cannot clear an upstream failed producer.
2. On **isolated restored** database, use its trusted local socket, `psql -X -qAt -v ON_ERROR_STOP=1`, read-only transaction and deterministic bounded stratified sample below. Use `docker exec -i` if the reviewed isolated database is reached through Docker so SQL stdin is actually delivered; do not query the live database or use application pool. No real provider interaction. The query deliberately includes incomplete active rows (no cipher/index-completeness filter). It emits one JSON array solely into Node fd3, never the terminal or ordinary log.

```sql
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
WITH sampled AS (
  (SELECT id::text AS id,email,phone,email_encrypted,email_blind_index,
          phone_encrypted,phone_blind_index,deleted_at
     FROM users WHERE deleted_at IS NULL AND NULLIF(btrim(phone),'') IS NULL
     ORDER BY id LIMIT 16)
  UNION ALL
  (SELECT id::text AS id,email,phone,email_encrypted,email_blind_index,
          phone_encrypted,phone_blind_index,deleted_at
     FROM users WHERE deleted_at IS NULL AND NULLIF(btrim(phone),'') IS NOT NULL
     ORDER BY id LIMIT 16)
)
SELECT COALESCE(json_agg(row_to_json(sampled) ORDER BY sampled.id),'[]'::json)
  FROM sampled;
COMMIT;
```

3. Wire sample producer's stdout to fd3 and verified app.env producer's stdout to stdin in the same isolated VM. Use trusted process orchestration with private anonymous pipes, record both producer and Node exit statuses, and only retain Node's one metadata JSON line after all producers complete successfully. If using shell coprocess, duplicate its read FD to 3 before launch, capture its PID, enable pipefail for decrypted tar pipeline, and explicitly wait for sample producer; a process-substitution exit status alone is not adequate. No sample values printed, no SQL text containing real values, no credentials or raw rows in argv/env. Fail closed on any uncertain producer/transaction completion, oversized input or invalid parse.

## Acceptance and limits

`node --test server/scripts/bootstrap-keyring-continuity.test.cjs server/scripts/offline-snapshot-key-continuity.test.cjs`: 13/13 passed (7 earlier continuity +6 new offline parser/sample/CLI suites), synthetic generated keys/rows only. Exact writer sample tests include optional null phone, missing versus partial pairs, wrong row AAD, unknown generation, malformed ciphertext, BI and plaintext mismatch, duplicate/deleted rows, empty/invalid samples, wrong configured BI despite mathematically consistent wrap, raw env duplicate/format/BOM/CR/NUL refusals, explicit mode stop. Local CLI tests use private stdin/fd3 pipes and empty inherited environment; one metadata JSON line, zero stderr and nonzero failed-sample exit. No raw key/sample output. No actual restored catalog, ciphertext or backup was accessed by agent; root's future verified isolated execution is independent evidence and remains distinct from production proof.

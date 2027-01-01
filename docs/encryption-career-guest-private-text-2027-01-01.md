# Pending career guest application private text (source OFF)

Exact scope: public.career_guest_apply_requests.payload.cover_letter and screener.answers[].prompt/answer. This is not the identity-document, banking, medical or tax cohort. Existing four-leaf guest name/phone/resume code and its gates are unchanged; remaining city, eligibility flags, language, identifiers, outcome and other operational fields are preserved. New writer, strict reader and cutover approval literals are all false. No new schema, actual keys, real data, external sends or owner maintenance.

The existing guest-start transaction allocates the exact bigint request ID before any protected payload insert when a future scoped writer is selected. The new typed JSONB envelopes authenticate existing request ID, opening ID, stored SHA256 confirmation token digest, exact field path, screener array index and immutable question ID/type. The token itself is not copied or stored. The producer's exact current values are encrypted before SQL, including typed answer scalar/array/null/boolean/number, and independently authenticated from the persisted INSERT RETURNING receipt before the caller commits. Wrong shape, duplicate question identity, mixed private plaintext/marker, wrong scope/path/key, unknown nested shapes and altered current receipts fail closed. Compatibility reader recognizes new exact leaf markers even with strict OFF; old plain and separately staged four-leaf markers continue existing behavior. Authorized confirmation still selects the exact token hash/opening under FOR UPDATE, checks expiry and prior confirmation before decryption, revalidates current screener questions before creating an application, and retains replay semantics. Never expose markers in returned applicant data.

**Important boundary:** confirmation still writes career_applications.cover_letter and downstream screener_answers (existing separate staged codec, not active), plus other legacy applicant data. Pending guest source-only coverage is not end-to-end recruitment content encryption. No plaintext retirement or cutover claim. Strict new gate requires writer and explicit cutover approval; leave OFF pending bounded actual scope, current dedicated key/role, mounted confirmation and downstream approval. Existing old four-leaf maintenance helper cannot authenticate new typed paths; do not run it against this new format without a separately reviewed successor. No new backfill artifact is provided until a guarded actual census and retention/ownership decision.

Suggested count-only owner preflight (not executed): repeatable-read READ ONLY, row_security=off, exact current table catalog/column type and full visibility verified independently, counts only. No raw rows, identifiers, payload values, digests or tokens returned:

```sql
SELECT count(*)::int AS total,
 count(*) FILTER (WHERE jsonb_typeof(payload)='object')::int AS object_payload,
 count(*) FILTER (WHERE jsonb_typeof(payload->'cover_letter')='string' AND payload->'cover_letter'<>'""'::jsonb)::int AS cover_text,
 count(*) FILTER (WHERE jsonb_typeof(payload->'cover_letter')='object' AND (payload->'cover_letter') ? '$encPath')::int AS cover_marker,
 count(*) FILTER (WHERE jsonb_typeof(payload->'screener'->'answers')='array')::int AS screener_array
FROM public.career_guest_apply_requests;

SELECT count(*)::int AS answer_entries,
 count(*) FILTER (WHERE jsonb_typeof(a)='object' AND a ? 'answer' AND a ? 'prompt')::int AS paired_entries,
 count(*) FILTER (WHERE jsonb_typeof(a->'answer')='object' AND (a->'answer') ? '$encPath')::int AS answer_markers,
 count(*) FILTER (WHERE jsonb_typeof(a->'prompt')='object' AND (a->'prompt') ? '$encPath')::int AS prompt_markers
FROM public.career_guest_apply_requests r
CROSS JOIN LATERAL jsonb_array_elements(
 CASE WHEN jsonb_typeof(r.payload->'screener'->'answers')='array'
      THEN r.payload->'screener'->'answers' ELSE '[]'::jsonb END
) a;
```

Exact native disposable PostgreSQL regression uses migration-defined relation and indexes, genuine restricted LOGIN, actual token/opening SELECT FOR UPDATE, bigint beyond JS safe integer, typed-only insert trigger, wrong scope/question/order/path/key/shape and mixed marker denial, precommit persisted trigger drift rollback, actual row lock and unique-token retry. Existing OFF writer stores original exact legacy payload. Current confirmation route wiring is additionally covered by focused actual service Jest regression (synthetic fixtures, mocked notifications only). No live operations.

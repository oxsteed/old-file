# Franchise invite identity: staged contact reads

Read activation remains hard OFF. The territory standard reminder and territory helper roster/count paths previously joined accepted invitation email to plaintext `users.email`. The invitation email itself is separately classified and remains unchanged.

Strict mode resolves only the specific application's accepted invitations, computes exact normalized keyed blind indexes in process, and verifies ciphertext/AAD and the actual matched email for every matched owner. Duplicate identities or corruption fail closed. The final SQL rechecks invitation ID, email and accepted status, application scope, current user ID and current blind index, and deleted-user state. No whole-table decrypted search, key-in-SQL, or blind-index match alone as membership authority. A missing match can legitimately be an invitation without a current account; activation still requires the separate complete current-key census proof so stale indexes cannot silently masquerade as missing users.

The original reminder recipient union (owner and opening-team helpers) and acknowledgment/idempotency checks remain; roster KPIs retain the accepted invitee/active helper/reporting predicates, flag unavailable on resolver failure, and do not present a successful partial invitee lookup. Directory shows canonical hydrated email only, after application ownership/offer acceptance and city/region constraints. Both files retain exact legacy SQL with the gate OFF.

- Eight existing non-database Jest suites: 45/45 passed.
- Five strict controller/job/service Jest tests: 5/5 passed, including changed/corrupt/ambiguous identity, no inappropriate provider delivery, authorization and row-bound contact.
- Seven disposable PostgreSQL WASM assertions: exact case-insensitive match, foreign/cancelled/unknown exclusion, final recheck, cancellation/email/index change after lookup, wrong AAD owner fail-closed, and deleted-user exclusion.

Remaining large `franchiseController.js` contact paths, including role/ownership checks, multi-user joins and UNION feeds, are not yet migrated. The binding helper is staged for reuse there. No production data/keys or activation used.

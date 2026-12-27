# Work-agreement signature storage proof (source-disabled)

Three named Phase 2 identity-tax debt fields have existing D-2507 ciphertext: work_agreement_signatures.signature_data, work_agreement_change_orders.proposer_signature_data, and work_agreement_change_orders.decider_signature_data.

The current writer's authenticated binding is the signer UUID for a version signature, and the agreement UUID for each change-order signature. These are not unique evidence-row bindings: an envelope transplanted within the same original binding and field cannot be proven to belong to one immutable record. Do not infer legal authenticity, recreate signatures, or claim row-bound evidence from a successful old-context authentication. A row-bound successor format and review of historical evidence remain separate.

The staged owner-only proof performs a single read-only repeatable-read snapshot, checks the actual UUID primary keys and relation shape, disables row-security filtering for completeness (fail closed if unauthorized), and independently enumerates both retained record families using bounded keyset batches. Only signature storage forms and exact operational keys needed for existing party, version, status and timestamp checks are selected. It does not select agreement terms, pricing, evidence descriptions, job data, or user contacts. Oversized payloads are counted without retrieval; no evidence values, identifiers or secrets appear in the count-only report.

- The exact signer role and current agreement version-parent binding must agree.
- A proposer must be one of the existing parties. An undecided proposed change order may legitimately have no decider signature; an unexpected signature or invalid party/timestamp is quarantined. A decided record must have the existing counterparty metadata and required evidence; no invented signer, decision or repair.
- The explicit wrapped identity keyring is checked, and actual full authenticated v2 envelopes classified by known active/retired key. Legacy v1 unbound, malformed, oversized, missing, wrong-key/purpose, wrong binding, conflicting legacy/ciphertext or invalid stored evidence remain unresolved. The existing writer's base64 wrapper/length checks are storage-shape checks, not legal validity. Legacy comparisons are exact, never trimmed or normalized.
- Even complete current ciphertext coverage is explicitly not a row-binding proof or activation approval.

The owner entrypoint and all read-migration/mutation switches remain literal false. Nothing writes, drops, backfills, resigns, accepts, releases money or changes legal authority. The CLI refuses before DB access. Any future owner run or evidence remediation is separately reviewed.

Disposable PostgreSQL applied canonical work-agreement migrations and D-2507 using synthetic unrelated table dependencies, verified valid/retired/mismatched/invalid-role/optional-decider cases, snapshot pagination and actual read-only write rejection. The proof test intentionally illustrates a same-signer transplant that old AAD cannot authenticate to a unique row. Twenty-five focused tests passed with encryption and contact-inventory regressions.

# User contact read migration: final administration and operations checkpoint

Strict reads remain source-off. The owner must prove the actual production
sweep and current-key census before any separately reviewed activation.
These changes are code preparation, not an assertion of production encryption.

- Corporate role assignments, org chart and audit use separately bound
  contact namespaces for assignee, manager, actor and target. History
  retains its existing row scope and redacts deleted-user contacts.
- Agent applications retain their existing employer/subject checks.
  Strict email resolution authenticates the matched user; onboarding
  no longer overwrites an existing user's canonical phone. New accounts
  use actual first/last name columns and a single dual-written contact
  insertion. No provider call, actual account or membership was created.
- Consulting availability, purchases, invoices and CSV use scoped
  authenticated contacts. Invoice snapshot remains the historical
  source for existing invoices. Strict manual-invoice association is an
  exact current-key blind-index lookup with authenticated row binding.
  An unavailable linked purchase contact cannot create a new invoice;
  notices after committed cancellation remain best-effort.
- Audit share owner/admin resolution retains existing grant scope,
  current invitation token/row and account checks, exact contact search,
  partial names, and stable name/ID sorting. No invitation sent or
  accepted in production. Existing separate invitation-address storage
  and historical invoice/contact snapshot debt remain named.
- One Truth keeps existing analyst/region/no-staff scope. List/paged
  suspect contacts are decrypted only after scoped selection; delegated
  masking is still applied before response. Exact canonical email/phone
  lookups use blind indexes; the separately stored last verified phone
  allows only exact full digits (no partial or guessed country).
  Duplicate detection preserves the old digit-only comparison and
  phone_number precedence. Strict mode reads 1,000-row scoped keyset
  batches in a repeatable-read snapshot, validates canonical fallback
  through row-bound encryption/index, groups by a purpose-separated
  keyed digit digest, and returns only member IDs in created-at order.
  Nothing is silently truncated; the existing pair bound still refuses
  oversized result sets. Analyst pagination allocates parameter positions
  after its scope predicate. Access-request email resolution authenticates
  the exact matching row and preserves existing role/grant checks.

Synthetic verification: 7 existing consulting/workforce/role suites 42/42;
6 existing One Truth suites 40/40; 13 actual handler strict tests including
an in-memory PostgreSQL-compatible phone scope fixture with NO plaintext
canonical columns, and 2 actual Express audit request scope/serialization
checks. The audit router's optional full-schema live database tests were
not run against production. Before activation, benchmark the complete
authorized One Truth census on a representative disposable database and
repeat the protected CI migration/rehearsal; do not assume a unit run
proves capacity at live scale. No real data, keys, providers or money
were accessed. All legacy authorization and payment transitions are retained.

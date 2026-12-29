# Clinic cash and dispensing retry identity (source-only)

A lost response after a committed partial cash payment or partial dispense
previously left the remainder available. Repeating the same request could
record a second payment or remove a second quantity of stock even though
the existing balance and quantity locks individually worked.

This followup adds a caller UUID to each existing authoritative cash
payment and dispense record. Unique indexes scope the UUID per clinic
and operation kind. New inserts require a UUID and actor; dispense also
requires a prescription, and new Credit rows are refused. A trigger
immutably preserves the UUID and original scope/actor/intent fields.
Historical NULLs remain unchanged and may be corrected/voided through
the existing authorized paths. No separate money or inventory ledger
is created. Neither operation UUID nor a manual reference proves physical
cash or an external settlement; Credit remains unavailable.

An exact replay reauthorizes the active clinic and staff, then locks the
patient and original invoice or prescription under existing lock order.
Compare actor, parent, tender/exact amount/reference or prescribed
quantity against the recorded row. Return the same record and current
status/current parent with replayed=true without recording a new payment,
dispensing more stock, or allocating inventory. A voided original is
still the original operation; replay does not reverse its void. Changed
intent or actor is rejected, and uniqueness closes the concurrent
different-parent race. Actor-scoped read-only recovery returns only the
operation UUID, recorded status, kind and minimal intent fields after the
same authority checks and audit; unknown/missing is not a success.

The browser records only an opaque UUID and salted request digest in
the current tab's session storage, never patient, invoice/Rx identifier,
amount, tender or clinical text in raw form. The digest is for local
mismatch detection, not authentication or encryption, and is not a
privacy boundary against a compromised browser. It is cleared only
after the authenticated exact response or a matching, recorded read-only
lookup. The check-pending action works even after an invoice or Rx is no
longer in an actionable state. Concurrent clicks, storage failure,
different intent, errors or an unknown lookup retain or block the
pending operation rather than mint a replacement. A fresh tab/device
does not know the old UUID; reconcile first rather than re-enter an
uncertain physical transaction. Same ID scope is durable on the server
as long as the authoritative record is retained; no ordinary hard-delete
path is added. Retention/owner hard-delete policy must be resolved before
pilot use.

Migration is additive and must be applied as a coordinated schema/new
writer release while clinic remains disabled. An old binary cannot insert
anonymous rows after the guard. Historical data is not rewritten. No
production data, real physical cash/stock movement, provider operation,
Credit transaction or launch flags are changed by this proof.

Evidence: isolated mocked service tests assert replay, mismatch,
transaction/authorization and no mutation; browser helper tests assert
same UUID across failure, concurrency, unknown and exact lookup recovery;
protected native PostgreSQL fixture covers concurrent same-ID partial
cash/stock, changed amount/actor, cross-target conflicts, void replay,
direct old anonymous write refusal, immutable intent, and genuine
historical NULL/legacy Credit preservation. Mounted browser fixture
expects the UUID on the cash submit. The isolated native billing/pharmacy fixture passed all ten tests locally;
full migrated DB suites, mounted browser and protected CI remain required. Remaining blockers: clinical policy,
structured PHI beyond vitals, encryption of free prose, audited record
retention and verified settlement integrations.

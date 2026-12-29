# Clinic structured vital measurements: source-only follow-up

The earlier clinic registry wrongly classified the patient-linked numeric
vitals JSONB payload as operational plaintext (O1). A temperature, blood
pressure, glucose or other measure is clinical information when tied to
a patient, even if it is a number rather than free prose.

This follow-up uses the existing identity-purpose, visit-row-bound
`encounter_encrypted` envelope to preserve the complete encounter,
including the exact validated vital values. New check-ins and encounter
edits write only the constant empty JSON object in the legacy `vitals`
column. Partial edits preserve prior authenticated measurements and other
encounter fields. Clinical read and completion checks use decrypted
values; front desk metadata never contains clinical vitals. Invalid,
transplanted or conflicting stored evidence fails closed.

Migration `20261229124600_clinic_vitals_encryption_guard.sql` is additive.
It refuses to proceed if even one legacy visit has nonempty or otherwise
invalid plaintext measures, without modifying any chart. A validated
constraint independently fences the old writers and concurrent inserts.
The legacy column is retained as an empty sentinel, classified S2
never-stored, not as an operational plaintext exception. This code does
not automatically rewrite, delete or drop any existing patient data.

Legacy clinical reads remain compatible before cutover when exactly one
representation exists and its values satisfy the strict numeric schema.
A historical nonempty plaintext record cannot be edited with the new
writer; it requires separately approved authenticated migration. An
approved backfill would have to authenticate existing row-bound encrypted
encounters, validate every legacy measurement, reject mixed/conflicting
representations, lock the exact active facility/patient/visit, preserve
all original clinical facts and prove the source was preserved before
emptying the legacy column. No such operator or production execution is
authorized by this proof. Verify empty legacy scope and complete
encrypted backup/rollback readiness before a protected release; do not
run mixed old/new clinical binaries with active clinic operations.

Remaining independent launch blockers:
- DOB, age and other structured identity/clinical fields are still
  plaintext under prior justifications; care workflow and exact lookup
  requirements need a separate data-minimization and migration design.
- Payment/invoice waiver or void reasons, stock adjustments and dispense
  void reasons are user-entered prose; classification alone does not
  prevent PHI in these fields. Treat as sensitive or constrain to a
  reviewed enumeration plus encrypted free text in separate changes.
- Cash payment and medication dispensing are not yet backed by durable
  actor/clinic/operation/intended-payload idempotency keys. A replay after
  a response is lost can repeat a legitimate partial payment or dispense
  within its remaining amount. A dedicated transactional request ledger
  must bind inputs and outcome, with safe retries and historical
  corrections; a caller-supplied payment reference is not proof.
- Clinical access policy and retention, structured PHI review and verified
  payment settlement remain pilot gates. Clinic and unverified Credit
  settlement stay OFF. No real patient data, paid provider or production
  activation was used.

Evidence: focused synthetic Jest exercises real envelope/AAD, partial
writes, role projection, vital-only completion, invalid storage and
legacy conflict handling. The protected native suites exercise migrated
real PostgreSQL with synthetic records, preflight failure with the legacy
value intact, direct SQL rejection after the guard and encrypted-only
readback. No local full database/browser run is claimed for this draft.

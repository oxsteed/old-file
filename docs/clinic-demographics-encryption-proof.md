# Clinic structured patient demographics — source-only proof

The prior patient row stored sex, date of birth, approximate age and
blood type in plaintext even when associated with an identified patient.
Closed enums and numeric dates do not make clinical information harmless.

This follow-up moves date of birth, age and sex into the existing
row-bound contact-purpose identity envelope. This preserves existing
authorized front-desk intake, correction and age-only roster/match
projection; staff without front-desk access still receive only their
minimal patient match. Blood type moves into the existing row-bound
identity-purpose clinical profile envelope. Only clinical roles read or
modify it. A demographics-only correction never decrypts or rewrites
the clinical profile. Clinical corrections preserve demographic values.
Authenticated duplicate-chart merge compares the actual decrypted facts,
refuses conflicting facts without exposing values, and binds the
surviving envelope to the surviving patient ID before moving custody.

New writes use the complete typed tuple in the appropriate envelopes
and only constant legacy sentinels (sex 'unknown', all three other
fields NULL). Invalid, partially embedded, conflicting or transplanted
stored values fail closed. Before cutover, a legacy authorized read may
use the single old representation; an edit, merge or soft-delete with
nonempty legacy demographics requires a separately authenticated
migration. No automatic clearing or reconstruction is performed.

Migration 20261229124800 is additive and refuses any nonempty plaintext
including soft-deleted/merged source charts. PostgreSQL validates each
sentinel constraint again when applying it. Existing four columns are
retained, classified S2/S3 never-stored for their patient values, not
operational exceptions. This does not itself backfill historical
records. An authenticated, approved backfill must preserve all facts,
detect mixed representations, prove exact row-bound ciphertext, and
produce independently verified backup and reconciliation before
clearing any legacy column. Do not apply this guard to historical
clinical operations without that approval.

Apply only as a coordinated disabled-clinic foundation: an earlier
binary can misread a sentinel as missing data or overwrite a new
envelope while writing legacy sentinel values. No old/new mixed active
clinic writers or readers are safe. Keep clinic and Credit settlement
OFF; verify no historical records or a completed authenticated migration,
required key readiness, actual hosted tests, and a unified release
before considering pilot use.

Evidence: focused Jest uses actual encryption with synthetic keys and
rows, role projections, contact-only correction preserving clinical
ciphertext, encrypted merge with target-row AAD, legacy and malformed
evidence rejection, sentinel write and registry assertions. The
protected isolated native authorization fixture additionally rehearses
migration refusal on a synthetic nonempty legacy row, preserves the
exact old values, explicitly resets only that fixture, applies all four
validated checks and rejects direct old writes. It then tests authorized
clinical and front-desk reads. Hosted native and full CI remain required;
no local native DB, real patient data, provider, production or
activation was used.

Other independently reviewed blockers remain: billing/pharmacy free
prose and clinical line descriptions, clinical access/retention and
patient rights policy, audited owner/staff offboarding, physical custody
and verified settlement integration. This release does not resolve
those policy-sensitive items.

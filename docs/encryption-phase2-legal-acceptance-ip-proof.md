# User legal acceptance retained IP evidence — proof-only, activation blocked

**No source reader/writer migration, legal policy repair, or acceptance
activation.** The two exact existing blockers from the legal signature
checkpoint remain. No real acceptance, login, provider, evidence modification,
production access, key/configuration change or push.

## Source and audit census

- Ordered original 145 creates UUID row/subject/document FK, required
  document_id and version, nullable IP/agent, original signature fields,
  signature_timestamp, accepted_at and cannot_delete_until. 162 creates a
  different type-centric table only if absent; on 145 it no-ops. 587 adds
  nullable modern document_type/name/lifecycle fields, copies old names when
  modern null, and deliberately does not infer type slug from legal_documents
  category. Retain both identities and independent old/new names, timestamps
  and evidence fields. No reconstructed legal text, digest, invented version,
  guessed document ID, subject or signatory.
- Sole modern mutation recordAcceptance in legalDocumentsController uses
  authenticated active account, validates type/version/name; existing active
  row returns alreadyAccepted and repairs only mapped missing consent. It
  delegates INSERT/restore to legalSignatureStore; reacceptance updates the
  same revoked row's modern names/IP/agent and accepted_at, never replaces
  existing document UUID or old signature identity. No IP equality predicate,
  IP-based lookup or IP search in these paths. Existing raw request IP capture,
  user agent and separate consent hash code unchanged. Terms and privacy map
  to consent rows; other document types do not. Revocation clears only mapped
  consents and soft-revokes in its existing transaction. Existing legal
  holds and parent delete/cascade policy are untouched.
- Authenticated self getUserAcceptances and getAcceptanceHistory explicitly
  select IP and return ipAddress; filter owner and active (deleted_at IS
  NULL), optional document type, accepted-time ordering. Admin
  listAllAcceptances selects IP and returns ipAddress under manage_operations,
  with existing subject/date/type filters, pagination and current-profile
  search. Compliance metrics and counts are IP-independent. CSV acceptance
  export under export_data excludes IP; separate legal audit viewer under
  view_audit_log returns event IP and metadata; its CSV projection excludes
  IP. No expansion or change to any grant, DTO, search or filter.
- The separate legal_audit_log event store directly duplicates raw request
  IP on acceptance/reacceptance via logAuditAction; also carries acceptance
  UUID, actor/subject, raw signature names in metadata. Revocation logs
  the revoker request IP and reason rather than reconstructing acceptance
  IP. Neither the immutable historical events nor their legal evidence,
  lifecycle, actor, retention, user/role grants or audit writer are modified.
  In ordered 148/588 schema, UUID audit event identity remains, resource ID
  becomes varchar and actor fields/metadata are reconciled; alternative
  588-only deployments may have bigint event ID. Distinct audit writer/
  protected decoder required before an IP source migration can claim
  broader audit confidentiality. Audit insert currently catches/logs
  errors; do not silently introduce a successful-looking legal event
  lacking required evidence.

## Explicit permanent activation blockers

1. Canonical ordered 145/162/587 retains required document_id while
   type-only legalSignatureStore modern INSERT does not supply it. Actual
   canonical PGlite reproduces 23502 on document_id; no inferred mapping,
   nullability relaxation or legal schema policy change is authorized here.
2. Immutable audit mirror above exposes original raw IP and names separately.
   Existing signature stage's auditMirrorProtected and
   freshAcceptanceSchemaReady return false. This proof-only artifact has
   activationReady() === false unconditionally, no controller/reader/writer
   integration, and no production apply or rotate function accessible.
   Existing authorized user/admin output and old acceptance behavior remain
   unchanged. Do not activate on coverage alone.

## Bounded proof artifact

Migration 20261227054000 creates additive private FK sidecar
legal_acceptance_ip_private without touching original source or adding
ciphertext to its SELECT * shape. Source-only ownerMaintenance literal OFF;
owner apply and rotate remain unavailable. Test-only bounded repair is
available for synthetic proof. V2 explicit wrapped **identity** DEK, exact
typed original row UUID/subject UUID/document UUID or nullable modern type/
integer version, accepted_at, created_at and signature_timestamp with
explicit PostgreSQL timestamp types and exact microsecond epoch (nullable
values remain null). Independent four signer names and nullable agent are
bound; no historical content or identity inferred. SQL null IP differs
from empty, whitespace, raw, opaque and hashed text. Oversize evidence
or binding, unknown owner/document, invalid/mismatched cipher or stale
generation blocks complete proof; no silent clipping, no guessed owner.
Unexpected missing/type-incompatible fields do not get a trigger in
162-only variants and proof refuses unknown context. Source binding
mutation invalidates only shadow (including reacceptance); revocation,
hold/lifecycle-only changes do not erase evidence. Existing parent FK
delete cascade retained; no new retention path or legal hold bypass.

Repeatable-read read-only bounded census covers all rows including revoked,
with schema/FK/trigger proof, aggregate counters/current/retired DEK
verification. Synthetic repair locks parent and uses exact source/context
CAS, old cipher CAS for authenticated retired rotation; does not alter
original rows and does not overwrite corrupt/mismatched ciphertext. No
generic single-binding rotator claim. coverageComplete is not activation
readiness; activationReady remains false even when every known retained
row has current authenticated proof.

Before any runtime migration resolve canonical/alternate writer schema
and actual legal document identity policy; implement separate protected
audit IP writer/decoder maintaining both event identity variants, proof and
grants; coordinate accepted/reaccepted IP shadow writer without creating a
new acceptance requirement, consent divergence, cross-account visibility
or failure of immutable evidence. Verify historical coverage and ownerless/
unknown counts, then strict scoped reader parity and independent permission
for any plaintext removal. Entire source remains named plaintext debt.

Synthetic PGlite uses canonical 145/162/587 plus 148/588 audit reconciliation,
existing legal signature stage, actual scope/history and reacceptance
controller, canonical fresh insert 23502 reproduction, exact historical
proof with timestamp types/nulls, current/retired CAS, unchanged signer/
hold/document/consent behavior, actual audit raw IP mirror, source-off
invalidation, ownerless proof refusal and 162-only incompatible schema
guard. Existing legal route/signature and registry tests are also run.
Registry: 20,970 columns, 1,719 tables, 119 encrypted, 5,613 unchanged debt
at this exact cumulative base.

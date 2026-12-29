# Customer business-policy acceptance IP — dormant proof-only checkpoint

Canonical migration 229 creates UUID acceptance, required customer UUID FK
ON DELETE CASCADE, policy UUID FK ON DELETE CASCADE, accepted_at, nullable
IP/agent and created_at with one row per customer/policy. Reviewed product
source and repository references show no application reader/writer,
customer-facing acceptance route, provider call, IP equality/search,
export or audit mirror for this exact table. It appears dormant; no
inference that production contains zero rows. The proof source census
regression requires explicit review of any new runtime consumer. No new
acceptance/eligibility/payment requirement was introduced.

A business_service_policies row has mutable version/content and policy
ownership, but the acceptance row does **not** capture a version/content/
digest, signer name or immutable policy text. Do not join present-day
mutable text/version/name to invent historical accepted evidence. The only
recorded owner, policy and time identifiers are retained exactly. A
dedicated historical provenance/product review and verified runtime writer/
reader inventory are prerequisites for any later activation.

Additive migration 20261227054400 creates private FK IP shadow. Uses explicit
wrapped identity DEK with exact typed acceptance/customer/policy UUID,
accepted_at and nullable created_at epoch/type, exact nullable agent.
SQL NULL, empty, Unicode, opaque/raw/hash evidence is typed and preserved;
no IP normalization/rehash, no reconstructed historical policy, no guessed
owner or policy. Source/context >64KiB, unknown/current-binding mismatch,
ownerless record, unsupported schema or missing/damaged source FKs block
proof. Old writer mutation invalidates only derived copy; existing parent
deletion/cascade, including policy/customer cascade, remains unchanged.
Current policy edits do not pretend to alter a historical acceptance.
Unexpected source field/type shape does not attach incompatible trigger.

No runtime writer or strict reader; ownerMaintenance literal false, public
owner apply/rotation unavailable. Test-only bounded source-lock/CAS proof
exercises safe missing/retired path without altering original; exact prior
shadow matched for retired rotation. Complete repeatable-read, read-only
schema/FK/trigger and aggregate congruence proof exposes coverageComplete
and permanent activationReady:false. Do not claim business policy
encryption or whole-platform duplicate removal. Original named debt
remains. No generic single-binding rotator claimed.

Synthetic canonical PostgreSQL/PGlite 229 DDL fixture checks real retained
nullable IP, independent customer/policy/time AAD, old source unchanged,
mutable parent version unaffected, authenticated retired rotation, wrong
binding rejection, source invalidation, parent policy cascade, hypothetical
ownerless refusal. 35/35 focused and registry regressions. Registry gate at
exact base: 20,972 columns, 1,720 tables, 120 encrypted, 5,613 named debt.
No real acceptance, key, production, configuration, sweep or push.

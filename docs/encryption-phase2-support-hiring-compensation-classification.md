# Support recruitment compensation summary: classification hold, not payroll

## Observed contract

`public.support_agent_hiring_profiles.compensation_summary` (migration 273) is an employer-authored, free-text **job advertisement** field, not an employee wage, payroll amount, applicant compensation request, contracted salary or payout. Migration 273 explicitly creates an opt-in public support-agent hiring profile. This distinction matters: treating it as individual payroll would conflate different subjects and protection expectations.

Tracked application census finds one source writer and four direct readers:

- `businessSupportSettingsController.upsertHiringProfile` (PUT `/api/support/:businessId/settings/hiring`) is a business-keyed UPSERT and records creator/updater user IDs. It trims/coerces/truncates non-falsy summary input to 800 characters. There is no currency or rate structure, publication snapshot, content sensitiveness validation, or wage computation. The same TEXT column stores the current content whether the listing is open or closed.
- GET `/api/support/:businessId/settings/hiring` returns the profile to management via `requireSupportBusinessAccess('manage')`; actual scope and membership checks are delegated to the existing support gate. Existing owner/active manager/representative scope (including support-agent standing in the manage service where granted) is preserved; unrelated users are denied. Platform admins retain current read-only deleted-business access and write gates.
- GET `/api/support/hiring/my-businesses` lists active, non-deleted owner or active manager/representative businesses, not arbitrary applicants.
- GET `/api/support/agent/opportunities` is after the global authentication middleware. Any ordinary authenticated non-owner can see the current summary for active, non-deleted businesses with `is_accepting_applications = TRUE`, without an application or employment. Client `SupportAgentPortalPage.jsx` displays the copy alongside shift coverage and response expectation. No unauthenticated access is asserted.
- GET `/api/support/agent/applications` is scoped to the current applicant's own applications but LEFT JOINs the **current** business hiring profile even if the listing subsequently closes or the business is soft-deleted. This means an existing applicant sees edits to the current closed summary. No immutable original offer, accepted compensation, or version history is available in this field. The source table is one mutable row per business, hard-delete cascade with business, creator/updater SET NULL on user deletion; no new retention is proposed.

## Classification decision required

Do not blanket-reclassify as O1/public or add a private-payroll shadow. Published compensation text is intended for a broad authenticated audience, while closed/draft text shares the same column and some applicants retain current-view access. The unconstrained free-text input could include sensitive details; actual stored historical contents and intended closed/draft confidentiality have not been audited. Do not infer that applicant-facing edits were intended as a historical contract or remove access under an encryption change.

Keep the original plaintext-debt registry entry unchanged pending explicit product/privacy decision on:
1. Separate public advertisement compensation text versus internal draft/individual compensation data; prohibit private details in public copy and decide whether a role-specific private field is needed.
2. Decide whether historical applications should see the accepted/published snapshot rather than subsequent draft edits, and what withdrawal/soft-deletion means for visibility and retention. Do not reconstruct old offers.
3. Then decide classification of explicitly published copy and protection/read migration for any truly restricted field, with existing permissions and writing/retention contracts reviewed. No encryption activation, source rewrite, schema migration, classification relaxation, applicant/employee eligibility, compensation, legal, or consent policy change in this tranche.

## Evidence

Synthetic canonical migration 273 and relevant 034/061/161/212 DDL, 062/137/149 support membership/employer schema and 139 conversation definition; actual controller and manage middleware using isolated PGlite. Owner creates closed text; ordinary user cannot manage or see closed opportunity; delegated manager and representative can manage; ordinary authenticated non-owner sees open current publication; owner excluded from own discovery; seeded synthetic applicant sees own current summary after withdrawal/soft-deletion, unrelated applicant does not; existing hard-delete cascade removes records. Test also checks exact runtime census, route auth ordering, single publication writer boundary, and classification debt remains. No real profile, employee, applicant, applicant notification, provider or production use.

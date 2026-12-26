# Consulting experience — sector inventory and verification

Scope: exact 13 Consulting entries. Eleven reachable implementations redesigned, one deliberate alias, one retired implementation not mounted. Navbar, Footer and PageShell unchanged. No new role, payment, pricing, scheduling or booking policy implied.

| Inventory entry | Existing entry point | Scope / design outcome |
|---|---|---|
| ConsultingAnalyticsDashboard | /admin/consulting/analytics | Permission-aware independent platform, consultant, funnel and feedback reads; exact per-currency revenue and unknown denomination counts. |
| ConsultingDashboard | /admin/consulting | Request queue, actual KPIs, profile and below-floor cut reviews; confirmation and current actor, no self-approval. |
| ConsultingScheduler | /admin/consulting/scheduler | Actual calendar requests, local-to-UTC appointment submission, existing appointment date read-only, create pending request, reminder. |
| ConsultingSessionDetail | Modal from /admin/consulting/sessions | Independent appointment, deliverables, changes, confidentiality and closeout reads; status/assignment; cancel only after known appointment state. |
| ConsultingSessionsAdmin | /admin/consulting/sessions | Responsive records, search, filters, pagination, current-scope CSV, manual create with optional date + time, explicit errors. |
| ConsultantAvailabilityPage | /consultant-availability | Personal schedule and blocked-day controls; dates/time-range validation and independent failure state. |
| ConsultantContractorDashboard | /consulting/contractor-dashboard (and consultant workspace) | Role-scoped dashboard, exact grouped payout totals, local/UTC follow-up edits, precise proposal amount. |
| ConsultantPublicProfilePage | /consultants/:userId | Actual profile and availability scope, unavailable state, no fabricated slots. |
| ConsultingFeedbackPage | /consulting/feedback/:sessionId/:token | Token-bound form, honest identity processing, single in-flight submission. |
| ConsultingFullPortal | /consulting/portal | Customer workspace, actual package prices and payment state, independent reads, current consultant/actor, no duplicate Pay after confirmed paid replay. |
| ConsultingIntakePage | /consulting-intake | Guided intake, exact package, country, focus areas and consent, explicit pending actions. |
| ConsultingPortal | None found in router/import graph | Legacy 501-line implementation unmounted and unchanged. |
| ConsultingPortalPage | /consulting | Five-line alias of ConsultingFullPortal; both guarded URLs retained. |

Existing ConsultingPayments was improved as part of Credit and remains out of scope.

## Interaction and data rules

- Scoped consistent surfaces, responsive forms, tables, cards, tabs and badges. Small-screen layout wraps rather than hides overflow. Tested in light/dark, Arabic RTL, 320/390px and desktop with 20px larger text preferences on loaded views.
- Current-scope reads distinguish loading, unavailable and confirmed empty. Mutations retain server permissions, API payloads and confirmation boundaries. Scope/actor changes invalidate old responses. No new grant.
- Initial scheduling and exact currency analytics are paired with separate reviewed backend fixes for atomic integration: additive exact per-currency analytics DTO (cdcd1fe7a), canonical appointment creation/initial schedule guard (92f52a4ef includes prior fix). Existing appointment edits must use approved change-request workflow; status-only sends no date. Manual explicit date+time creates canonical appointment on combined server fix.
- Remaining backend findings (not altered): listPayoutsForConsultant/listSessionPayoutsForConsultant convert query failures to empty lists; intake lacks request-level idempotency after ambiguous network outcome. Active submission lock only, no new backend policy. Enhanced dashboard total explicitly USD-only, no mixed aggregate. Revenue read additionally finance-grant scoped; manifest and server analytics grant mismatch not relaxed client-side.
- Existing send-invite alias sends a reminder, not a calendar invite. Copy reflects behavior. Closeout now uses actual top-level checklist array and archiveEligible flag, avoiding false ineligibility from mismatched client DTO.

## Synthetic evidence

Actual React components, loopback HTTP, actual catalogs and theme assets, mocked identity/API and unrelated nested shell panels as noted. No real session, calendar, feedback, payment, account or identity effect; no production data.

- cd client && node --test scripts/consultingCustomerExperience.browser-check.cjs: PASS; customer alias, portal/intake, independent failures, stale actor/consultant, exact price $100.29, paid replay, intake payload. Six loaded screenshots /tmp/consulting-customer-*.png.
- cd client && node --test scripts/consultantWorkspace.browser-check.cjs: PASS; four consultant pages, 24 loaded screenshots mobile/desktop light/dark RTL 20px, exact JPY/KWD, availability, token feedback, unchanged vs local UTC follow-up, stale identity. /tmp/consultant-workspace-screens/.
- cd client && node --test scripts/consultingAdminAnalyticsScheduler.browser-check.cjs: PASS; actual GrantGuard, independent reads, USD 12,345,678,901,234,567.89 exact, JPY/KWD, unknown counts, legacy suppression, consultant race, permission deny, local New York date to UTC, status-only update, pending create and reminder. /tmp/consulting-admin-{analytics,scheduler}-*.png.
- cd client && node --test scripts/asyncHonestState.test.mjs scripts/themeContrast.test.mjs: 38/38 PASS; outdated literal assertions revised for stricter independent loading/error/empty render conditions.
- cd client && node --test scripts/consultingAdminOperations.browser-check.cjs: PASS; loaded dashboard and session detail, actual grant guard, exact approval and contacted payloads, independent failure, manual date-to-UTC creation. Nine loaded screenshots /tmp/consulting-admin-{dashboard,sessions,detail}-*.png; 320px RTL / 20px, 390px dark and desktop.

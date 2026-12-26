# Consulting reporting and initial scheduling integrity

These fixes accompany the Consulting UX refresh. They do not change consultancy prices, payment settlement, role grants, the approved date-change process, or agreements.

## Per-consultant gross payment reporting

`GET /api/consulting/analytics/consultants/:consultantId/revenue` retains its existing access controls and consultant scope.

- `by_currency` contains the actual stored three-letter currency and completed, pending/processing, and refunded payment counts and gross minor-unit totals for that denomination.
- `unknown_currency_counts` retains counts for records with invalid or absent denominations without presenting those amounts as another currency.
- `totals` retains overall counts. Its three monetary scalars are populated only if all relevant payments share one known denomination; otherwise they are null. `currency` is null in mixed, unknown, or empty monetary scopes. `currencies` lists the known stored codes across all statuses.
- Safe integer minor-unit values remain JSON numbers. Larger exact integers are decimal strings; they are never rounded through a floating-point conversion.
- `monthly_revenue` counts completed appointments once regardless of payment count, and provides a scalar gross amount only where the month's tier has one known completed-payment denomination. `monthly_revenue_by_currency` gives the per-denomination amount and payment count separately. A month with no reported completed payment does not acquire a fictitious USD zero.
- Consultant-share settlement remains the existing separately scoped `settlement` contract. Gross client payments are not earnings.

## Initial appointment scheduling

- `POST /api/consulting/admin/sessions/create` and its requests alias create a pending request unless explicitly scheduled. An explicit scheduled request requires a valid instant and creates the parent and canonical scheduled child in one transaction.
- `PATCH /api/consulting/admin/requests/:id/status` may establish the first canonical appointment from pending/contacted when the target is scheduled and no child exists. It cannot change an existing appointment's date, including a same-status update or a return to contacted. Existing appointments continue to use the approved engagement change-request process.
- The canonical child stores UTC calendar components with the explicit UTC timezone because the admin date/time form submits an ISO instant. A concurrent child creation rolls back the parent change instead of overwriting someone else's appointment.
- Status-only updates retain the existing lifecycle allowlist and assignment eligibility check. The dedicated completion, cancellation and other protected lifecycle controls remain in force.

## Validation

Focused mocked analytics and scheduling suites, existing regression suites, and replay of the exact PostgreSQL queries against a disposable isolated PostgreSQL-compatible fixture. Dedicated database regressions cover mixed currencies, duplicate payment rows, exact UTC date/time, date-change refusal and competing initial requests. No production records or money operations were used.

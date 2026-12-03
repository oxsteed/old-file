# Lender sector (invite-only)

Built on branch `cursor/lender-sector-full-f130` from `origin/old-files-claude` (which merged latest `backup` on 2026-12-02).

## Design choices

- **Capability:** `lender.participate` in `policyRegistry.js`, `applicantMayRequest: false` (invite-only, same pattern as investor participation).
- **Feature flag:** `LENDER_ENABLED` (default on) with optional `LENDER_PILOT_USER_IDS`, surfaced to clients as `projection.lender`.
- **Shared math:** `client/src/shared/lenderInterestOnlyReturn.js` with generated server copy in `server/validation/lenderInterestOnlyReturn.js`.
- **Maker-checker:** Distinct administrator checks enforced in `server/services/lender/dualApproval.js` and per-entity first/second approver columns; impersonated sessions rejected on approval routes via `rejectImpersonated`.
- **Oversubscription:** `SELECT … FOR UPDATE` on `lender_raises` plus `reserved_cents` / `funded_cents` guards; funding service returns `lender_oversubscribe`.
- **Interest accrual:** Starts at confirmation time; schedules materialized into `lender_scheduled_payouts` at activation.
- **Withdrawals:** `lender_withdrawal_requests.earliest_release_at` = notice start + 30 days; dual admin approval before `released`.
- **Funding rails:** Stripe PaymentIntent for card/ACH when `STRIPE_SECRET_KEY` is set; proof-of-payment uses dual admin confirmation before activation.
- **Notifications:** `lender_funds_confirmed`, `lender_payout_released`, `lender_invite_sent` registered in `notificationTypeCatalog.js`.

## Routes

- Lender: `/api/lender/*` (raises, calculator preview, funding, dashboard, withdrawals).
- Admin: `/api/admin/lender/*` (invites, raises, approvals, oversight, audit log).

## Client

- `/lender/dashboard`, `/lender/raises`, `/lender/raises/:id` (interactive calculator + reserve slice).
- Admin: `/admin/lender/oversight`.
# Stripe restricted-key readiness

Long-term system: the app runs on a least-privilege restricted key
(`rk_live_` / `rk_test_`) in `STRIPE_SECRET_KEY` instead of the full
secret key. Source of truth for permissions is
`server/services/stripeKeyReadiness.js`; its gate test scans every
Stripe call in `server/` and fails on any unmapped resource, so this
table cannot silently drift from the code. Deletes key-presence-only
payments health: the status payments probe and production env
validation now reject a publishable key in the secret slot, a test key
of any kind in production, and a test/live publishable mismatch.

## Permission matrix (grant exactly this, nothing else)

| Stripe console permission | Access | Operations used |
| --- | --- | --- |
| PaymentIntents | write | create, retrieve, update, cancel, capture, list, search |
| Checkout Sessions | write | create, retrieve, expire |
| Refunds | write | create, retrieve |
| Charges | read | retrieve |
| Customers | write | create, list, listPaymentMethods |
| PaymentMethods | write | list, retrieve, detach |
| SetupIntents | write | create, retrieve |
| Subscriptions | write | retrieve, update, cancel |
| Prices | write | create, update |
| Invoices | read | list |
| Billing Portal | write | create |
| Connect Accounts | write | create, retrieve, del, createLoginLink (Connect) |
| Account Links | write | create (Connect) |
| Transfers | write | create, retrieve, list, createReversal, listReversals (Connect) |
| Payouts | write | create, list (Connect) |
| Balance | read | retrieve |
| Events | read | retrieve |
| Disputes | write | update |
| Identity Verification Sessions | write | create |
| Financial Connections Sessions | write | create, retrieve |
| Terminal Connection Tokens | write | create |

No permission needed: webhook signature verification (local, `whsec_`
secrets) and the raw connected-account retrieve (rides Connect
Accounts read).

## Cannot run on a restricted key

Connect OAuth code exchange and deauthorize require the full secret
key. Keep that value only in `STRIPE_CLIENT_SECRET` (separate custody
from the app key) before swapping `STRIPE_SECRET_KEY` to `rk_`, or
business OAuth onboarding breaks. The readiness evaluator flags this
as `connect_oauth_needs_full_secret_in_stripe_client_secret` and the
payments status probe reports degraded until it is set.

## Emile console steps (not done by this checkpoint)

1. Stripe dashboard, test mode: create restricted key with the matrix
   above. Set it as `STRIPE_SECRET_KEY` in a test environment with
   `pk_test_` publishable and run checkout, refund, Connect onboarding,
   payout, and subscription flows.
2. Repeat in live mode. In Coolify set `STRIPE_CLIENT_SECRET` to the
   current full secret first, verify OAuth onboarding, then swap
   `STRIPE_SECRET_KEY` to the live restricted key and redeploy.
3. Verify the status payments probe returns ok and watch Stripe
   request logs for permission errors for one business day.
4. Rollback: restore the full secret into `STRIPE_SECRET_KEY`; no code
   change either way. Only then consider rolling the old secret.

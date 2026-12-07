# Handoff: Credit country gating, invite gating, money safety, lender hardening

Keep this file updated with every commit. Another agent should be able to finish from it alone.

- **Repo / branch:** `oxsteed/old-file`, branch `feat/credit-country-gating`
- **Base:** `old-files-claude` at `2d1f25bfe` (merge of PR #906). Never force-push. Do not touch PR #809's branch or `feat/quick-create`.
- **Worktree used so far:** `/workspace/wt/credit-gating` (not /tmp)
- **PR:** https://github.com/oxsteed/old-file/pull/908 (one PR into `old-files-claude`, ready for review)
- **Decisions:** D-1466 … D-1490 in `persona-roadmap-decisions.md` (section "Credit country gating…").

## Status of the 25 items

| # | Item | Status | Main files |
|---|------|--------|-----------|
| C1 | Admin-set allowed countries per feature | done | `server/services/access/countryRules.js`, `countryAccessService.js`, `routes/adminAccessControl.js`, `client/src/admin/components/accessControl/CountriesTab.jsx` |
| C2 | Verified country (Didit doc → service area, never IP, cached) | done | `server/services/access/verifiedCountry.js`, `featureRegistry.js` |
| C3 | Per-person exceptions (reason, expiry, maker-checker on money, auto-expire) | done | `countryAccessService.js`, migration `20261207150000_…sql`, `CountriesTab.jsx` |
| C4 | Enforced in registry, 404 with no country/licence wording | done | `featureRegistry.resolveAccess` |
| C5 | Exceptions report + audit | done | `GET /api/admin/access-control/country-exceptions`, CountriesTab "Exceptions" view |
| #66 | Restaurant Credit routes in registry | done | `featureCatalog.js` |
| #69 | Lender absent: 404 not 503, no lender flags to client | done | `services/lender/flags.js`, `access/accessService.js`, `client/src/utils/lender.js`, lender pages |
| #70 | No "Pending legal approval"/"Draft" for members | done | `client/src/pages/CreditTermsPage.jsx` (admin-only) |
| #67 | One Credit program invite bundle | done | `featureCatalog.js`, `featureAccessService.grantAccess` |
| #71 | Env pilot lists → expiring grants + backfill | done | `services/access/pilotGrants.js` |
| #73 | Starter limits by tenure/verification | done | `services/creditCompliance/starterLimits.js`, `creditCashoutService.js`, `oxsteedCreditService.js` |
| #75 | CI route gate-parity test | done | `server/__tests__/creditRouteGateParity.test.js` |
| #76 | Partial kill switches | done | `services/creditDirectionFreezeService.js`, `admin/pages/super/oxsteedCredit/DirectionSwitches.jsx` |
| #1 | PaymentElement top-up, explicit methods | done | `services/stripePaymentMethodTypes.js`, `client/src/components/credit/StripePaymentStep.jsx`, `OxsteedCreditTopupPanel.jsx` |
| #2 | ACH processing state | done | `oxsteedCreditTopupService.js`, `webhookController.js` (`payment_intent.processing`), panels |
| #4 | ACH returns/disputes → chargeback flow | done | `failCreditTopupFromWebhook` (bank return), disputes via `ingestStripeChargeback` (existing) |
| #5 | Saved methods via SetupIntent | done | `services/creditPaymentMethodService.js`, `components/credit/SavedPaymentMethods.jsx` |
| #17/#18 | Restaurant card+bank loads, per-restaurant policy | done | `restaurantTopupService.js`, `RestaurantCreditPage.jsx`, `FoodRestaurantPage.jsx` (CreditTopupSheet), `RestaurantCreditManager.jsx` (LoadPolicyControl) |
| #19 | Real proof upload | done | `services/foodWalletProofService.js`, `foodWalletController.js`, `RequestCreditModal.jsx`, `RestaurantCreditPage.jsx`, manager "View receipt" |
| #52 | Load-to-cashout cooling | done | `starterLimits.assertLoadCooled` |
| #13 | Cooldown after payout destination change | done | `starterLimits.assertPayoutSecurityCooldown`, `creditPayoutDestinationService.js`, notice template |
| #41 | Agreement version + IP/UA/doc hash | done | `services/lender/agreement.js`, `LenderSetupPanel.jsx` |
| #45 | Sweep records failures | done | `services/lender/workerJobs.js`, admin `GET /payout-sweep-failures` |
| #47 | Confirm lender payouts from transfer events | done | `services/lender/transferWebhookService.js` |
| #94 | Lender workers in watchdog | done | `oxsteedCreditWorkerConfig.js`, `workers/scheduledWorkerSchedule.js` |
| #95 | Tests for stripeFunding / stripePayoutRelease / bankLinkService | done | `__tests__/lenderStripeServices.test.js` (+ bank-link ownership fix) |

## Remaining / next steps

1. Watch CI and Bugbot on the PR (check no more often than every 10 minutes; up to ~3 fix rounds). Fix valid Bugbot findings, push normal commits.
2. Optional: screenshots of CountriesTab, top-up PaymentElement, restaurant load checkout (needs a running client with a Stripe test key).
3. Optional extra tests: admin country controller routes and `freezeDirection` via HTTP.

## Local checks

```bash
cd server && JWT_SECRET=x npx jest __tests__/creditMoneySafety.test.js __tests__/creditCountryGating.test.js \
  __tests__/lenderStripeServices.test.js __tests__/creditRouteGateParity.test.js \
  __tests__/restaurantTopups.test.js __tests__/oxsteedCreditTopup.test.js
cd client && npm run prebuild:ci && npm run build:ci && node scripts/measurePwaStartup.mjs
node scripts/noNewInlineStyles.mjs   # inline style count must not grow
```

Last local run (2026-12-07): server 166 targeted tests pass; client `prebuild:ci` and `build:ci` pass; PWA first-load 238,903 B gz (under 240 KB); inline styles 5228 (baseline 5247).

## Known failing tests (pre-existing, need a real DB)

- `server/__tests__/*.db.test.js` and `statementAmendment` fail locally with ECONNREFUSED; they were failing before this branch.

## Notes / limits

- Haitian Creole has no Stripe Elements locale; Stripe fields show in French for `ht`.
- Country exception "person" field takes an email or a user UUID.
- New copy is in en/fr/es/ht/ar only (five-language rule). Credit-namespace keys live under `creditPay` in `client/src/i18n/locales/<lng>/credit.json`.

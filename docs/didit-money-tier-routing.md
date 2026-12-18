# Didit money-tier routing and verification event ledger

Decisions 2026-12-17/18. Quality and long-term stability over speed.

## System it builds into

One routing authority (`server/services/diditWorkflowRouting.js`) decides
which Didit workflow a verification session mints on:

- Base workflow, $0.43/session (`DIDIT_WORKFLOW_ID`): ordinary identity
  checks and the optional badge.
- Money Tier AML workflow, $0.63/session (`DIDIT_MONEY_WORKFLOW_ID`):
  Station owners/agents, payout-enabled helpers, Credit cash-out
  participants and cash-out history, and high-value helpers.

Signals are server-derived in the same locked user read that gates the
mint, so routing cannot race the session it gates. A client-supplied
`purpose` can only upgrade a session to the money tier, never downgrade
a server money signal. Money routing fails closed: with
`DIDIT_MONEY_WORKFLOW_ID` unset, a money-tier session returns 503
`didit_money_workflow_unconfigured` and no provider call is made, rather
than silently minting on the base workflow without AML. A base-minted
pending session is never reused for a money requirement, and a
base-verified money user may mint an AML upgrade session (verified
status is preserved during the upgrade, never downgraded to pending).

Every verification event lands in OxSteed's own encrypted ledger
(`verification_event_ledger`, `server/services/verificationEventLedger.js`):
result, time, document type, document country, risk, AML status and
consent as field-encrypted ciphertext (purpose `identity`, registered
for key rotation), retained 5 years (`retain_until`). There is no
column for a face template, document image, document number or date of
birth, and the webhook extractor allowlists fields so provider payloads
cannot smuggle one into the ciphertext. Mint records `pending` in the
same transaction as the session; the webhook records the verdict
idempotently per provider session and result, and a ledger failure
fails the webhook so the provider retries.

Verification pricing (locked 2026-12-17) is quoted by the same module
and returned on session create and status: first required verification
free (enforcement-gated or money tier, no prior verified ledger event),
optional verification $1.00 or $0.90 in OxSteed Credit, Bonus Credit
allowed for an optional badge and never for money-tier AML. The panel
shows the applicable price before launch.

## What it deletes

- The single-workflow assumption in `diditController` (hardcoded
  `DIDIT_WORKFLOW_ID || DEFAULT` for every user, including money roles).
- The duplicate user-read SQL in both mint phases, replaced by one
  routing-aware locked read.
- Nothing else: skip, expiry, reuse, mint-cap and webhook verdict
  handling keep their existing shapes.

## Gate that prevents regression

- `server/__tests__/diditMoneyTierRouting.test.js`: every money signal
  routes money at $0.63, base routes $0.43, client purpose cannot
  downgrade, unconfigured money workflow fails closed with no provider
  call, pricing quotes, ledger ciphertext/retention/idempotency,
  base-verified AML upgrade.
- Data classification registry regenerated and verified: the ledger
  detail column is classified encrypted, debt baseline unchanged.
- Full server suite, client `build:ci`, growth instrumentation check,
  and CI green on the exact head before merge (two-stage model).

## Flippable decisions

- D-DIDIT-1: high-value helper means a paid helper tier
  (pro/premium/elite/business) or a Credit participant ticket cap at or
  above $1,000. Flip the thresholds in `SIGNAL_COLUMNS_SQL`.
- D-DIDIT-2: provider costs and prices are env-overridable minor units
  (`DIDIT_BASE_WORKFLOW_COST_MINOR` 43, `DIDIT_MONEY_WORKFLOW_COST_MINOR`
  63, `DIDIT_VERIFICATION_PRICE_MINOR` 100,
  `DIDIT_VERIFICATION_CREDIT_PRICE_MINOR` 90).
- D-DIDIT-3: pricing is quoted and recorded in the ledger; charging it
  rides the Credit/payout rail and is not executed here (new money
  movement stays Emile's call). Businesses paying for
  employees/helpers/Station agents fold into that rail work.
- D-DIDIT-4: consent records what the payload proves, else
  `provider_consent_always` (the Didit console configuration).

## Operator action (Emile's domain)

Set `DIDIT_MONEY_WORKFLOW_ID` in Coolify from the Didit console Money
Tier workflow before money-tier users verify; until then they get an
honest 503 instead of a base-workflow session. No deploy in this build.

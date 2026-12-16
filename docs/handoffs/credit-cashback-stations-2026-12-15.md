# Credit cashback + Stations handoff (2026-12-15)

Quality and long-term stability over speed. Spec: docs/oxsteed-credit-cashback-spec.md.
Decisions D-2215 to D-2222. Everything default ON, kill switch ships ON.

| Spec section | Status | Where |
|---|---|---|
| 2.1 lots/buckets, spend-only bonus | built | migration 20261215230000, creditCashbackService |
| 2.2 spend order bonus first | built | allocateSpend, spendBonus |
| 2.3 earning, cap, merchant boost, currency | built | computeBonus, earn, preview |
| 2.4 vesting/clawback/offset | built | vestDue, adjustForRefund |
| 2.5 expiry 12mo, warnings, breakage | built | expirySweep, sweeper job |
| 2.6 payout boost 2%, payroll excluded | built | payoutBoost |
| 2.7 loyalty tiers | built | tierFor, trailingSpend |
| 3 anti-fraud | built in service | relatedParty gate, velocity cap, ledger reason codes |
| 4 ledger accounts, reconciliation | built | credit_bonus_ledger, reconciliation, adminReport |
| 5 surfaces wallet/stations/admin | built | /oxsteed-credit/cashback-stations, /admin/credit-cashback-stations |
| 5 checkout earn preview + receipt | API built, checkout wiring parked | POST /api/credit-cashback/preview |
| 6 admin config no deploy | built | credit_cashback_config, PUT admin/config |
| 12 stations wholesale/par/band/inventory/tiers/bond/master/float/AML | built | creditStationsService |
| 12.3 live QR, agent code, PIN/passkey, no SMS | built | createSession, confirmSession |
| 13 gaps (split tender, payer earns, fees, closure, counterfeit, reversal, availability) | built in service rules | eligibleBase, forfeit, reverseSameDay, finder |
| 14 provisional accounts, PIN lockout, recovery rules | built, BRH ceiling D-2220 | credit_provisional_accounts, credit_user_pins |
| 15 Haiti: liquidity finder/reservation, dual currency, micro amounts, discreet branding, diaspora, savings circles | built | finder, reserve, diasporaTopup, circles |
| 15 assisted Creole voice | parked | page assisted mode speaks via device speech synthesis in the UI locale; no Creole voice model is bundled, ht locale text is built |
| 15 solar kit, signage kit, mystery transactions, liquidity forecasting | parked | operations items, no code surface in this batch |
| 16 approved decisions 1-13 | built except printed claim codes follow-up per decision 11 | config defaults |

## Parked honestly, with next step

- Completion hooks per vertical (jobs/food/retail earn trigger and
  refund adjustment call sites, checkout preview/receipt wiring,
  payout-setup boost presentation): earn/preview/spend/payoutBoost APIs
  are built and tested; wiring each vertical completion path needs its
  commission and dispute-window values verified per surface. Next batch
  wires one vertical at a time with regression tests.
- FX conversion endpoint: NOT built. credit_station_fx_rates table
  exists and provisional-ceiling conversion reads it; no conversion
  endpoint or posted-rate admin UI in this batch.
- Master-agent wholesale to sub-agents: NOT built. master_station_id
  and tier exist; no sub-agent wholesale flow.
- Volume bonus monthly job: NOT built (parked below).
- Creole voice: assisted mode uses device speech synthesis; no bundled
  Creole voice. Honest park, not built.
- Notifications (vested/expiring/clawed) return warning data from
  expirySweep; in-app/email delivery wiring is parked.
- Help/FAQ page and signage kit printing are parked.
- Volume bonus monthly job and territory enforcement beyond the
  territory field are parked.

## Tests

- server/__tests__/creditCashbackStations.test.js: rate cap, JPY/KWD
  exponents, eligible base, spend order, tiers, wholesale, spread
  band, PIN hashing.
- server/__tests__/creditCashbackStations.db.test.js: earn/vest/spend/
  clawback offset, related party, payout boost, merchant boost,
  station lifecycle and session cancel, savings circle gate.

## Open decisions

None from the spec. Parked wiring above needs sequencing only.

## Fix round (second-pass review, PR #1039)

All eight HIGHs and the mediums fixed in code with DB regression tests
that run in CI shards (STATEMENT_REQUIRE_DB_TESTS hard-fails a missing
URL; transaction mock unmocked so journal legs are real):

1. buyInventory debits agent wallet through the journal atomically;
   no fundsConfirmed/haitiLaunch caller flags; launch derived from
   station country plus config window/first-N; tier/bond/training/
   identity admin-verified or Didit state only.
2. Circles debit members to escrow before payout; unique
   (circle,cycle,member,kind); solo circles refused; pot must equal
   contributions.
3. Cash-out inventory XOR owner wallet, one balanced journal leg.
4. Provisional confirm creates only a new server-side identity, cannot
   attach to an existing user or set their PIN; passkeyVerified client
   flag removed, PIN required until real WebAuthn is wired.
5. Agent-code attempts, PIN lockout and AML flags commit outside the
   failing money transaction.
6. Wallet movement atomic with session completion; reversal moves the
   wallet, both parties confirm as themselves, no body ownerUserId.
7. Kill switch gates stations, circles, diaspora, spend, boost
   creation, not only earn.
8. Merchant boost funded by wallet debit at creation/increase, refund
   on decrease/close; clawback restores held/spent; vest spends actual
   remaining.
Mediums: negative offset filled by future bonus with balanced journal;
BRH ceiling all currencies via FX conversion (fail closed without a
rate), verified_at admin path, AML/tier caps (currency-blind scalars then; currency-aware per currency since D-2248), PIN-web
daily cap enforced; reservations expire/release/fulfil/cancel; config
validation ranges and headline lowering; spend route removed until
vertical settlement wiring (service requires a real purchase
reference); finder never exposes exact inventory; diaspora atomic
idempotency; expiry sweep batched by window with closure forfeiture
caller in the sweep.
Lows: reconciliation liabilityMatches flag and breakage sign; page
confirm token/phone fields, public station-confirm webpage route for
the QR flow, exponent-correct amount conversion; handoff overclaims
corrected above (FX endpoint, master wholesale, volume bonus, Creole
voice parked honestly).

Treasury issuance legs use OXSTEED_CREDIT_SERVICE_ADMIN_ID as the
journal admin actor and fail closed when unset.

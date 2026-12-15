# Credit cashback + Stations handoff (2026-12-15)

Quality and long-term stability over speed. Spec: docs/oxsteed-credit-cashback-spec.md.
Decisions D-2215 to D-2221. Everything default ON, kill switch ships ON.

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
| 15 Haiti: liquidity finder/reservation, dual currency, micro amounts, assisted Creole voice, discreet branding, diaspora, savings circles | built | finder, reserve, page assisted mode, diasporaTopup, circles |
| 15 solar kit, signage kit, mystery transactions, liquidity forecasting | parked | operations items, no code surface in this batch |
| 16 approved decisions 1-13 | built except printed claim codes follow-up per decision 11 | config defaults |

## Parked honestly, with next step

- Completion hooks per vertical (jobs/food/retail earn trigger and
  refund adjustment call sites, checkout preview/receipt wiring,
  payout-setup boost presentation): earn/preview/spend/payoutBoost APIs
  are built and tested; wiring each vertical completion path needs its
  commission and dispute-window values verified per surface. Next batch
  wires one vertical at a time with regression tests.
- Station cash-out wallet debit rides transferCredit to the station
  owner while inventory is tracked separately; a dedicated station
  inventory journal account is the cleaner long-term shape.
- Notifications (vested/expiring/clawed) return warning data from
  expirySweep; in-app/email delivery wiring is parked.
- Help/FAQ page and signage kit printing are parked.
- Volume bonus monthly job and territory enforcement beyond the
  territory field are parked.
- FX conversion endpoint uses credit_station_fx_rates table; posted
  rate admin UI is parked.

## Tests

- server/__tests__/creditCashbackStations.test.js: rate cap, JPY/KWD
  exponents, eligible base, spend order, tiers, wholesale, spread
  band, PIN hashing.
- server/__tests__/creditCashbackStations.db.test.js: earn/vest/spend/
  clawback offset, related party, payout boost, merchant boost,
  station lifecycle and session cancel, savings circle gate.

## Open decisions

None from the spec. Parked wiring above needs sequencing only.

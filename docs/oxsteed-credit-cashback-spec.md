# OxSteed Credit Cashback: Build Spec

Date: 2026-12-15
Status: Approved design by Emile, 2026-12-15 ("I agree. Spec the build.")
Priority: Quality and long-term stability over speed.
Sequencing: Build after the current agent batch (Group 7, bell/Activity, guest bar, Group 8) lands on backup. Do not build in parallel. Decision numbers allocate from the live tail at build time; the other agent starts at D-2181, so this spec allocates none.

## 1. The system in one paragraph

Top up 1:1 free. Cash out purchased and earned Credit 1:1 (slow transfer free, instant withdrawal priced at real cost). Every completed internal transaction earns cashback in Bonus Credit, headline 5%, funded from commission already earned on that transaction. Bonus Credit spends inside OxSteed only and never converts to cash. One wallet, one balance shown, cashable/bonus split one tap away.

Marketing line: "Get 5% back on everything on OxSteed."

## 2. Money model

### 2.1 Buckets (lots)

Under the existing lot model (`server/migrations/20261117123200_oxsteed_credit_balance_lots.sql`, `server/services/invest/creditLots.js`), every Credit lot carries a type:

- `cashable`: purchased Credit and earned Credit (job payouts, food earnings, refunds of cashable spend). Withdrawable 1:1.
- `bonus`: cashback and payout-boost Credit. Spendable inside OxSteed only. Never withdrawable, never convertible to cashable, never usable to buy Credit, gift cards, or Invest commitments.

The wallet shows one total balance. A breakdown view shows cashable, bonus, pending bonus (earned, not yet vested), and bonus expiry date.

### 2.2 Spend order

Bonus Credit spends first, then cashable. Rationale: bonus is use-it-inside value, spending it first reduces outstanding bonus liability fastest and leaves the user's withdrawable money untouched, which feels fair. The extraction hole this would open in a top-up-bonus system does not exist here because bonus is only earned after a completed, commission-paying transaction.

### 2.3 Earning cashback

- Trigger: transaction completion, not payment. Job marked complete (and warranty/dispute window rules below), food order delivered or picked up, retail order handed over.
- Base: the amount paid in Credit or by card through OxSteed for the goods/service, excluding taxes, tips, delivery fees paid to third parties, and any portion paid with Bonus Credit. No cashback on bonus spend; bonus does not breed bonus.
- Rate: headline 5%, capped at one third of the commission OxSteed actually earned on that transaction. `bonus = min(5% of eligible base, commission_earned / 3)`. Where commission is 15% or more, the user sees the full 5%. Where commission is thin, the rate scales down automatically and the receipt shows the actual rate earned. No category table to maintain; the cap is the rule.
- Merchant boost: a business may fund additional cashback above the platform rate as a promotion (for example, a restaurant offering 10% back on Tuesdays). The merchant-funded portion is debited from the merchant's payout or Credit balance at vesting, shown separately on the receipt ("5% from OxSteed, 5% from [restaurant]"). Merchant boost requires the merchant to have sufficient balance or payout hold; if funding fails at vesting, the merchant portion does not issue and the merchant is notified. Platform portion always issues.
- Rounding: minor units of the transaction currency, round down. Bonus below one minor unit does not issue.
- Currency: bonus issues in the transaction currency. No cross-currency conversion of bonus; a wallet holds bonus lots per currency. Global-first: no USD assumption anywhere in the earning, display, or expiry logic.

### 2.4 Vesting

- Bonus is `pending` from completion until the dispute window closes for that transaction type (reuse existing dispute/warranty windows per vertical; do not invent new ones).
- On vesting, pending becomes spendable bonus and the user is notified.
- Refund, chargeback, or dispute resolved against the transaction before vesting: pending bonus is cancelled, never issued.
- Refund after vesting: bonus is clawed back from the user's bonus balance. If the bonus was already spent, the clawback creates a negative bonus offset that future bonus earnings fill first; cashable balance is never touched for a bonus clawback. The user sees the offset explained in the wallet history.
- Partial refund: bonus adjusts proportionally.

### 2.5 Expiry

- Bonus expires after 12 months with no wallet activity (any earn, spend, top-up, or withdrawal resets the clock for the whole bonus balance, not per lot).
- Warnings at 60, 30, and 7 days before expiry, in-app and email, five locales.
- Expired bonus is written off to a breakage ledger account, reported in admin. Never silently deleted.
- Legal check before launch: stored-value and gift-card rules in operating jurisdictions may restrict expiry of purchased value; bonus is promotional value, which is usually treated differently, but counsel confirms. This is a launch gate, not a build blocker.

### 2.6 Helper payout boost

- A helper or business that chooses Credit payout instead of bank payout receives 2% of the payout amount as Bonus Credit, on top of the full cashable principal.
- Principal is 100% cashable at 1:1 immediately under existing payout timing rules. The boost never delays or conditions the principal.
- Funding: platform marketing account, capped monthly in admin config; when the cap is hit, the boost offer hides rather than promising what will not issue (orderable-only rule).
- The choice is presented at payout setup and per payout where the surface allows, with the boost amount shown in currency before confirming.

### 2.7 Loyalty tiers

- Tier by trailing-30-day eligible spend, thresholds per currency set in admin.
- Rates: base up to 5% (commission cap still applies), mid tier and top tier raise the headline cap only where commission supports it or merchant funds it. The one-third-of-commission cap is never breached by tiers; tiers change the headline, not the funding rule.
- Tier status shows in the wallet and on receipts ("You earned 5% back, top tier").

## 3. Anti-fraud and abuse rules

1. No cashback on transactions with a business the buyer owns or controls (owner, team member with payout rights, or same verified identity). Related-party detection reuses existing affiliate fraud signals.
2. No cashback on buying Credit, gift cards, or Invest commitments.
3. No cashback on the bonus-paid portion of any bill.
4. Self-dealing is unprofitable by construction (commission paid exceeds bonus earned); detection still flags repeat related-party volume for review.
5. Velocity limits: bonus earning per user per day capped in admin config; hitting the cap earns at 0% for the rest of the day with honest copy on the receipt, never a silent shortfall.
6. Chargeback after bonus spent: negative bonus offset (2.4) plus existing chargeback handling on principal. Bonus fraud never creates cashable debt.
7. All earning, vesting, clawback, and expiry events are ledger entries with reason codes. No balance is ever edited directly.

## 4. Ledger and accounting

- Double-entry through the existing Credit ledger. New accounts: `bonus_liability`, `bonus_expense_platform`, `bonus_expense_merchant`, `bonus_breakage`, `bonus_pending`.
- At completion: debit commission revenue allocation, credit `bonus_pending`.
- At vesting: debit `bonus_pending`, credit `bonus_liability` (user lot).
- At bonus spend: debit `bonus_liability`, credit merchant payable as part of transaction settlement. The merchant is paid in full for the bill; bonus is platform/merchant-funded, never a merchant discount unless the merchant funded the boost.
- At expiry: debit `bonus_liability`, credit `bonus_breakage`.
- Admin reports: bonus issued, vested, spent, expired, outstanding liability by currency, effective cashback rate, merchant-funded share. Reconciliation job verifies lots sum to ledger daily; mismatch alerts, never auto-corrects (money fails closed).
- Tax/reporting treatment of bonus as promotional value confirmed with counsel/accountant before launch.

## 5. User surfaces

All five locales (en, es, fr, ht, ar), light and dark, mobile and desktop. No em dashes in user-visible prose.

1. **Wallet**: total balance, cashable/bonus/pending breakdown, expiry date, earn history with per-transaction rate and funding source, clawback and expiry entries explained in plain language.
2. **Checkout**: shows "You will earn X back" before paying, computed from the actual rate for that transaction. If the rate is below 5% due to the commission cap, show the real number, never the headline.
3. **Receipt**: bonus earned, pending until date, rate, funding split if merchant-boosted.
4. **Notifications**: bonus vested, bonus expiring (60/30/7 days), bonus clawed back with reason and link to the transaction.
5. **Payout setup**: Credit payout option with 2% boost amount shown; bank payout unchanged.
6. **Merchant workspace**: boost promotion setup (rate, schedule, budget cap), boost spend report, funding balance warning.
7. **Admin**: rates and caps config, bonus liability dashboard, per-user bonus history, velocity cap, payout-boost monthly cap, breakage report, kill switch per vertical and globally.
8. **Help/FAQ**: plain-language explanation of cashable versus bonus, expiry, and clawback. Legal modal pattern for terms.

Empty states everywhere: a wallet with no bonus shows how to earn the first bonus, not a blank.

## 6. Configuration (admin, no code deploy to change)

- Headline cashback rate (default 5%), commission-cap fraction (default 1/3).
- Per-vertical on/off: jobs, food, retail, other.
- Payout boost rate (default 2%) and monthly funding cap.
- Velocity cap per user per day.
- Expiry months (default 12) and warning schedule.
- Kill switch: stops new earning immediately; existing bonus remains spendable. Turning off earning never confiscates issued bonus.

Everything in this spec builds default ON (Emile, 2026-12-15). No phase gates, no feature held back for later metrics. Admin kill switches exist for emergencies; they ship in the ON position. Coolify env values remain Emile's domain.

## 7. Build scope: everything, default ON

One build, all of it, default ON (Emile, 2026-12-15):

- Lot type `bonus`, spend order, wallet breakdown.
- Earning engine: completion triggers per vertical, rate cap math, pending/vesting, clawback, expiry job.
- Ledger accounts and reconciliation.
- Checkout earn preview, receipt, notifications, wallet history.
- Admin config and liability dashboard.
- Anti-fraud rules 1 to 7.
- Merchant boost promotions.
- Helper payout boost.
- Loyalty tiers.
- OxSteed Stations complete: agent registry, inventory, cash-in and cash-out, master agents, volume bonuses, bonds, station finder, AML flags.
- Tests: rate cap math per currency exponent (including JPY/KWD), vesting/clawback/refund matrix, spend order, expiry clock reset, related-party exclusion, merchant funding failure, reconciliation mismatch alert, station cash-in/cash-out confirmation and limits. Full gates: client build:ci, growth instrumentation, verify:i18n, migration-history, full server suite, one jest process at a time.

## 8. Explicitly not in this build

- No top-up bonus. Top-up stays 1:1.
- No cash-out fee on principal beyond instant-withdrawal cost pricing.
- No bonus conversion to cash, Credit purchase, gift cards, or Invest.
- No change to commission rates themselves.
- No new money movement path; bonus settlement rides existing transaction settlement.

## 9. Success metrics

- Repeat transaction rate of users who earned bonus versus matched users who did not.
- Bonus spend-through rate (spent versus expired). Healthy target: most bonus spent, breakage a small share. High breakage means the program is a liability trick, not loyalty, and rates or expiry need revisiting.
- Off-platform leakage signals: repeat customer-helper pairs staying on OxSteed.
- Effective cost: bonus issued as a share of commission earned. Must stay at or under the one-third cap by construction; report proves it.
- Payout boost uptake among helpers and subsequent in-system spend.

## 10. Open decisions for Emile

1. Expiry: 12 months no-activity as specced, or no expiry at all (simpler, more trust, longer liability)?
2. Payout boost 2%: right size, or match cashback at a higher rate to pull helpers in faster?
3. Merchant boost in phase 1 or phase 2? Specced phase 2; restaurants may want it at launch.
4. Instant withdrawal fee: price at cost plus margin, or cost only?
5. Counsel review timing: stored-value/expiry and tax treatment before phase 1 launch, or build now and gate launch on it? Recommendation: build now, gate launch.

## 11. Risks

- **Commission cap visibility**: users in low-commission categories earn under 5% and may feel the headline lied. Mitigated by showing the real earn amount before paying, every time.
- **Liability growth**: bonus outstanding is a real obligation. Dashboard and caps keep it bounded and visible.
- **Related-party fraud**: mitigated by construction plus detection; monitor phase 1 data.
- **Regulatory**: promotional value rules vary by jurisdiction; counsel gate before live money.

## 12. OxSteed Stations: independent agent network (Emile, 2026-12-15)

Independent people run OxSteed Stations: they buy OxSteed Credit wholesale, resell it to walk-in customers for cash (cash-in), and buy Credit back from customers who want cash (cash-out). This is the cash-economy on-ramp, Haiti first, then anywhere cards and bank accounts are thin.

### 12.1 How an agent makes money

- Wholesale discount, not a customer fee. The agent pays 97 to receive 100 Credit of station inventory, sells at par: customer pays 100 cash, receives 100 Credit. The agent keeps 3. Par pricing is non-negotiable for trust: 1 Credit equals 1 unit of currency at every station, every time. A customer charged 103 for 100 Credit will not come back.
- Cash-out spread: the agent buys Credit back at 98 to 99 cash per 100 Credit and returns it to inventory to resell. The customer sees the cash-out price posted before confirming; platform sets the allowed band so agents cannot gouge.
- Volume bonus: monthly tier bonus on net cash-in volume, funded from platform marketing, paid in cashable Credit.
- The 3% wholesale discount is funded by commission when that Credit is spent inside OxSteed, plus cash-out spread retained in the system. It is the customer-acquisition cost of the cash channel, comparable to card processing on the digital channel.

### 12.2 Station inventory

- Station inventory is a separate wallet from the agent's personal wallet. Inventory Credit is cashable-type, held for resale, and cannot be spent by the agent personally or used for Invest.
- Agent buys inventory by bank transfer, mobile money, or cash deposit at a master agent. Inventory issues only on confirmed funds. No credit line at launch; trusted agents may earn a small float line later, collateralized by bond.
- Low-inventory alerts to the agent; a station that cannot serve is shown as unavailable in the station finder (orderable-only rule) rather than sending customers to an empty till.
- Cash-out by customers replenishes inventory; cash-in depletes it. The agent app shows net position and suggests rebalancing (buy more, or sell excess back to OxSteed or a master agent at wholesale).

### 12.3 The transaction

1. Agent enters the amount. The system generates a live QR code for that exact transaction: bound to the station, the amount, and a single use, expiring in 2 minutes. A static printed QR on the wall is never used for value movement; it only opens the station page.
2. Customer scans the live QR with the OxSteed app or phone camera. Their phone shows the station name and photo, the amount, the fee (zero on cash-in), and their resulting balance.
3. The agent reads out a short secure code shown only on the agent screen. The customer enters that code plus their own PIN or biometric. The agent code proves the customer is physically at that station for that transaction; the customer PIN proves the account holder approved. Neither code alone moves money.
4. Credit moves from station inventory to customer wallet instantly. Both sides get a receipt: in-app, SMS, and optional printed receipt with transaction code.
5. No confirmation, no movement. Expired QR or wrong code three times cancels the transaction and the agent generates a fresh one. The agent never credits on trust, and never touches the customer's PIN.
6. Customers without the app: the QR opens a mobile web page, or the agent sends an SMS link; confirmation by one-time SMS code plus the agent secure code. Customers with no phone at all cannot complete; printed claim codes are the follow-up design (section 13, item 15).
7. Reversals only through support with both-party evidence; agents cannot reverse unilaterally. Same-day wrong-amount correction with both parties confirming is in section 13, item 16.

Security rules for the live QR: signed payload, single use, 2-minute expiry, amount and station locked at generation (changing the amount generates a new QR and code), secure code is 6 digits, single use, rate-limited, and never printed. A photographed QR is worthless after expiry or first use, and worthless without the agent code and the customer's own PIN.

Cash-out mirrors it: customer confirms on their own device, Credit moves to station inventory, agent hands over cash, both receipts issue.

### 12.4 Who can be an agent

- Identity verified (Didit), business or individual, station location registered with coordinates and hours.
- Tiered limits: Starter (low daily cap, no bond), Station (higher cap, refundable bond or deposit), Master Agent (wholesale to sub-agents, territory, highest cap, larger bond). Limits rise with clean history.
- Training and certification in-app before activation; periodic re-certification.
- Ratings from customers after each transaction; mystery transactions by OxSteed; complaint path in the receipt.
- Suspension rules: charging above par, crediting without confirmation, refusing posted cash-out band, or repeated complaints suspends the station and freezes inventory pending review. Bond covers proven customer losses.
- No territorial exclusivity at launch; density is good for customers. Master agent territories are a later decision.

### 12.5 Fraud and safety

- Fake cash-in (agent takes cash, does not credit): prevented by customer-side confirmation and instant receipt; a customer without a receipt has not transacted, and signage at the station says so in local language.
- Agent theft or disappearance: inventory is prepaid by the agent, so OxSteed and customers are not exposed to agent float loss. The agent's own cash handling risk is theirs; bond covers customer claims.
- Money laundering and structuring: per-customer and per-agent daily limits by tier, identity thresholds above set amounts, velocity monitoring, suspicious-pattern flags to admin review, records retained per jurisdiction. Agent network is the highest AML surface in the product; monitoring ships in phase 1, not later.
- Robbery risk: agents hold cash. Guidance, optional cash pickup partners, and insurance referral are part of onboarding; OxSteed does not insure agent cash.
- Chargebacks: inventory bought by card can charge back; card-funded inventory carries a hold period before resale, or card funding is not offered. Bank and mobile-money funding preferred.

### 12.6 Legal

- Agent cash-in/cash-out of stored value is money transmission or e-money issuance in most jurisdictions, including US state licensing and Haiti central bank (BRH) rules for payment agents. The usual structure is agents operating under a licensed principal. Counsel determines the structure per country before live money moves; the build proceeds behind flags, launch gates on licensing, consistent with the independence principle (build the system, secure the license).
- Consumer disclosures at the station: par pricing, cash-out band, complaint path, in local language, posted physically and in-app.

### 12.7 Surfaces

- Agent app mode: inventory balance, cash-in/cash-out flows, transaction history, earnings (discount kept, spread, bonuses), limits and tier progress, low-inventory and rebalancing alerts, training.
- Customer station finder: map and list with distance, hours, open now, cash-in/cash-out availability, rating. Only stations that can actually serve are shown as available.
- Admin: agent registry, tier and limit management, bond tracking, AML flags queue, station complaints, volume and liquidity dashboard by region, suspension controls.
- Signage kit: printable station sign, par-pricing poster, receipt template, in five locales plus local language variants.

### 12.8 Build scope

Everything builds in one pass, default ON: cash-in, cash-out, master agents, volume bonuses, bonds, station finder, AML monitoring, float credit lines for proven agents, and territory management.

### 12.9 Open decisions for Emile

1. Wholesale discount size: 3% as specced, or higher to recruit agents faster in Haiti where MonCash agents already earn?
2. Cash-out band: how much spread may agents keep, 1% or 2%?
3. Bond: required from day one, or earn trust first at low limits?
4. Master agents at launch, or OxSteed sells wholesale directly until volume justifies a layer?

## 13. Scenario gaps found 2026-12-15, with proposed defaults

### Customer and cashback
1. Split tender (part card, part Credit, part bonus): cashback earns only on card plus cashable Credit portion. Receipt shows the eligible base. Default stands.
2. Someone else pays (sponsor, household delegate, gift booking): cashback earns to the payer, not the recipient. Delegate spending earns to the household account that funded it.
3. Tip added or price adjusted after completion: cashback recalculates on the final eligible amount at vesting; tips never earn.
4. Warranty redo or repeat visit at no charge: no new cashback; original bonus unaffected unless refunded.
5. No-show fee, cancellation fee: no cashback on fees. Fees are not purchases.
6. QR direct-pay and person-to-person transfers: no cashback. Cashback only where OxSteed earned commission; direct-pay is intentionally ungated and commission-free.
7. Cash paid in person for a booking made on OxSteed: no cashback, OxSteed earned no commission on cash it never touched. This also rewards paying through the platform.
8. Account closure with bonus balance: bonus forfeits on voluntary closure after warning; cashable balance pays out under existing rules. Death or incapacity: estate claims cashable; bonus forfeits. Dormant accounts: escheatment rules per jurisdiction for cashable; bonus expiry already covers bonus.
9. Rate change while bonus is pending: pending bonus keeps the rate promised at completion. Kill switch stops new earning only.
10. Cross-currency: bonus stays in the currency earned. Spending in another currency uses cashable or card; bonus does not convert. Wallet groups bonus by currency.

### Helper, business, restaurant
11. Employee tips and payroll paid in Credit: cashable, no cashback, no payout boost (boost is for platform payouts to helpers and businesses, not employer payroll, to prevent an employer cycling payroll for bonus).
12. Business spending its earnings inside OxSteed (supplies, services): earns cashback like any customer, except at businesses it owns or controls.
13. Merchant boost budget runs out mid-day: boost hides from checkout the moment budget cannot cover it; transactions already promised at checkout keep the promised rate, funded from the merchant hold.
14. Refund to a closed or frozen account: bonus clawback still records; cashable refund follows existing frozen-account rules.

### Stations and agents
15. Customer has no smartphone: SMS confirmation with one-time code to a basic phone works. No phone at all: transaction cannot complete; agent must not credit on trust. A printed claim code redeemable later is a possible later addition, not in this build.
16. Wrong amount or wrong recipient discovered immediately: same-day reversal with both parties confirming in-app; after that, support only.
17. Counterfeit cash accepted by agent: agent's loss, stated in agent agreement; OxSteed provides detection guidance. Customer who passed counterfeit cash and received Credit: Credit is clawed back on proof, account flagged.
18. Agent has inventory but no cash for cash-out (or cash but no inventory): station finder shows cash-in and cash-out availability separately; agent sets availability honestly, ratings punish false availability.
19. Agent phone stolen: station access requires step-up authentication for inventory purchase and limit changes; remote freeze from admin or a second device; inventory itself cannot be spent personally, limiting theft value.
20. Agent is also a helper or business owner: allowed. No cashback on own-business transactions still applies; station inventory stays separate from business earnings.
21. Master agent failure: sub-agent inventory is prepaid and held in sub-agent wallets, not the master's, so master failure does not strand sub-agents. Master bond covers wholesale obligations in transit.
22. Power or network outage at station: no offline crediting. Transactions queue as intent only and complete on reconnection with fresh customer confirmation. Offline value movement is how agent networks lose money.
23. Minor or unverified customer cashing in large amounts: identity thresholds apply at the station; above threshold, verified account required, agent sees only pass or fail, never the customer's documents.
24. Agent pricing abuse in remote areas (only station in town): par pricing and the cash-out band are platform rules regardless of local monopoly; complaint and mystery-transaction enforcement, plus recruiting a second agent is the structural fix.

### Admin, legal, operations
25. Sanctions or court freeze: freeze applies to cashable and bonus; bonus expiry clock pauses during a legal freeze so the state, not OxSteed, decides.
26. SIM swap or account takeover spending bonus: bonus spend follows the same step-up rules as cashable spend above thresholds; takeover recovery restores bonus lots from ledger history.
27. Currency redenomination or devaluation: bonus lots convert at the official rate with the cashable balance; no separate treatment.
28. Tax reporting: bonus issued above thresholds may be reportable income for helpers receiving payout boost; reporting built with existing payout tax forms, counsel confirms.
29. Station signage and disclosures in local language beyond the five locales where needed (for example, Haitian Creole is covered; regional languages added per market).
30. Liquidity planning: regional dashboard must forecast inventory demand (paydays, holidays, remittance peaks) so stations do not run dry exactly when customers need them.

### Decisions for Emile from this list
A. Cash-paid bookings earn nothing (item 7): confirm, this is the anti-leakage lever.
B. Bonus forfeits on account closure and death (item 8): confirm.
C. No-phone customers cannot transact at stations (item 15): accept, or build printed claim codes now?
D. Counterfeit loss sits with the agent (item 17): confirm.

## 14. Station webpage flow without SMS (Emile, 2026-12-15)

Goal: a customer with only a phone browser, no app and no SMS code, completes cash-in and cash-out at a station.

What SMS was proving: possession of the phone number. It is replaced by three independent proofs, none of which is the agent code alone, because the agent knows that code and it proves presence, not identity.

1. Possession: the live QR carries a signed, single-use session token. Scanning it opens the transaction page bound to that station and amount.
2. Presence: the customer enters the agent secure code read aloud at the counter.
3. Identity: the customer authenticates as themselves, by the strongest method available on that device:
   - Passkey (WebAuthn) if the account has one: fingerprint or face on the customer's own phone, no code at all. Preferred.
   - Existing signed-in browser session plus OxSteed PIN re-entry.
   - Phone number or OxSteed ID plus OxSteed PIN, for a customer with no session and no passkey.

Security rules for PIN-only web authentication:
- PIN is never the only control: it is combined with the single-use QR session and the agent code, so a stolen PIN alone cannot transact remotely.
- Rate limiting and lockout: five wrong PIN attempts locks station web transactions for the account for one hour and notifies the account holder.
- Lower limits: PIN-only web transactions carry a lower daily cap than app or passkey transactions; above the cap, passkey or app approval is required. Limits are admin config.
- New-device risk check: first station transaction from a new browser requires passkey enrollment or app approval before cash-out; cash-in to the account is allowed at the low cap because receiving money is low risk.
- Cash-out is stricter than cash-in throughout: cash-in credits an account (low risk), cash-out releases value (high risk) and always requires PIN plus agent code, with passkey required above the web cap.
- Every station web transaction notifies the account holder in-app and by email where available, with a one-tap freeze link.

New customer with no account: the webpage creates a provisional account with phone number and a PIN they set on the spot, plus optional passkey enrollment. The phone number is unverified until a later verification step, so provisional accounts carry low limits and cannot cash out above the provisional cap until verified. Cash-in works immediately, which is the point: a first-time customer walks away with Credit and an account.

Account recovery without SMS: passkey, email recovery, or in-person recovery at a station with identity check by a certified agent under admin-approved procedure. Recovery never relies on the agent code.

Result: SMS becomes an optional notification channel, never a required step. The flow works in a plain mobile browser, in five locales, on low-end Android phones.

## 15. Haiti research findings and improvements (2026-12-15)

Evidence base: World Bank 2026 study of mobile money cash transfer beneficiaries in Haiti; FinScope 2018; BRH rules; current security reporting. Key facts: 42% of beneficiaries reported difficulties using MonCash; among them network failures 85%, agent liquidity shortages 40%, no nearby agent 38%, fees too high 24%, agents unavailable 22%. Among those withdrawing with difficulty, long queues 79%, having to share their PIN with the agent 32%, difficulty handling the phone independently 16%. Only about 11% of adults are banked; remittances are roughly a sixth to a fifth of GDP; internet penetration is about 39% and fewer than 40% of households have electricity. Cash-out fees on the incumbent wallet run roughly 1.6% to 6.5% depending on amount, with irregular extra fees reported by users.

Improvements adopted into this spec:

1. Network failure is the number one failure, so design for it: data-light pages that work on weak 3G, automatic retry with idempotency keys so a dropped connection never double-credits or loses a transaction, and a clear pending state the customer and agent can both see and resolve. No offline value movement (section 13 item 22 stands), but offline intent capture with fresh confirmation on reconnection.
2. PIN sharing with agents ends by design: the live QR plus agent code flow means the customer enters their own PIN on their own phone. Assisted mode for customers who cannot handle the phone independently: voice prompts in Haitian Creole, large type, and a trusted-person option the customer designates in advance. An agent who asks for a customer PIN is a suspension offense.
3. Agent liquidity is a product feature, not the agent's private problem: real-time inventory and cash availability in the finder, liquidity forecasting around paydays and remittance peaks, float credit lines for proven agents, master-agent rebalancing routes, and customer reservation of a cash-out amount at a station before traveling.
4. Merchant acceptance breaks the cash-out trap: the goal is Credit spent, not cashed out. Cashback (section 2) plus station recruitment inside markets and shops means the same location sells Credit and accepts it. Every merchant recruited is a cash-out that never happens.
5. Diaspora payer wedge: remittances are the largest money flow in the country. A sender abroad tops up a family member's wallet or pays a Haitian merchant or helper directly in Credit, at a total cost below incumbent remittance plus cash-out fees, with the recipient earning cashback when they spend. Sender sees delivery confirmation; recipient chooses spend or cash out.
6. Dual currency reality: HTG and USD wallets side by side, station pricing posted in both, conversion at a posted rate with the spread shown before confirming. Gourde inflation makes USD holding rational; the product does not fight it.
7. Micro amounts, no minimums that exclude: incumbent fee tables start at 20 HTG and punish small transactions. OxSteed cash-in at par with no minimum, and cashback on small purchases accumulates rather than rounding away below a threshold.
8. Electricity and charging: station starter kit includes solar charging; customers can charge a phone at the station while transacting. A dead phone is a failed transaction and a lost customer.
9. Documentation tiers: many Haitians lack formal ID. Provisional accounts with low limits (section 14), upgrading with ID when available, agent-assisted document capture. Never a hard wall at signup.
10. Savings circles: sol and VSLA groups are how people actually save and borrow. Group wallet with rotating payout, member contributions in Credit, and station cash-in for the group. This meets existing behavior instead of replacing it.
11. Agent and customer safety: discreet station branding option in insecure areas, no public display of agent cash or inventory levels, silent duress signal in the agent app, transaction receipts that do not show full balance by default. Insecurity already keeps clients from reaching agents in some neighborhoods; station placement and hours data must reflect safe travel, not just distance.
12. Displacement: accounts recoverable without documents or the original phone (section 14 recovery), balances portable across regions, station finder works wherever the customer now is. Roughly one in eight Haitians has been displaced by violence; the wallet must move with the person.
13. Fee honesty as marketing: incumbent users report irregular fees above posted tables. OxSteed posts par cash-in and the cash-out band, prints them on the receipt, and treats overcharging as suspension. Trust is the product.
14. Creole-first voice and literacy: full Haitian Creole voice prompts for station flow and wallet, icon-led navigation, amounts spoken aloud before confirming. French and English available; Creole is the default in Haiti.

## 16. Decisions approved by Emile, 2026-12-15 ("Approve all", 13 recommendations)

1. Bonus expiry: 12 months of no activity, warnings at 60/30/7 days, activity resets the clock.
2. Helper payout boost: 2% to start.
3. Instant withdrawal fee: cost plus small margin; slow transfer free.
4. Counsel: build now, gate live launch on counsel confirming stored-value, expiry, and tax treatment.
5. Wholesale discount: 3% standard, 4% launch bonus in Haiti for the first six months or first 100 agents.
6. Cash-out spread band: agents may keep up to 1%.
7. Bond: none at Starter tier with low limits; bond required to unlock higher limits.
8. Master agents: capability built default ON; recruit OxSteed-direct agents first.
9. Cash-paid bookings earn no cashback. Confirmed.
10. Bonus forfeits on account closure and death, with clear warning, spend-or-gift option, and 30-day grace to reopen and recover.
11. No-phone customers cannot transact at launch; printed claim codes are the first follow-up.
12. Counterfeit cash loss sits with the agent, with detection training, UV light in the starter kit, and first-incident partial reimbursement up to a small cap.
13. Savings circles (sol/VSLA group wallets) build in this pass, default ON.

No open decisions remain in this spec. Build sequencing: after the other agent's current batch lands on backup; decision numbers allocate from the live tail at build time.


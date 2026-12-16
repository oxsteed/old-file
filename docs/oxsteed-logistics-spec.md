# OxSteed Logistics Spec

Date: 2026-12-15
Status: APPROVED by Emile 2026-12-15 22:25 EST ("Approve") after spec
ordered same evening. Open decisions carry recommendations; build
sequencing after Credit wiring lands, decision numbers from live tail.
Priority: Quality and long-term stability over speed.
Sequencing: after Credit wiring lands; Verify identity layer strengthens
pickup and driver trust but logistics does not wait for it. Decision
numbers allocate from the live tail at build time; this spec allocates
none.

## 1. The system in one paragraph

OxSteed Logistics is the movement rail beside Credit (money) and Verify
(identity). OxSteed Stations double as parcel depots, so a shipment moves
station to station and the address is a station plus a person with an
OxSteed ID and PIN, no street address required. Moto and vehicle drivers
run last mile and inter-station routes, paid in Credit with proof of
delivery by recipient PIN or QR scan. Diaspora senders ship barrels and
packages home with tracking, declared value, insurance, and pickup by
identity. Merchants move stock and ingredients inside the same network.
Payment is prepaid, escrowed, or paid in Credit at pickup; drivers never
carry cash. Every handoff is a chain-of-custody scan.

Marketing line: "Send it home. Track it. They pick it up with their ID."

## 2. Principles

1. Station plus person is the address. Landmark addressing supported,
   never required where a station pickup works.
2. No cash on drivers. Prepaid, escrow, or Credit at pickup. Driver
   safety is a design requirement, not a policy note.
3. Chain of custody always. Every handoff scanned: drop-off, station
   intake, driver pickup, station arrival, recipient pickup, exception.
   A package without a current custodian is an alarm, not a status.
4. Price posted before confirm, by distance, weight, urgency, and route
   reality. No surprise fees at pickup, ever. Overcharging is a
   suspension offense, same as stations.
5. Money fails closed. Escrow releases on proof of delivery; disputed
   delivery holds funds with explained process and appeal.
6. Identity at pickup. OxSteed ID plus PIN, or credential QR scan, or
   station agent assisted procedure. A package is released to a person,
   not to whoever asks.
7. Independence over speed. Own the network software, station process,
   and driver relationship; partner only where genuinely impossible
   (customs brokerage, international freight legs, insurance underwriting).
8. Everything default ON per standing order, kill switches ship ON,
   consequence named in build receipt.

## 3. Shipment object

- Sender and recipient as OxSteed IDs where available, phone plus name
  otherwise, provisional recipient created at pickup if needed.
- Origin: station drop-off, merchant pickup, or driver collection.
  Destination: station pickup, landmark address delivery, or business
  address.
- Declared contents category, weight, dimensions, declared value,
  insurance choice, fragile and cold-chain flags, prohibited items
  attestation.
- Price breakdown: base, distance, weight, urgency, insurance, station
  handling fees, total in sender currency with recipient-currency
  equivalent shown. HTG and USD dual pricing, exponent-correct.
- Escrow state, custody chain, exception history, proof of delivery
  record, claim state. Photos at drop-off and pickup with consent.
- Idempotent creation, retry-safe on weak networks, offline intent
  capture at stations completing on reconnection with fresh confirmation.

## 4. Services

### 4.1 Station to station parcels
Drop at any station, recipient notified by app, SMS, and station agent,
pickup with ID plus PIN. Storage window with reminders, then return or
hold procedure with explained fees posted in advance. Station agent
earns handling fee per parcel in and out.

### 4.2 Last-mile delivery
Moto for small and urgent, vehicle for bulk. Driver offers with route,
pay, and time window; landmark navigation notes and recipient phone
contact through masked relay; proof of delivery PIN or QR plus photo.
Failed delivery procedure: recipient unreachable, wrong landmark, unsafe
route, each with retry, station hold, or return paths and honest fees.

### 4.3 Diaspora barrels and packages
Sender abroad creates shipment, pays in Credit or card through existing
rails, drops at partner point or ships to consolidation partner.
International leg by freight partner, customs by licensed broker partner,
OxSteed custody from Haitian arrival station to recipient pickup.
Declared value, insurance, contents rules published in English, French,
and Creole before payment. Tracking across every leg with partner events
normalized into the custody chain. Recipient pays nothing at pickup
unless sender chose recipient-pays for named fees, shown before sender
confirms.

### 4.4 Merchant and restaurant logistics
Stock and ingredient movement between locations, market vendor supply
runs, retail order delivery, restaurant supply delivery. Business
balance payment, recurring routes, scheduled windows, cashback on fees
per Credit rules, merchant boost compatibility.

### 4.5 Documents, medicine, cold chain
Priority document runs with sealed envelope custody. Pharmacy delivery
with recipient identity check and temperature flag. Insulated boxes at
stations, cold-chain time limits with exception alerts when exceeded,
never silent.

### 4.6 Returns
Retail and marketplace returns through stations: recipient drop-off,
seller notified, refund escrow rules tied to custody scan, restock
integration with marketplace inventory.

## 5. Drivers

- Driver persona extended: identity tier requirement, vehicle type,
  service area, bond or insurance participation by tier, training.
- Offers: distance, pay, weight, urgency, pickup and drop-off points,
  expiry. Acceptance locks custody responsibility.
- Earnings in Credit, payout boost eligible, instant payout priced at
  cost, earnings breakdown per run, no cash handling.
- Safety: route risk flags, no-go area respect without penalty, emergency
  contact, check-in on long routes, incident reporting.
- Ratings both ways, completion and custody quality scores, suspension
  for custody breaks, overcharging, or demanding recipient payment.
- Equipment: insulated box, parcel bags, printed QR labels from station
  printer or phone-generated codes.

## 6. Stations as depots

- Intake: weigh, measure, photo, label, custody scan, storage location.
- Storage: capacity by station, perishable limits, security procedure,
  inventory of held parcels visible to agent and admin, never public.
- Pickup: identity check, PIN or credential scan, custody close,
  recipient rating prompt.
- Liquidity and space forecasting: parcel volume by station, overflow
  routing to nearby stations with sender and recipient notice.
- Agent compensation: handling fees, storage fees share, enrollment and
  identity moments credited.

## 7. Pricing and money

- Quote engine: distance bands, weight bands, urgency multipliers,
  insurance percentage of declared value, station handling, fuel index
  adjustment in admin config without deploy.
- Escrow: sender payment held, driver and station fees release on
  custody milestones, insurance premium to pool or partner.
- Claims: loss, damage, delay beyond promised window, each with evidence
  from custody chain and photos, decision timeline, appeal, payout in
  Credit. Claims reserve funded from insurance fees, reported in admin.
- Cashback: logistics fees earn Bonus Credit per Credit spec where
  commission exists; merchant boosts supported.
- Refunds: cancelled before intake full, after intake by custody state,
  explained before confirm.

## 8. Tracking and communication

- Data-light tracking page, Creole voice status, icon timeline, SMS and
  in-app notifications at custody changes, recipient without smartphone
  assisted by station agent.
- Sender and recipient see custodian type and station, never driver home
  details; masked contact relay during active delivery.
- Exception honesty: delayed, held, damaged, returned states with reason
  and next step, never a frozen "in transit" lie.

## 9. Fraud, loss, and safety

- Theft: custody scans, photo evidence, declared value caps by tier,
  station and driver bonds, insurance pool, pattern analytics per route
  and custodian.
- Fake pickup: ID plus PIN, credential scan, pickup code single-use,
  agent procedure for disputes.
- Prohibited and dangerous goods: attestation, category blocks, station
  inspection rights stated at drop-off, refusal path.
- Customs: broker partner, declared contents accuracy is sender
  responsibility stated before payment, seizure handling procedure.
- Driver and agent safety overrides delivery promises; aborted run for
  safety is paid and never penalized.

## 10. Surfaces

- Sender: create shipment, quote, label, tracking, claims.
- Recipient: notifications, pickup code, station finder, rating.
- Driver: offers, active run, custody scans, earnings, safety tools.
- Station agent: depot mode intake, storage, pickup, exceptions.
- Merchant: bulk shipments, recurring routes, returns.
- Admin: network map, custody exceptions, claims queue, pricing config,
  insurance pool, driver and station quality, kill switches.
- Five locales, light and dark, mobile first, data-light, Creole voice
  assisted mode, no em dashes in user-visible prose.

## 11. Admin config without deploy

Pricing bands and multipliers, insurance rates and caps by tier, storage
windows and fees, driver pay floors, station handling fees, service
areas, prohibited categories, kill switches per service shipping ON.

## 12. Metrics

On-time rate by route, custody break rate, loss and damage per thousand,
claim decision time, station storage utilization, driver earnings per
hour, diaspora repeat rate, recipient pickup completion, cost per parcel
by lane.

## 13. Open decisions for Emile, with recommendations

1. Launch lanes.
   Recommendation: station-to-station parcels plus last-mile in launch
   cities first; diaspora barrels with one freight and customs partner
   as the wedge product; merchant logistics riding existing orders.
2. Insurance model.
   Recommendation: self-funded claims pool to a cap, partner underwriting
   above it; declared value required for coverage.
3. Driver bond.
   Recommendation: tiered, no bond for small parcels, bond or insurance
   participation for high declared value.
4. Storage window and fees.
   Recommendation: seven days free, posted daily fee after, return or
   hold procedure at thirty days with notices.
5. Recipient-pays option.
   Recommendation: sender pays by default; recipient-pays only for named
   fees shown to both sides before shipment creation.
6. Customs partner posture.
   Recommendation: licensed broker partner, OxSteed custody and customer
   relationship, independence preserved on software and network.
7. Cold chain scope.
   Recommendation: insulated box and time limits at launch, true
   refrigerated transport parked until volume proves it.
8. Pricing currency.
   Recommendation: quote in sender currency, HTG and USD both, fees and
   insurance shown separately, no pickup surprises.

## 14. Parked honestly

International freight ownership, customs brokerage in-house, refrigerated
fleet, air cargo, national postal replacement ambitions. Partner where
genuinely impossible, own the customer, custody chain, and station
network.

## 15. Why it compounds

Stations gain parcel income and identity moments. Drivers gain work paid
in Credit. Merchants gain delivery. Diaspora gains a trusted channel
home. Credit gains volume and cashback surfaces. Verify gains pickup
identity events. Each rail lowers the others' cost. The asset is the
network of trusted physical points plus custody software, not trucks.

## 16. Supplier bulk marketplace, any country (added 2026-12-15, Emile directed; generalized same day: useful for any supplier, China is the first lane, not the boundary)

### 16.1 Wedge
Not an Alibaba clone. Haitian and diaspora merchants already buy bulk
from China, the United States, the Dominican Republic, Turkey, and
elsewhere informally through WhatsApp and agents with no protection.
OxSteed offers verified suppliers, escrow, landed-cost quotes, station
pickup, and group buying. Existing flow, terrible incumbents, same
pattern as barrels and stations.

### 16.2 Supplier onboarding and verification
- Supplier entity with OxSteed ID, Verify business tier, factory or
  trader status declared honestly, business license and export
  credentials checked, bank or payout identity matched.
- Supplier locale follows supplier country: Chinese first as sixth
  language, then Spanish, Turkish, and others by lane volume. Buyer
  surfaces remain five locales with structured spec translation.
  Supplier country, currency, export rules, and payout rail are
  configuration per lane, never hardcoded to one origin.
- Supplier score from fulfillment, quality claims, communication, and
  repeat orders; new suppliers capped order value until history builds.
- Counterfeit and restricted categories blocked at listing: branded
  goods without authorization, medicine, food without permits, unsafe
  electronics and batteries by category rules.

### 16.3 Bulk listings
- Minimum order quantity tiers with per-unit price breaks, lead time,
  production versus ready stock, customization options, sample order
  path with sample cost credited or not, stated plainly.
- Structured specifications: materials, dimensions, weight, packaging,
  certifications, photos and video, inspection report where available.
  Critical terms structured, never free-text only.
- Landed-cost quote before confirm: product, freight, consolidation,
  customs estimate, duties, insurance, station handling, total to pickup
  station in buyer currency. Factory price alone is never the headline.

### 16.4 Escrow and quality protection
- Buyer payment escrowed; milestones production, shipment, arrival,
  inspection window at destination station.
- Inspection: quantity count, photo evidence, sample quality check by
  station procedure or inspection partner for high value. Release,
  partial release, or claim decided from evidence.
- Remedies decided before listing: partial refund, replacement shipment,
  local resale of rejected goods, full refund where viable. Bulk return
  to origin is not the default remedy because it is usually uneconomic.
- Quality fade protection: repeat orders re-inspected, supplier score
  and caps respond to claim patterns.

### 16.5 Group buying
- Several merchants pool one bulk order to reach MOQ or price tier;
  each pays own share into escrow; split at destination station by
  custody record. Pool organizer role, deadline, minimum fill, refund
  if pool fails, all stated before joining. Savings-circle logic applied
  to inventory.

### 16.6 Logistics integration
- Consolidation partner in supplier country, freight leg, customs broker partner,
  OxSteed custody from Haitian arrival station to buyer pickup, chain of
  custody and tracking per sections 3 and 8.
- Supplier payout through compliant cross-border partner rail after
  escrow milestones; FX shown in quote; payout timing stated before
  supplier accepts order. Counsel and partner selection are Emile domain.

### 16.7 Communication
- Templated negotiation with translation for price, quantity, spec,
  lead time; time-zone aware response expectations; all commitments
  recorded on the order, side-channel promises do not bind escrow.

### 16.8 Open decisions in this section
1. Launch categories. Recommendation: general merchandise, building
   materials, solar and power accessories, restaurant and retail
   equipment; exclude food, medicine, branded goods at launch.
2. Inspection model. Recommendation: station count and sample check
   standard, third-party inspection optional paid for high value.
3. Supplier value caps. Recommendation: new supplier cap by verified
   tier, rising with clean fulfillment history.
4. Group-buy organizer fee. Recommendation: small posted percentage,
   paid by pool, disclosed before joining.
5. Lane order. Recommendation: China first for price and volume,
   Dominican Republic second for proximity and speed, United States
   third for diaspora merchant supply; each lane adds consolidation,
   customs, locale, and payout configuration without new core code.
6. Domestic suppliers. Recommendation: Haitian producers and wholesalers
   list in the same bulk marketplace with station pickup and no customs
   leg; local supply is a lane, not an afterthought.

## 17. Decisions approved 2026-12-15 22:26 EST
Emile "Approve all" on the listed recommendations: launch station
parcels and last mile first, diaspora barrels wedge; insurance
self-funded pool to cap, partner above; driver bond tiered by declared
value; storage seven days free then posted fee, thirty-day procedure;
sender pays default, recipient-pays named fees only; customs licensed
broker partner, OxSteed owns customer and custody; cold chain insulated
box now, refrigerated parked; supplier lanes China, Dominican Republic,
United States, Haitian domestic, launch categories and inspection and
caps and group-buy fee as recommended. Wiring defaults also approved:
volume cap 500 major units, bond reduction rule, admin-posted FX rates,
vest delays 3/1/14 days. Food and retail commission model remains the
one open money decision; platform cashback zero there until chosen.

## 18. Build receipt (2026-12-16, decisions D-2274 to D-2279)
Parcel network core built on backup after Verify promotion:
station depots reusing credit_stations, quote bands in admin
config, Credit escrow with proof-of-delivery release, recipient
Credit at pickup, prepaid partner leg, cash refused, custody
chain, single-use pickup code with lockout, driver offers with
bond tiers, storage fee after seven free days, claims from the
self-funded pool to its cap, sender/recipient/driver/station UI
at /parcels and admin at /admin/oxsteed-logistics in five
locales. Supplier bulk marketplace (section 16) continues on the
existing procurement logistics surface. Parked honestly:
international freight and customs partner integrations, masked
phone relay for parcels, photo evidence upload, recurring
merchant routes, refrigerated transport, Creole voice beyond
assisted read-aloud. Kill switches ship ON; consequence: parcel
creation and escrow are live wherever Credit rail and stations
are live, with no freight or customs partner behind the diaspora
leg until Emile signs one.

## 19. Fix round receipt (2026-12-16, decision D-2280, PR #1051 review)
Page visibility registry now includes the parcels section, so the
registry CI check passes. Money paths were hardened to fail closed:
prepaid partner parcels move only after a non-party admin verifies
the exact partner payment was received, and cancellation refunds
the partner on record, never the sender; recipient-pays covers
named fees only (destination handling and/or insurance) with the
recipient consenting to the exact amount before intake while the
sender escrows the rest; the pickup code is issued only to the
authenticated recipient account and rotates on each issue, so the
sender never knows it and every parcel names a recipient account
(provisional no-account pickup is parked until a verified delivery
channel for the code exists); driver bonds are real wallet holds
reserved per parcel in custody; claims open only in valid custody
states with evidence, one open claim per kind, cumulative caps,
pay only from premiums actually collected under a per-currency
lock, and no party decides their own claim. Custody handoffs are
two-sided (receiver confirms dispatch, destination receipt, and
last-mile release), exception resumes only to the stage it left,
delivered replay requires party authorization, and return closes
custody with escrow held for the claim decision. Mediums: storage
fees are cumulative and paid to the destination station, admin
config is bounded per key with core prohibited categories that
cannot be configured away and spelling variants blocked, non-USD
quotes convert at the admin-posted FX rate or refuse, the UI shows
the price breakdown and only role-appropriate actions with a
stable idempotency key and double-click guard, creation replays
conflict on payload mismatch, and station intake reweighs with
sender top-up or refund before custody. Both stations with known
coordinates are required so distance pricing is honest; merchant
pickup without a station and landmark-only pricing are parked.

## 20. Fix round 2 receipt (2026-12-16, decision D-2281, PR #1051 re-review)
Reweigh increases no longer debit the sender at intake: the exact
top-up is recorded due, the sender consents to that amount, and
dispatch stays blocked until funded; an unfunded reweigh at origin
can cancel rather than strand, for prepaid parcels as well as
sender escrow. Driver bond registration is serialized per driver
and idempotent under concurrency and replay. Returned and
paid-loss parcels exit escrow through a non-party admin resolution
refunding the funder of record with the collected premium retained
by the pool; paid loss is terminal lost. Claims require insurance
with the premium actually collected for that parcel. Storage fees
close on terminal status. Custodian views are scoped to their
custody stage, with money, phone, partner reference, and party
account ids never shown to drivers or stations.

## 21. Fix round 3 receipt (2026-12-16, decision D-2282, PR #1051 re-review)
A prepaid parcel reweighed heavier at origin had its insurance
premium withheld from the pool until the transport top-up verified,
even though the premium was inside the already verified original
total: cover was dead in custody, and a cancel retaining the
premium credited the pool nothing, so the withheld refund and the
pool balance disagreed. The premium now reaches the pool at intake
for sender and prepaid parcels alike, verifying a top-up credits it
no second time, and every escrow exit that retains a premium posts
the idempotent pool entry so retained money and pool balance always
agree exactly once. Custodian and party views no longer expose
pending_handoff_by as an account id; the viewer gets only the
pending_handoff_by_me boolean the confirm action needs.

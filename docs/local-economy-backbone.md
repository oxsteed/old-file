# OxSteed Local Economy Backbone

Spec approved 2026-12-22: software default ON, long-term system first.
Emile owns the physical side (land, operators, licenses, partners, staff,
security, containers), legal readings, deploy/Coolify values and live
money activation. Atlas owns the software.

## Long-term system

One town/facility/operator/service registry composing the shared
primitives Facility, Operator, ServiceOffering, CapacitySlot,
Appointment, Ticket, MeterAccount, Tariff, ConsentRecord and Subsidy
(tables `le_*`, migration `20261222163000_local_economy_p1.sql`). Every
later module composes these tables; no module invents identity, money,
search or notifications. The physical service center is one
tenant/location using the same rails; the software works without it and
across towns and countries (country/currency/locale/timezone are data,
never literals).

## P1 (this build, D-2496..D-2500)

- Town/facility/operator/service registry with admin creation and status
  control (`/admin/local-economy`, `manage_operations`).
- Utility accounts and technician tickets: tariff-backed meter accounts
  (hash + last-4 meter reference, shutoff protection default on),
  usage bills with tariff snapshots, subsidies with percent/cap math.
- Health appointments and pharmacy: capacity slots claimed atomically,
  consent records in the booking transaction, pharmacy stock reserved
  atomically and restored on cancel, encrypted reason/detail.
- Education and childcare fees: priced offerings create charge
  obligations; operator/admin fee charges with subsidy support.
- Resident page `/local-economy` and operator workspace on the same
  page; tenant identity leads every facility card.

Decisions (flippable):

- D-2496: the whole P1 surface ships default ON in code but invite-only
  unseen (`localEconomy` feature, `local_economy` sector). Health,
  utility money and education fees are sensitive and regulated per town;
  graduation is a control-state act per market, not a code change.
- D-2497: orderable-only projection is server-side and total: town
  active/emergency, operator active with verified unexpired credential,
  facility open/emergency, offering active, pharmacy stock on hand and
  unexpired. Nothing seeds a town, facility or price.
- D-2498: money fails closed with no live rail in P1. Charges snapshot
  tariff/price and subsidy at creation. Settlement is exact-amount cash
  attested by the owning operator or an admin with a receipt reference
  (audited, replay-safe), or zero-due subsidy settlement. Credit/card
  settlement joins later behind the same charge rows.
- D-2499: sensitive narrative (ticket detail, appointment reason,
  consent detail) is field-encrypted with the existing `identity`
  keyring purpose bound to the resident; a new purpose would require a
  new DEK in every environment keyring. Registry display names are
  public-by-design directory fields, classified O1 with justification.
- D-2500: the sensitive invite-only route is excluded from growth
  tracking routes on purpose; tracking health/utility use would leak
  exactly what invite-only unseen protects.

## P2 (this build, D-2501..D-2505)

Housing/construction, agriculture/food system, safety/emergency and
social/civic compose the P1 primitives; three new shared primitives join
them: ContractMilestone, EmergencyAlert and market prices (migration
`20261222194500_local_economy_p2.sql`). Same invite-only unseen feature,
orderable-only projection, tenant identity, five locales and
cash-attested settlement; nothing seeds a town, facility, price or alert.

- Housing/construction: rent charges, maintenance/inspection tickets,
  materials orders reserving stock by quantity, construction milestones.
- Agriculture: farm inputs and group buy reserving stock by quantity,
  produce buyer-contract milestones, storage slot booking, published
  market prices (active, in-window, verified operator only).
- Safety/emergency: incident/safety-hazard/missing-person tickets,
  shelter capacity-slot booking, operator/admin emergency alerts
  (draft hidden, active in-window only, public title, encrypted detail).
  No vigilante workflow: only the verified facility operator or an
  admin publishes or resolves an alert.
- Social/civic: community events, hall booking, volunteer shifts and
  permit applications on capacity slots; faith/plaza/sports facilities
  are directory facilities like any other.

Decisions (flippable):

- D-2501: P2 ships default ON in code inside the same invite-only
  unseen `localEconomy` surface (D-2496); graduation stays a
  control-state act per market. Stock-backed kinds (materials, farm
  inputs, group buy) join pharmacy in the orderable stock projection
  and reserve quantity atomically, restored on cancel.
- D-2502: milestone money fails closed. Proposing, approving and
  completing a construction/produce milestone creates no obligation;
  only the resident confirming operator-completed work creates the
  charge (amount + subsidy snapshot, idempotent), settled by the P1
  exact-amount cash attestation. No escrow rail moves in P2.
- D-2503: safety, shelter and volunteer flows never create charges,
  and alerts publish only from a verified operator or admin; alert
  narrative is encrypted to its creator, the headline is the public
  directory field.
- D-2504: market prices are published data, never invented: active,
  in-window, town active/emergency, facility-backed prices only from
  an open facility with a verified operator.
- D-2505: domain (utility/health/education/housing/agriculture/
  safety/civic) is a server projection on every offering, so the
  resident filter cannot drift from the registry kinds.


## P3 (this build, D-2520..D-2524)

Elder/disability/funeral, local government/NGO partner portal,
disaster/offline depth and Android parity compose the P1/P2 primitives;
five shared primitives join them: CarePlan, SavingsPlan, PartnerGrant
(+review), AlertAck/SafetyCheckin and OfflineSubmission (migration
`20261222203000_local_economy_p3.sql`). Same invite-only unseen feature,
orderable-only projection, tenant identity, five locales and
cash-attested settlement; nothing seeds a town, facility, price, grant
or alert.

- Elder/disability/funeral: care plans (consent always, encrypted needs,
  operator activation creates the priced charge), caregiver visits and
  accessibility tickets, funeral service and stock-backed cemetery
  plots, funeral savings whose balance grows only from attested
  contribution charges and applies to a funeral/cemetery charge as a
  snapshot (due = amount - subsidy - savings, restored only on cancel
  of the still-due charge).
- Partner portal: admin-granted town + scope (permits review, subsidies
  manage, reports/records read) with expiry/revocation; aggregate town
  reports, a permit queue with no resident narrative, partner subsidy
  creation, paid-permit rejection refused. Every partner read/action
  is audited.
- Disaster/offline depth: alert acknowledgement, safety check-ins
  (aggregate-only for operators/partners), disaster relief slots and
  disaster/welfare tickets, one data-light offline snapshot, and an
  offline submission primitive: web/Android queue ticket/appointment/
  alert-ack intents on device (per-user, encrypted on Android), sync
  replays the stored outcome instead of double-booking, rejected items
  stay rejected with their error code.
- Android parity: local services tab only after the server invite
  probe passes (no tab, teaser or deep link otherwise), tenant identity
  cards, alerts/ack, booking/ticket/care/savings forms, check-ins,
  partner grants/permits, offline queue and stale-labeled snapshot
  cache, five locales.

Decisions (flippable):

- D-2520: elder/funeral money fails closed. A care plan charges only on
  operator activation (once); funeral savings grow only from exact
  cash-attested contributions capped by target room including due
  contributions, and savings applied to a charge is a snapshot restored
  only when the still-due charge cancels. No withdrawal rail or ledger
  auto-correct in P3; a closed plan with a balance is an operator/admin
  settlement conversation.
- D-2521: partner authorization is the grant row, not a user role.
  Data minimization is structural: aggregates and a narrative-free
  permit queue, no resident charges/care needs/check-in detail, scope
  checked per action, expiry and revocation honored on every call.
- D-2522: offline honesty is a server primitive, not client retry
  hope. Submissions store kind/outcome/entity only, never the payload;
  deterministic idempotency makes double sync a replay. Plan and money
  intents are never offline-queued on web or Android.
- D-2523: Android parity stays invite-only unseen: the tab renders only
  after a successful server probe, deep links do not route to the
  surface, and the queue/snapshot cache is per-user encrypted and
  cleared on sign-out.
- D-2524: domain (elder/funeral) joins the server projection (D-2505);
  disaster relief projects under safety. Accessibility and disaster
  relief never create charges.

## Deletions

- Hardcoded town/service lists for these domains: none are introduced;
  the registry is the only source, and an empty registry renders an
  honest empty state.
- Ad-hoc bill/booking shapes for utility, health, pharmacy and
  education: replaced by the shared primitives above.
- No legacy surface is removed in P1 because none of these domains had
  a live OxSteed surface; P2/P3 deletions are named in their phases.
- P3 deletes, as the shapes for these domains: helper-only elder care
  (care plans, caregiver dispatch, accessibility tickets), admin-only
  partner work (grant-scoped partner portal), support-only disaster
  response (alert acks, safety check-ins, relief slots, offline sync
  primitive) and web-only local economy (Android parity on the same
  API). No legacy code surface existed for these domains, so the
  deletion is of shape, recorded here; no file is removed.
- P2 deletes, as the shapes for these domains: the job-only
  construction flow (replaced by materials stock + contract
  milestones), retail-only food (farm inputs, group buy, storage,
  produce contracts, market prices), support-only emergencies
  (incident tickets, shelter slots, published alerts) and event-only
  civic pages (events, hall, volunteer and permits on the same
  capacity-slot primitive). No legacy code surface existed for these
  domains, so the deletion is of shape, recorded here; no file is
  removed.

## Gates

- Invite-only projection (feature + sector catalogs, route gate, no nav
  or footer link), destination contract (`/local-economy` in App.jsx,
  `/admin/local-economy` in manifest + `adminSpaRoutes` + nav).
- Orderable-only and page honesty (server projection, distinct
  loading/error/empty states, no invented towns or prices).
- Money: exact minor-unit math, subsidy cap, tariff snapshot,
  exact-amount settlement, idempotent booking/ticket/account/charge.
- Wrong-person: resident scope by `user_id`, operator scope by
  `le_operators.user_id`, admin grant on the registry.
- Encryption/classification registry regenerated; zero new plaintext
  debt columns; encrypted columns registered for rotation.
- i18n: `localEconomy` namespace plus sector/feature/area/admin labels
  in en/es/fr/ht/ar; catalogs re-split.
- Growth: route excluded (D-2500); instrumentation check stays green.
- P3: partner scope/expiry/wrong-town, savings target/snapshot/restore,
  offline replay/rejection, Android invite probe and locale parity.
- Tenant identity component on every facility surface; RTL logical CSS;
  light/dark theme tokens; 44px touch targets.

## Flagged remainder (not built here)

- Settlement rails (Credit/card/station cash-in) behind `le_charges`;
  operator payroll and merchant settlement; notifications/messages
  wiring for ticket and appointment updates; Discover/palette
  projection after control-state graduation; document vault and
  referral/transport primitives; inventory lots beyond pharmacy stock.
- Funeral savings withdrawal/settlement rail, operator payroll and
  merchant settlement, notifications/messages wiring, Discover/palette
  projection after graduation, document vault and referral/transport
  primitives, inventory lots beyond stock.
- Physical/legal/operator activation, deploy and live money: Emile.

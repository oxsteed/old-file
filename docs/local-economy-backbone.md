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

## Remainder (this build, D-2900..D-2907)

Notifications, Discover/palette projection, document vault, referral and
transport, inventory lots, savings withdrawal and operator payroll /
merchant settlement compose the same primitives (migration
`20261223033000_local_economy_remainder.sql`). Same invite-only unseen
feature, orderable-only projection, tenant identity, five locales on
web, admin and Android; nothing seeds a document, lot, balance or batch.

- D-2900: notifications are a transactional outbox, not fire-and-forget
  sends. The state change and its notice commit together; a fenced
  worker delivers after commit through the one notification service
  (`local_economy_update`, one opt-out toggle). Outbox rows store only
  recipient, event kind, entity and dedupe key: no amount, reason,
  health, care or document detail ever enters notification copy, which
  is generic in all five locales. Delivery is idempotent on the dedupe
  key, retries with backoff, and terminal failures stay visible in
  admin counts instead of vanishing.
- D-2901: Discover and the command palette project `/local-economy`
  only for a person the feature-access projection proves allowed
  (invited now, or qualified after control-state graduation). The
  palette entry carries `featureKey: localEconomy` and fails closed
  while the projection loads, so it cannot flash to an uninvited user;
  there is still no navbar or footer link.
- D-2902: the document vault is a consent registry, not a file drawer.
  A resident registers a document reference they hold (URLs refused);
  title and reference are ciphertext bound to the resident, with a
  hash for duplicate detection. Sharing is one facility, one scope
  (`view_reference` or `verify_only`), at most 90 days, revocable;
  operator reads re-check scope, expiry, document state and ownership
  and are audited before decryption. `verify_only` never reveals the
  title or reference, and admin lists show counts only.
- D-2903: referral/transport is resident-consented and destination-led.
  The destination offering must be orderable at request and again at
  acceptance; the reason is ciphertext, an owned vault document may be
  attached, and the receiving operator accepts, declines or completes.
  Accepting never auto-books and never charges.
- D-2904: inventory lots are FEFO stock truth. Once a stock item has
  lots, only active, cold-chain-ok, unexpired lot quantity projects as
  orderable and allocates (earliest expiry first, allocations recorded,
  exact lots restored on resident cancel); the item quantity is a cache
  the admin stock endpoint can no longer overwrite. Receiving a lot is
  the only quantity increase; adjustments only write down. Un-lotted
  legacy stock keeps the P1 quantity behavior.
- D-2905: savings withdrawal fails closed. A request reserves against
  the saved balance (parallel requests cannot over-reserve); the
  operator or an admin approves, then attests exact cash payout against
  a receipt, deducting exactly once; the resident confirms receipt or
  disputes, and a dispute freezes the money until an admin explicitly
  restores the savings (raising the target so the plan invariant holds)
  or confirms completion. No live rail, no silent ledger correction,
  and the resident can never approve or attest their own withdrawal.
- D-2906: payroll and merchant settlement batches settle paid charges
  exactly once (unique charge link across all batches). The collected
  basis is cash due collected plus savings applied; subsidy is a funder
  receivable, never collected basis, and funeral-savings contributions
  are excluded so savings money is never counted twice. A second person
  approves the batch (the creator cannot), payout lines are capped by
  the collected basis, the payee cannot attest their own line, and the
  batch completes only when paid lines exactly consume the basis.
  Cancelling a batch releases its charges and keeps the audit trail.
- D-2907: remainder deletions and gates. Deleted shapes: silent state
  changes with no resident/operator notice; route-inline operator
  ticket/appointment/meter transition SQL (service state machines with
  audit and outbox enqueue replace it); support-only document and
  referral handling; quantity-only stock with no lot/expiry truth for
  lotted items; closed-plan savings with no withdrawal path; ad-hoc
  operator payroll/merchant settlement with no batch, charge link, cap
  or second-person approval; URL-only discovery for invited or
  graduated users. Gates: outbox dedupe/retry/stale-reclaim, palette
  uninvited/loading/invited/graduated visibility, vault scope/expiry/
  revoke/wrong-operator, referral consent/orderable re-check, FEFO
  allocation and exact restore, withdrawal reserve/attest-once/dispute,
  settlement unique-link/cap/second-person/payee-attest refusal, zero
  new plaintext-debt columns, five-locale parity on web and Android.

## Flagged remainder (not built here)

- Live settlement rails (Credit/card/station cash-in) behind
  `le_charges` and settlement batches: the batch, charge-link and
  attestation rows are the seam; activating a live money rail is
  Emile's call with legal/licensing, never a code default.
- Physical/legal/operator activation, deploy and live money: Emile.

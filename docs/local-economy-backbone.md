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

## P1 (this build, D-2485..D-2489)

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

- D-2485: the whole P1 surface ships default ON in code but invite-only
  unseen (`localEconomy` feature, `local_economy` sector). Health,
  utility money and education fees are sensitive and regulated per town;
  graduation is a control-state act per market, not a code change.
- D-2486: orderable-only projection is server-side and total: town
  active/emergency, operator active with verified unexpired credential,
  facility open/emergency, offering active, pharmacy stock on hand and
  unexpired. Nothing seeds a town, facility or price.
- D-2487: money fails closed with no live rail in P1. Charges snapshot
  tariff/price and subsidy at creation. Settlement is exact-amount cash
  attested by the owning operator or an admin with a receipt reference
  (audited, replay-safe), or zero-due subsidy settlement. Credit/card
  settlement joins later behind the same charge rows.
- D-2488: sensitive narrative (ticket detail, appointment reason,
  consent detail) is field-encrypted with the existing `identity`
  keyring purpose bound to the resident; a new purpose would require a
  new DEK in every environment keyring. Registry display names are
  public-by-design directory fields, classified O1 with justification.
- D-2489: the sensitive invite-only route is excluded from growth
  tracking routes on purpose; tracking health/utility use would leak
  exactly what invite-only unseen protects.

## Deletions

- Hardcoded town/service lists for these domains: none are introduced;
  the registry is the only source, and an empty registry renders an
  honest empty state.
- Ad-hoc bill/booking shapes for utility, health, pharmacy and
  education: replaced by the shared primitives above.
- No legacy surface is removed in P1 because none of these domains had
  a live OxSteed surface; P2/P3 deletions are named in their phases.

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
- Growth: route excluded (D-2489); instrumentation check stays green.
- Tenant identity component on every facility surface; RTL logical CSS;
  light/dark theme tokens; 44px touch targets.

## Flagged P2/P3 (not built here)

- P2: housing/construction, agriculture/food system, safety/emergency,
  social/civic. Each composes the P1 primitives and names its deletions.
- P3: elder/disability/funeral, local government/NGO partner portal,
  disaster/offline depth, Android customer/operator parity.
- Settlement rails (Credit/card/station cash-in) behind `le_charges`;
  operator payroll and merchant settlement; notifications/messages
  wiring for ticket and appointment updates; Discover/palette
  projection after control-state graduation; document vault and
  referral/transport primitives; inventory lots beyond pharmacy stock.
- Physical/legal/operator activation, deploy and live money: Emile.

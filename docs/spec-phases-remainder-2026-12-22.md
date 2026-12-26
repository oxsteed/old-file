# Approved-spec phases remainder audit and build (2026-12-22)

Base: `origin/backup` 952a0713c. Quality/long-term prioritized, default
ON, decisions D-2600 to D-2604 (flippable). No merge, deploy, legal
reading, live money, or Emile-domain value in this checkpoint.
Excluded lanes per brief: Verify, Android, promo, Local Economy.

## Spec inventory: built versus remaining

Audited from workspace specs, repo `docs/`, and code at the base.

| Spec | Built at base | Remaining (unblocked unless named) |
| --- | --- | --- |
| Contrast design system | Phase 0 remap + gate, Phase 1 tone tokens, Phase 2 primitives | Phase 3 surface migration (ratchet baseline 6,220 pale occurrences in 372 files), Phase 5 remap removal after Phase 3 |
| Encryption hardening | Phase 1 keyring, Phase 2 slices incl. identity-tax, registry, sweeper, backup/log hardening (D-2507..D-2512) | 5,628 named debt columns: usable-secret hashing, contact blind indexes, address, message 9.1 wiring, JSONB per-surface, uploads; custody/PITR Emile domain |
| Status page | Independent worker, components, incidents, admin (4 of 12 reporting live) | SMS notifications and Haiti/diaspora probe vantages (vendor/cost), remaining component probes, cutover/soak Emile domain |
| Restaurant employee portal | Phases 0-5 checkpoints: ledger, offline punch, schedule/pay slice, execution home, jurisdiction registry | Phase 3 remainder: immutable published versions, swap validation against version, estimate-vs-final diff, tip pool formula, manager ack queue. Built here. Other parked: kiosk identity, projection rebuild, legal hold, franchise policy push |
| Restaurant runner | Phases 0-5 checkpoints incl. independent tier eligibility and actor resolution | Bond money leg, payout reconciliation, fairness audit surface, board roster for independents, per-location opt-in; legal classification Emile domain |
| Logistics + supplier marketplace | Stations/depots, shipments, custody, supplier bulk surfaces in code | Parked by spec: freight ownership, in-house customs, refrigerated fleet, air cargo; customs/insurance partners Emile domain |
| Credit cashback + Stations | Buckets, vesting, stations, QR flow, admin | Station cash-out restriction leg and live-money activation (Emile domain) |
| Pricing system | Registry, public `/pricing`, admin | No named unbuilt phase found at base |
| Writing Assistant | Rules engine five locales, Ollama layer hidden when unavailable, opt-in, admin kill switch | No named unbuilt phase found at base |
| Brand/loading | Real logo everywhere, animated unknown waits, brand gate | Streaming SSR shells, remaining known-layout skeletons, full-variant brand moment |
| Email template system | Branded layout for auth/privacy/security/notification/invoice/calendar/quote | Unify remaining one-off senders (booking, careers, credit notices, digests, support, household, investor, audit, step-up, reports, background-check, guest food, CCPA, consulting) |
| Template business modes | Property manager mode, design-system templates | Mode depth per template family (appointment, field service, care, event, professional) |
| Franchise | Territory system, remainder checkpoint D-2441..D-2446 | Parked Emile calls: royalty currency, handoff linked business, bond currency, agreement amendment |
| Equipment | Remainder D-2452..D-2455 | Relay/Twilio pool Emile domain; slice-C LOWs in other lanes |
| Restaurant inventory | Lot ledger, transfers, HQ rollup, capped-list truth | POS partial-refund restore, in-transit receiving, recipe theoretical-vs-actual |
| Root slug | Typed profile root slugs | Duplicate-slug rename, non-profile entities, `@` handles |
| Verify / Android / promo / Local Economy | Built in their own lanes (Local Economy P1-P3 landed) | Excluded from this build by brief; remainders stay in those lanes |

Chosen remainder: portal Phase 3. It is approved, unblocked, touches
no excluded lane, closes a named parked list in full, and is the
highest-value remainder that fits one checkpoint without live money:
employees and managers both gain proof of the exact published terms,
rate and rules, and pay estimate versus final stops being guesswork.
Contrast Phase 3 and encryption debt are larger programs that need
their own multi-checkpoint lanes; email unification is next-best.

## Long-term system, deletions, gate

- System: `business_staff_shift_versions`, captured by database
  trigger on every publish transition and every later contract-term
  change (edit, cancel, reassign by swap or pickup), so no caller can
  forget to version. Each version freezes terms, fingerprint, hourly
  rate snapshot (store rate, then business wage, unknown stays null),
  currency, jurisdiction code and rule snapshot (jurisdiction params
  plus labor policy). Versions reject UPDATE. Pre-migration published
  shifts get an honestly labeled `backfill` version.
- Acknowledgement binds to the exact version row matching the terms
  acknowledged (`shift_version_id`), employee schedule shows version,
  frozen rate and rules, and managers get a store-scoped
  acknowledgement queue (`GET /schedule/acknowledgements`,
  payroll.manage) with counts and an honest truncated flag.
- Swap approval and coverage/pickup approval validate a published
  shift against its current version and fail closed
  (`shift_version_missing` / `shift_version_stale`) instead of moving
  unversioned terms. Drafts version at publish.
- My pay carries the tip pool formula (pooling on/off, each rule's
  percent, target, weight basis) and an estimate-versus-final line
  diff when a finalized/paid run covers exactly the requested period;
  otherwise an honest reason code, never a cross-period diff.
- Deletes: fingerprint-only acknowledgement evidence with no version
  behind it; manager blindness to who confirmed current terms;
  estimate and final as two screens the employee must reconcile by
  eye; tip-out math the employee cannot see. No legacy surface is
  removed because none of these had one; the deletion is of shape.
- Gate: `server/__tests__/portalScheduleVersions.test.js` (migration
  trigger/immutability/backfill contract, version-bound ack, queue
  scope, swap validation wiring, formula and diff math, five-locale
  keys, UI wiring), existing portal schedule/pay suite, data
  classification registry regeneration, client `build:ci`, growth
  instrumentation check, CI green on the exact head.

## Decisions (flippable)

- D-2600: version capture is a trigger, not caller convention; rate
  and rule snapshots freeze at capture, unknown rate stays null.
- D-2601: acknowledgement binds to a version; manager queue is
  payroll.manage and store-scoped, capped with a truncated flag.
- D-2602: published swap/pickup fails closed on missing/stale
  version; drafts are exempt until publish.
- D-2603: tip pool formula ships in the My pay payload, exact rules,
  no vaguer summary than the math.
- D-2604: estimate-versus-final only for an exact-period finalized
  or paid run; anything else is a named reason, not a diff.

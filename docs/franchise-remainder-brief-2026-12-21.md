# Franchise remainder checkpoint (2026-12-21)

Quality/long-term, default ON. Decisions D-2441..D-2446 are flippable.
Parked and untouched: royalty currency stamping, handoff linked
business, C5 bond currency, agreement amendment shape.

## System
The franchise territory system: `server/controllers/franchiseController.js`
+ `server/routes/franchise.js`, HQ page, operator/applicant pages,
server notification i18n, five client locales (en/es/fr/ht/ar).

## Audit findings (firsthand, base cd50f762c)
- B5 pagination: escalations, remediations, my-remediations,
  corrective actions, action evidence, ops appointments, training
  escalations, expansion notes, handoffs, my-handoffs, handoff
  transfers, contact directory, candidate locations and
  my-applications returned unbounded rows with no honest page meta.
  Admin application list ordered by submitted_at with no id tiebreak
  (page drift) and unescaped ILIKE wildcards in search.
- B7 races: HQ add-location had no duplicate guard and no
  serialization, so a double submit created two locations. Approved
  candidate promotion was a manual retype with no link or idempotency.
- B8 labels: TerritoryOps rendered raw `status`/`agreement_status`
  enums with CSS capitalize, unlocalized.
- B9 PII spread: territory fetchers spread incidental actor emails
  (escalated_by, owner, uploaded_by, booked_by, member, proposer,
  reviewer, author, transfer from/to) to every member viewer, and
  used the email as the display-name fallback.
- A3 capital currency: `available/liquid_capital_cents` had no
  currency. HQ formatted hardcoded USD; the applicant dashboard
  relabeled capital in the agreement currency, which can change.
- A5 notices: HQ add-location and HQ candidate shortlist were silent.
- B6 promotion leg: no candidate -> location promotion path existed.
- Sweep C: `fetchEscalations` referenced undefined `ownUserId`, so
  the escalations list always 500'd.

## Decisions (flippable)
- D-2441 (B5): one list-page contract for territory lists:
  `limit` default 100, clamped 1..200, `offset` >= 0, responses carry
  honest `total`, `limit`, `offset`, `has_more`. SQL LIMIT/OFFSET
  with `COUNT(*) OVER()`; bundle-internal reads stay unbounded.
- D-2442 (B9): incidental actor PII is HQ-only. Member/operator
  payloads keep display names, never actor emails; name fallback is
  no longer the email. Contact directory and opening-team/manager
  contacts stay, they are the operational directory.
- D-2443 (A3): `franchise_applications.capital_currency` stamped at
  intake from a validated explicit code or the program default;
  HQ may correct it with the capital edit. Legacy NULL is never
  guessed: UI shows the plain amount with no currency symbol.
- D-2444 (B6/B7): HQ promotes an approved candidate through one
  endpoint. Candidate and location link both ways, unique index on
  `franchise_locations.candidate_location_id`, candidate row locked,
  second promotion is 409 naming the existing location. Manual
  add-location serializes on the application row and refuses a
  same name+city duplicate with 409.
- D-2445 (A5): `franchise_location_added` and
  `franchise_candidate_promoted` notices to the operator in five
  locales; HQ shortlist joins the candidate-decided notice.
- D-2446 (B8/C): localized status/agreement labels on TerritoryOps;
  escalations ReferenceError fixed; admin list tiebreak + escaped
  search wildcards.

## Deletions
- Unbounded territory list responses and their length-as-total.
- Actor-email spread and email-as-name fallback in member payloads.
- Hardcoded-USD capital formatting in HQ and agreement-currency
  relabeling on the applicant dashboard.
- Manual retype promotion of approved candidates.
- Raw enum labels on TerritoryOps.

## Gate
Targeted DB test `franchiseRemainder.db.test.js` (pagination meta,
PII strip vs HQ, capital currency stamp/no-relabel, promotion
idempotency + duplicate location 409, notices catalog/i18n sync via
existing suites), client i18n verify, growth instrumentation check
for new interactive elements. No full suite, no shared-DB parallel
runs in this checkpoint; CI on the PR is the full gate.

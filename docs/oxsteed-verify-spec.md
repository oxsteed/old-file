# OxSteed Verify: Identity Layer and Verification Service Spec

Date: 2026-12-15
Status: APPROVED by Emile 2026-12-15 22:25 EST ("Approve"), including
section 16 OxSteed ID and wallet pass added same evening. Open decisions
in section 14 carry recommendations. Nothing built yet.
Priority: Quality and long-term stability over speed.
Sequencing: after the Credit wiring batch lands. Decision numbers allocate
from the live tail at build time; this spec allocates none.

## 1. The system in one paragraph

OxSteed Verify is the identity rail for OxSteed first and a verification
service for Haiti second, on the same infrastructure. It answers trust
questions as events: is this document real, is this a live person, do they
match, is this one unique person, what identity tier have they reached. It
never sells biometric data, never builds a searchable face gallery, never
retains fingerprints. Face deduplication uses encrypted embeddings with
deletion rights. Users hold signed verifiable credentials they can present
offline by QR. External customers (banks, microfinance, telecoms, fintechs,
aid organizations, employers, government programs) buy verification events
per check with user consent per use, the way Didit sells checks, with Haiti
advantages Didit cannot copy: local documents, assisted Creole enrollment
at OxSteed Stations, low-bandwidth and offline flows, diaspora bridge.

Marketing line: "Prove who you are, anywhere in Haiti, even offline."

## 2. Principles (non-negotiable, written into policy before first enrollment)

1. Verification events, never data sale. Customers receive verdicts and
   tier answers, never faces, embeddings, document images, or templates.
2. No searchable face gallery. The system can answer "has this face
   enrolled before, yes or no" for deduplication inside a named purpose.
   It cannot answer "who is this face" for a photo supplied outside an
   enrollment or recovery flow the person consented to.
3. Fingerprints never retained server-side. Device biometrics unlock
   passkeys on the user's own phone (WebAuthn). Nothing else.
4. Template only, raw images deleted on a short clock. Face embeddings
   encrypted at rest with per-tenant keys, access logged, deletable on
   revocation and account closure.
5. Consent is separate, explicit, in the user's language, with Creole
   voice explanation, and revocable. A non-biometric path always exists
   at lower limits. Face raises limits; absence of face never locks a
   person out of basic cash-in.
6. Children excluded. No enrollment under 18, no exceptions.
7. Independence over speed. Build the stack in-house where possible;
   license models only where building is genuinely impossible. Never a
   permanent reseller of Didit or any vendor. Vendor use, if any, is a
   bridge with an exit plan and retention set to delete-with-session.
8. Money and identity fail closed. Uncertain match means step-up or
   refusal with an explained path, never a guess.

## 3. Identity tiers (mapped to BRH)

- Tier 0 Provisional: phone plus PIN, created at station or webpage.
  Simplified due diligence ceiling per BRH Circular 121: HTG 15,000 per
  month equivalent across currencies, full identification above it.
  Cash-in allowed, cash-out capped, no credit products.
- Tier 1 Verified person: face deduplication passed (one unique person),
  liveness confirmed, consent recorded. Higher limits, savings circles,
  station customer step-up satisfied with face plus PIN.
- Tier 2 Documented: government document verified and matched to face
  (Haitian national ID, passport, voter card, birth certificate plus
  supporting evidence where primary ID is absent). Full limits, eligible
  for credit history, Invest invite path, business ownership.
- Tier 3 Agent and merchant: Tier 2 plus station or business verification,
  bond, training, periodic re-verification. Required for station
  operators and master agents.
- Tier is a credential claim, not a label in one table. Every tier change
  is a signed event with evidence references, actor, and timestamp.

## 4. Enrollment flows

### 4.1 Self-serve (app and webpage)
Data-light pages for weak 3G, retry-safe with idempotency, visible pending
state. Document capture with quality guidance in Creole voice and icons,
selfie liveness (passive first, active challenge on risk), consent step
before first face capture with recorded evidence. Works on cheap Android
cameras in poor light; failure guidance is specific, never a bare error.

### 4.2 Assisted at OxSteed Stations
Agent-assisted enrollment: agent starts session, customer confirms on
their own step with PIN, agent never handles PIN and never decides a
match manually. Creole voice prompts, large type, spoken summary before
confirming. Solar charging while enrolling. Agent earns a per-enrollment
fee only on successful unique enrollment, clawed back on proven fraud,
so agents are paid for real people, not volume.

### 4.3 Diaspora bridge
A sender abroad can sponsor verification for family in Haiti: pay the
check, recipient completes at a station or on their phone, sender sees
tier reached, never documents or face. Same flow serves aid organizations
enrolling beneficiaries.

### 4.4 Recovery
Lost phone, lost SIM, no documents: face match plus PIN, or face match
plus trusted-person confirmation designated in advance, or in-person
identity check at a certified station under admin procedure. Recovery
never relies on agent code alone and never on SMS alone. Displacement
is a designed case, not an exception.

## 5. Matching and deduplication

- Face embedding generated at enrollment and at step-up checks.
  Deduplication compares new embedding against enrolled embeddings inside
  the same purpose scope; result is duplicate yes or no with a review
  queue for borderline scores, never a candidate gallery shown to staff.
- Accuracy bar: NIST-grade evaluation on representative data including
  dark skin tones, older users, low-end camera images, poor lighting.
  False non-match at cash-out is a person denied their own money in
  public; thresholds and fallback paths are tuned for that cost, with
  step-up (PIN, trusted person, station procedure) instead of hard denial.
- Liveness and anti-spoof: printed photo, screen replay, mask, injected
  video defenses; risk-based active challenges; device and network
  signals as supporting evidence only.
- Embeddings encrypted, per-tenant keys, access logged, retention tied
  to account life plus legal minimum, deletion on revocation or closure
  with a deletion receipt.

## 6. Verifiable credentials (user-held, offline)

- On tier attainment, OxSteed issues a signed credential to the user's
  phone wallet and optionally a printed card with QR: identity tier,
  name as verified, station agent status, business ownership claims.
  Selective disclosure: prove tier without revealing document numbers.
- Verification offline: any station, merchant, or partner scans QR and
  checks signature and expiry without network. Revocation list syncs
  when connectivity returns; short credential lifetimes bound the risk.
- Credential loss is recoverable through section 4.4; old credential
  revoked on reissue.
- This is the connectivity value: trust that works in a blackout, at a
  market stall, on a moto taxi, with no data plan.

## 7. OxSteed Verify as a service (external customers)

- Products, priced per event:
  1. Document check: authenticity and data extraction for Haitian and
     diaspora documents.
  2. Liveness and face match: selfie to document, or selfie to enrolled
     embedding with consent.
  3. Deduplication check: has this person enrolled in your program
     before, yes or no, scoped per customer tenant so one customer's
     enrollments never leak into another's answers.
  4. Tier attestation: user presents credential or consents in flow,
     customer receives tier and claim answers only.
  5. Assisted enrollment network: customer sends people to OxSteed
     Stations for Creole assisted enrollment; per successful unique
     enrollment pricing.
- Integration: API plus hosted flow plus station referral codes. Webhooks
  for decisions. Sandbox with synthetic identities. Per-tenant keys,
  retention windows, and consent templates.
- Pricing proposal: per completed check, Haiti-local pricing in HTG and
  USD, volume tiers, aid and government program pricing separate.
  Benchmark: Didit public full check $0.33; our assisted and deduplication
  products price above self-serve document checks because the network is
  the product.
- Customer contract terms are product features: no data sale, no gallery
  search, deletion and erasure endpoints, audit logs, breach notification,
  data residency stated plainly.
- Sales sequence: prove on OxSteed users first, publish completion and
  accuracy rates, then banks and microfinance, aid deduplication,
  telecom SIM registration, government programs last and only under the
  principles in section 2.

## 8. Fraud and abuse defenses

- Duplicate farming across provisional accounts: deduplication at Tier 1,
  velocity and device signals, station enrollment fee clawback.
- Agent collusion: mystery enrollments, enrollment pattern analytics per
  station, bond covers proven losses, suspension for enrolling without
  the person present.
- Synthetic and stolen identity: document checks, liveness, cross-checks
  against tier evidence, review queue with explained outcomes and appeal.
- Account takeover: recovery step-ups, notifications on every identity
  event, one-tap freeze, PIN lockouts that persist.
- Insider risk: no staff access to raw images after deletion window,
  embedding access logged and alarmed, dual control for any export,
  export of embeddings prohibited by policy and by tooling.

## 9. Privacy, law, and governance

- Haiti: BRH Circular 121 tier mapping; CONATEL where connectivity or SIM
  registration touches telecom rules; Haitian law counsel before external
  launch.
- Diaspora exposure: Illinois BIPA, Texas CUBI, Colorado, GDPR for users
  in those jurisdictions. Biometric consent step with recorded release
  where those laws reach, retention schedule published, deletion honored.
- Public biometric policy before first enrollment: what is collected,
  why, where it lives, how long, how to revoke and delete, no sale ever.
  Creole, French, English, Spanish, Arabic versions.
- Data residency: stated per deployment; Haiti data residency option as
  infrastructure allows; encryption keys under OxSteed control.
- Government requests: written policy, legal review, user notification
  where lawful, and an architecture that cannot hand over a searchable
  gallery because none exists.
- Children, coercion, and consent quality are audit items, not copy.

## 10. Surfaces

- User: identity center in wallet (tier, credential, consent receipts,
  verification history, revoke and delete), enrollment flows, recovery.
- Station agent: assisted enrollment mode, credential scan and offline
  verify, enrollment earnings.
- Business: credential verification at counter, tier-gated features.
- Admin: review queue (verdicts and scores, never raw gallery), tier
  management, tenant management for Verify customers, accuracy and
  completion dashboards, kill switches per product.
- Developer: Verify API docs, sandbox, webhook testing, status page.
- Five locales, light and dark, mobile first, data-light, Creole voice
  assisted mode, icon navigation, amounts and outcomes spoken before
  confirming.

## 11. Admin config without deploy

Tier limits per currency, deduplication thresholds with review band,
retention windows, enrollment fees, per-tenant pricing and rate limits,
kill switches per product (enrollment, deduplication, external API)
shipping ON per standing order with the consequence named, country
availability following the admin country block.

## 12. Metrics

Enrollment completion rate by flow and device class, deduplication hit
rate, false match and false non-match rates by demographic slice,
recovery success rate, station enrollment quality, verification revenue
per tenant, consent revocation rate, time to delete on request.

## 13. Build sequence (one build, default ON, checkpoints)

1. Identity core: tiers, consent receipts, embedding store encrypted,
   deduplication, deletion, audit log.
2. Enrollment flows self-serve and station assisted, recovery.
3. Credentials issue, offline verify, revocation.
4. OxSteed integration: station step-up, provisional graduation, wallet
   identity center, admin review.
5. Verify service: tenants, API, hosted flow, pricing, sandbox, docs.
6. Hardening: accuracy evaluation, anti-spoof red team, privacy audit,
   public policy publication.

Parked honestly until named: fingerprint anything, gallery search,
emotion or demographic inference, national registry ambitions, government
civil registry integration.

## 14. Open decisions for Emile, with recommendations

1. Build matching in-house versus license a model as bridge.
   Recommendation: license only the embedding model if accuracy demands,
   own enrollment, deduplication, credentials, and data. Exit plan dated.
2. Didit role during build.
   Recommendation: keep Didit for control-state document checks with
   retention set to shortest window and template delete-with-session,
   replace with Verify when accuracy parity is proven on Haitian documents.
3. Embedding retention period.
   Recommendation: life of account plus legal minimum, deletion on
   revocation or closure, receipt issued.
4. External launch order.
   Recommendation: OxSteed users, then aid deduplication and microfinance,
   banks, telecom, government last.
5. Pricing.
   Recommendation: per completed check, HTG and USD, assisted enrollment
   priced as network product above self-serve checks.
6. Printed credential card.
   Recommendation: yes, station-printed QR card, because phones are
   shared, lost, and uncharged; card plus PIN, revocable.
7. Government partnership posture.
   Recommendation: sell verification events under section 2 principles,
   never registry access, never gallery search, written into contract.
8. Data residency.
   Recommendation: state it plainly, Haiti residency when infrastructure
   allows, keys under OxSteed control from day one.

## 15. What this is not

Not a national biometric registry. Not a fingerprint database. Not a
surveillance product. Not data for sale. The asset is the trusted identity
rail and the station network that enrolls real people in Creole, offline
when needed, with consent they can revoke. Rails earn on every
transaction and compound with scale; databases of faces leak once and end
the company.

## 16. OxSteed ID and wallet pass (added 2026-12-15, Emile approved)

### 16.1 The number
- One durable OxSteed ID per person, assigned at first enrollment at any
  tier, never recycled, never changed when phone, SIM, address, or tier
  changes. Businesses, restaurants, helpers, stations, and savings
  circles receive IDs in the same system as linked entities with separate
  credentials.
- Format designed to be spoken in Creole over a bad connection and typed
  on a cheap phone: grouped digits with a check digit so typos fail
  immediately, no ambiguous characters, entity type encoded in a prefix
  that survives being read aloud.
- The ID proves continuity; the credential proves current tier and
  claims. Tier climbs do not change the number.
- Plainly not a government ID. Card, pass, and app state that OxSteed ID
  is not Haitian national ID, passport, or voter card. Its authority is
  the network that accepts it.

### 16.2 Wallet pass (Apple Wallet and Google Wallet)
- Signed pass showing name, photo only with consent, OxSteed ID number,
  identity tier, and QR credential. Push updates on tier change, agent
  status grant, suspension, or revocation; expiry enforced by the wallet.
- No app install needed to carry the credential; lock-screen access at a
  counter; works beside payment cards and boarding passes.
- Scan does real work: pay this person, verify tier offline, open their
  business, join their savings circle, confirm station agent status.
- Auto-swap: one scan exchanges OxSteed IDs and contact, optionally
  starts chat or payment, with consent on both sides.
- Business, restaurant, helper, and station passes in the same system:
  ordering QR, booking link with verified badge, cash-in and cash-out
  availability, each revocable and updatable.
- Pass issuance and update signing keys under OxSteed control; pass
  contents minimized, no document numbers, no biometric data in the pass.

### 16.3 Printed card
- Station-printed card with same QR and number for shared phones, dead
  batteries, and no-smartphone users. Card plus PIN, revocable,
  reissuable at any station after recovery checks. Print cost and
  replacement policy in admin config; first card free at enrollment is
  the recommended default, flippable.
- Card design: photo optional with consent, name, ID number large,
  tier mark, QR, Creole and French text, plain statement that it is not
  government identification, lost-card instructions with station finder
  guidance.

### 16.4 Recovery anchor
- OxSteed ID plus face match plus PIN at any station restores account
  after phone loss, SIM loss, or displacement. Trusted-person
  confirmation designated in advance as alternative factor. Old
  credential and pass revoked on reissue.

### 16.5 Acceptance network
- Every station, merchant, and Verify tenant can scan and verify offline
  by signature and expiry, online for revocation and tier freshness.
  Acceptance is the product: each new acceptor raises the value of every
  issued ID, and each issued ID raises the value of accepting.

## 17. Decisions approved 2026-12-15 22:26 EST
Emile "Approve all" on the listed recommendations: license embedding
model only with dated exit; Didit bridge shortest retention
delete-with-session, replace at Haitian document parity; embedding
account life plus legal minimum with deletion receipt; launch order own
users, aid and microfinance, banks, telecom, government last; per-check
pricing with assisted premium; printed QR card yes first free;
government events never registry or gallery in contract; residency
plain, Haiti when possible, keys OxSteed day one.

## 18. Hardening addendum (PR #1048 review, D-2271)

Face evidence is accepted only with a trusted adapter attestation:
HMAC-signed by the licensed model integration, binding purpose,
subject, model, liveness verdict, and the exact embedding hash,
with a short expiry and a single-use nonce. No adapter secret or
model allowlist configured means face enrollment, face match,
tenant dedup, and recovery face evidence fail closed; a
self-asserted embedding and liveness flag mint nothing. Operator
values: VERIFY_FACE_ADAPTER_SECRET (32+ characters, shared only
with the adapter) and VERIFY_FACE_ADAPTER_MODELS
("model-id:dimensions,...").

Replacing an established template requires a match against the old
template plus fresh step-up, and revokes live credentials; without
a match the old template stands. Borderline and duplicate
enrollments store a pending template only; review approval
promotes it, rejection deletes only the pending row. Dedup scans
serialize on a scope lock, compare only the same model and
dimension, and treat incomparable templates as review, never
clear. Tenant dedup is populated by tenant dedup enrollment
(hashed subject reference, tenant-attested consent reference) into
the tenant scope the check scans.

Tier attestation consent is per use: one grant naming one tenant
answers one attestation inside its expiry and is then consumed.
Unknown ID, inactive identity, and missing consent answer the
same not_attested verdict. Idempotent replay returns the stored
verdict, tier, and price; the same key with a different request is
a conflict. Recovery requests answer identically whether or not
the OxSteed ID is real, record the method evidence (face match
plus PIN, face match plus designated trusted person, or station
procedure with station and note), and approval rebinds the
identity to the requester and revokes live credentials. Tier 2
requires document-check consent, an active template, and a fresh
provider verdict with a session reference; legacy verified flags
are not evidence. Tier 3 requires recorded station or business
evidence with bond and training attested, decided with a note.
Credential claims carry OxSteed ID, tier, and entity only; the
self-asserted display name is not a claim until a verified-name
source exists, and a credential whose tier claim went stale after
a downgrade verifies as tier_downgraded online.

## 19. Review fix round 2 addendum (PR #1048 head 78d180c9e, D-2272)

The Tier 3 request route carries the caller's evidence to the
service, pinned by a route test; enrollment-session and
consent-revoke routes carry tenantId. The admin review queue shows
the deciding admin the evidence under validation. Dedup approval
rescans the pending template against the active scope and refuses
an unnoted escalation to duplicate. Tenant dedup replay answers
from the stored event before adapter attestation, and the enroll
fingerprint binds the consent reference. Dedup enrollment requires
the dedup_enroll scope. The recovery form collects the PIN, states
where face evidence is recorded, and trusted-person decisions carry
their own credential fields. Station-procedure recovery approval
must come from the operator of the station that ran it.

## 20. Review fix round 3 addendum (PR #1048 head 1158e62b5, D-2273)

Station-procedure recovery is decided by the operator who ran it,
and that operator is usually not an admin: an authenticated station
owner with fresh step-up discovers the pending request by the
OxSteed ID presented in person (no browsable queue, masked
requester email) and approves or rejects it for a station they
operate. Citing another operator's station refuses; an admin who
does not operate the station cannot approve a station procedure but
can still reject; the requester never approves their own recovery.
The admin review surface renders the dedup scan shape, unreadable
templates fail closed 503 including at rescan, and the recovery
form states plainly that it cannot record face evidence.

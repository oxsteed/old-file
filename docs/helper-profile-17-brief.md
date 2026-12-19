# Helper profile 17 (approved 2026-12-14) — build brief

Long-term system: one identity/routing system (slug history + reserved route
words + old-slug resolution forever, ready for root slugs) and one page-honesty
layer for the profile editor (saved-state completeness, explicit clearing,
no invented defaults, evidence-backed badges, per-helper currency/country).
Default ON, no flag. Five locales for new strings.

Deletes: COALESCE-preserve clearing traps on core/services, invented radius 10
and Mon-Fri 9-5 defaults, Imgur gallery hint, dead background-check flag read
(users pair is truth, synced to helper_profiles), `-official` slug suggestion,
self-marked "Popular" label (now Featured), unqualified Licensed/Insured badge
copy (now self-reported), saveable blank editor on load failure.

Gate: server tests `helperProfile17.test.js` (slug reserved/history rules,
clearing/validation helpers, currency/country), client smoke for sticky
qualifications + load-failure state, full server suite + client build:ci,
growth instrumentation check, i18n verify, data-classification registry.

Decisions (flippable): D-2329 currency per-helper (country-derived default);
D-2330 Featured rename; D-2331 licensed/insured self-reported until evidence
review, unlisted blocks new bids, reviews hideable; D-2332 pricing-mode UI
(contact/flat) kept, slug history before root slugs.

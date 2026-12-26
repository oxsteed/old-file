# OxSteed Writing Assistant

One shared writing system for every surface where people write:
Messages, listings, menus, support, Learn, profiles and jobs.

## Long-term system, deletions, gate

- System: `server/services/writingAssistant.js` (rules engine for
  en/es/fr/ht/ar: spelling, grammar, punctuation, capitalization, plus
  style-guide terms; Ollama rewrite/tone/clarity/translation),
  `server/services/writingAssistantStore.js` (opt-in, style guides,
  count-only usage, admin kill switch), `server/routes/writingAssistant.js`
  (`/api/writing-assistant`, `/api/admin/writing-assistant`), and one
  client control, `client/src/components/writing/WritingAssistant.jsx`,
  mounted by each surface with value, onChange and a surface key.
- Deletes: the need for per-surface copy help. No surface implements
  its own checking, AI call, opt-in or entitlement logic; new surfaces
  mount the shared component instead of adding another helper.
- Gates: `server/__tests__/writingAssistant.test.js` (rules in five
  locales, Ollama refusal when unavailable, entitlement, privacy
  contract, route/migration contracts) and
  `client/scripts/writingAssistant.test.mjs` in `build:ci` (all seven
  surfaces use the shared component, honesty rules, five-locale key
  parity, admin route/nav/SPA allowlist). Growth instrumentation
  registries cover the new controls.

## Product rules

- Basic checking is free for every signed-in user.
- Style guides (preferred terms) are Pro/business only, enforced on
  the server (`style_guide_pro_required`); the editor renders only
  for entitled accounts and there is no dead upsell button.
- Privacy opt-in first: no text leaves the field until the user turns
  writing help on. Checked and rewritten text is processed in memory,
  never stored, never logged, and never used for training. Usage rows
  hold counts and surface/action/locale keys only, so the admin page
  (`/admin/writing-assistant`, manage_operations) can show aggregates
  and the kill switch but never user text.
- AI honesty: rewrite, tone, clarity and translation run only on the
  self-hosted Ollama server through `localAiChat`, and only while
  availability is verified (`aiSupport` capability plus status). When
  Ollama is down the AI actions are hidden and the API refuses with
  `ai_unavailable`; the free rules check keeps working.
- Guests see nothing (status requires sign-in), and an admin kill
  switch turns the whole surface off server-side.

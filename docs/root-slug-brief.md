# Root slug checkpoint (2026-12-19)

Emile approved root slug by exact name 2026-12-19 (fresh worktree
`~/workspace/.fix-worktrees/root-slug-2026-12-19`, ordinary repo work, no
deploy). Long-term stability and quality prioritized over speed.
Decisions D-2361..D-2364.

## Long-term system

One identity/routing system for public profiles: a claimed slug's canonical
URL is the root `/:slug` for helpers and businesses alike, resolved by one
server resolver (`server/services/profileSlugResolver.js`) over current
slugs plus `profile_slug_history`. Every legacy typed URL (`/h/:slug`,
`/helpers/:slug`, `/helpers/public/:id`, `/b/:slug`, `/business/:id`,
`/businesses/public/:id`, id URLs) redirects forever (301 in the prerender
shell, replace-navigation in the SPA) to the canonical root slug; a replaced
slug redirects forever to the profile's current slug. Reserved words cover
every static top-level App route segment, gated by test against App.jsx, so
the root namespace can never shadow an app route.

## What it deletes

- Split canonical namespaces (`/h/` vs `/b/` vs `/helpers/<slug>`) as the
  canonical form; they remain only as forever-redirect aliases.
- Cross-type slug collisions for new claims: availability and claim check
  both profile tables and both histories, serialized per slug with a
  transaction advisory lock, so a new root slug is never ambiguous.
- Business old-slug 404s: business history now resolves like helper history.
- Typed-prefix slug-field UI (`host/h/...`, `host/b/...`); the field shows
  the root link.

## Ambiguity (pre-existing duplicates)

Helper and business slugs were separate namespaces, so the same slug may
already exist on both. The root resolver never guesses: `/:slug` renders a
localized chooser linking each profile's typed canonical path, and typed
URLs for an ambiguous slug keep rendering their own profile instead of
redirecting into the chooser. New claims cannot create new ambiguity.

## Gate

`server/__tests__/rootSlug.test.js` (resolver current/history/ambiguous/
reserved/visibility, cross-type claim guard, reserved-covers-App-routes,
canonical emitters, prerender redirect wiring) plus updated
`profileSlugs.test.js` / `sitemap.test.js`, full server suite, client
`build:ci`, growth instrumentation check, i18n verify (five locales for the
chooser, not-found, and slug-field strings).

## Parked remainder (honest scope)

Renaming an already-ambiguous duplicate slug (owner action under the normal
30-day cooldown), root slugs for non-profile entities (restaurants keep
`/restaurants/r/:id`), and username-style `@` handles. Page-visibility
hiding stays on the typed profile routes: `/:slug` is excluded from the
hideable registry because a `/:param` exact rule would match every
top-level page.

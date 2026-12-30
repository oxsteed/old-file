# Practice account sandbox decisions

Decisions for the practice-account sandbox. IDs continue after the repository
and planning scope's existing decisions through D-2479.

## D-2480 — Keep practice in a separate deployment boundary

Run the same application code as a separately configured practice deployment.
It gets a separate Postgres database, Redis, object-storage bucket, and JWT
secret. The practice runtime never receives production database, Redis, bucket,
or live-provider credentials. No practice marker is added to production user or
listing rows.

**Status:** accepted from Emile's scope. Coolify configuration is prepared in
the repository; deployment remains a manual operator action.

## D-2481 — Give each linked account a private practice world

Create one opaque world ID for each linked production account. Apply row-level
security only in the practice database. The server derives the world ID from a
signed practice access token and sets it transaction-locally; requests cannot
choose a world through a URL, query parameter, or header. Rows created without
a world context are refused. Shared reference rows are read-only.

**Status:** accepted from Emile's scope.

## D-2482 — Use a short-lived, single-use server-to-server handoff

Production creates a cryptographically random handoff code, stores only its
SHA-256 hash, and binds it to the signed-in user and configured practice host.
The code expires after 60 seconds and can be redeemed once by the practice
server using a separate shared secret. It travels in the URL fragment, not the
document request query, so it is not sent to the edge with the initial page
request. The exchange returns only an opaque link ID, display name, language,
and country. Passwords, email, phone, payment methods, documents, and
verification results do not cross the boundary.

**Status:** accepted from Emile's scope.

## D-2483 — Keep practice identities and capabilities inside the practice DB

Create synthetic practice identities for customer and helper first, then
business and restaurant owner, with restaurant staff memberships, followed by
the remaining non-admin personas. Never create admin, super-admin, employee, or
support-agent personas. Practice grants and simulated verification never flow
back to production.

**Status:** accepted from Emile's scope.

## D-2484 — Keep side effects in the practice environment

The reconciled practice deployment uses only internal simulated checkout.
No Stripe credentials, including test keys or webhook secrets, are admitted.
External test-mode support is deferred until separately isolated and verified. Email and SMS go to a practice capture inbox, push delivery is
suppressed, outside webhooks and integrations are recorded without network
delivery, and identity/background checks are simulated. Per-user SMTP and
outside integration credentials are rejected. Uploads use the separate practice
bucket and keep malware and CSAM scanning enabled. Growth collection is off.

**Status:** accepted from Emile's scope.

## D-2485 — Reset by retiring the old world; expire only inactive worlds

Manual reset creates a fresh world and retires the previous one. Active worlds
are not reset automatically. A scheduled cleanup removes worlds unused for 60
days and their practice uploads. Purge must preserve Credit's append-only
history; the implementation must record the exact treatment of immutable
practice ledger rows before claiming physical erasure.

**Status:** accepted; database purge and world-prefixed upload cleanup are
implemented. Physical deletion remains pending an isolated deployment test.

## D-2486 — Run practice on the current Coolify host with resource limits

Use separate containers on the existing Coolify host, with CPU and memory
limits, independent volumes and health checks. Do not deploy as part of this
change. Document the required secrets, service wiring, migration order, and
operator steps for Emile.

**Status:** accepted from Emile's scope. Deployment is not authorized.

## D-2487 — Web first; keep every web persona within the same isolation model

Deliver the browser experience for all approved practice personas. Native
mobile practice remains later work. Do not expose licensing gaps in practice
flows; screens should behave as the product normally behaves.

**Status:** accepted from Emile's scope.

## D-2488 — Require restrictive policies and a privileged migration owner

Install one restrictive read/write/delete policy per table in addition to a
permissive base policy. A later permissive application policy therefore cannot
OR around the practice world boundary. The application role is separate,
non-owner, and has no row-security bypass. The migration role must have
`SUPERUSER` or `BYPASSRLS` so the security-definer foreign-key trigger can
inspect parent rows hidden by RLS. The app verifies this setup before serving
traffic.

**Status:** accepted; enforced during migration and startup.

## D-2489 — Purge retired worlds in one checked transaction

Active Credit journals remain append-only. Reset, account erasure, and the
60-day expiry mark a world retired. The isolated practice migration role
deletes that world's rows in one retryable database transaction. World-prefixed
uploads are deleted before the database commit; object deletion is idempotent.
A storage failure rolls the database transaction back. If the database fails
after object deletion, the retired rows remain and the next cleanup pass
retries the database purge. Cleanup temporarily disables triggers only after
verifying that none were already disabled, then restores ordinary, always,
and replica trigger modes.

**Status:** accepted; implementation added. Physical deletion is pending a
practice deployment and isolated database acceptance.

## D-2490 — Use server-verified simulated checkout when Stripe is absent

Practice has no Stripe keys. Checkout can complete through a practice-only
server confirmation that verifies the user's order and its stored transaction
before recording a simulated success. Browser input alone cannot mark an
order paid.

**Status:** accepted; marketplace cart checkout has a localized simulate
payment action. Other provider-backed screens use the scoped simulator where supported; unsupported or unknown operations fail closed until a reviewed integration is available.

## D-2491 — Run background work with trusted system context

Practice workers may process rows across private worlds as trusted server
code. Each worker callback receives a transaction-local system context, while
HTTP requests continue to derive one world from the signed session. Practice
email and SMS capture resolves a recipient back to its private world before
writing to that world's inbox; outside delivery remains disabled.

**Status:** accepted; worker context and inbox routing added.

## D-2492 — Migrate with a one-shot owner service

The practice deployment runs the complete repository migration chain in a
one-shot service with the practice migration-owner connection. The long-running
web and worker process uses only the non-owner app role and verifies the
prepared schema before starting.

**Status:** accepted; represented in `docker-compose.practice.yml` and the
practice deployment runbook.

## D-2493 — Keep malware and CSAM screening active for uploads

Practice uploads keep ClamAV malware scanning and public media safety checks.
The practice stack uses a dedicated Cloudflare media hostname and one
practice-only certified CSAM hash-screening credential (Thorn, PhotoDNA, or
Google CSAI). The scanner receives the stored file's SHA-256 digest; raw
uploads remain in the practice bucket. Startup refuses the stack if this
screening is missing or not configured in certified vendor mode.

**Status:** accepted; startup guards and deployment variables added. Emile
must provide a separate practice scanner credential and media hostname before
deployment.

## D-2494 — Encrypt linked profile and captured message content

The production-to-practice handoff returns only display name, language, and
country. The display name is encrypted in the practice database. Captured
email and SMS addresses, subjects, bodies, and context are encrypted with the
message UUID as the envelope binding ID. Practice persona and notification
channel labels remain closed operational enums. Deletion retry details store a
fixed failure code only.

**Status:** implemented; encryption round-trip and registry verification are
included in the local checks. Isolated database acceptance remains pending.

## D-2495 — Disable caching for private practice responses

Every authenticated practice-world response is marked `private, no-store` so
browser, CDN, and reverse-proxy caches cannot reuse private-world results.
Directory cache keys also include the practice world ID.

**Status:** implemented; focused response-cache checks are included in local
verification. Live proxy acceptance remains pending.

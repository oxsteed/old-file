# Practice sandbox: independent mounted acceptance gate

**Source-only; not a deployment or passed native/browser test.** Candidate
parent: 0f682caa7af3c9ec797e21d54b455301e78c0152. Preserve original PR #1252
and frozen candidates. The fixture must run on a new isolated disposable
Linux CI runner with no mounted production files, secrets, Docker socket,
SSH agent, live services, provider account, or actual practice enrollment.
Never run this on the OxSteed production host, Mac, or cloud-primary VM.
No fallback from an unavailable namespace or scanner is allowed.

## Requirements and exact commands

Provision the fresh Linux runner with Node 22, existing checkout dependencies,
built client/server artifacts, Chrome/Chromium with sandbox support, PostgreSQL
**16** + required extensions (same PostGIS release as practice compose), Redis,
ClamAV with previously downloaded synthetic-test scanner database, OpenSSL,
iproute2 and util-linux before isolating. Reserve sufficient disk/RAM for the
full chain. Use the exact candidate's migration history, not a production
dump, and do not reuse a database or any host service. Fixture tooling does not
install packages or download data.

The namespace wrapper is executable and fails closed if Linux, root or the
kernel namespace/mount features are absent. Run as root only on the disposable
runner, specify an existing **non-root unprivileged fixture user** and its
group (e.g. UID/GID 1001; do not assume these on another system).
The wrapper drops root, groups and capabilities before launching the provided
local fixture provisioner. All services must be launched in its namespace
as its descendants, not by host Docker, systemd or remote APIs.

```sh
sudo ./scripts/run-practice-acceptance-no-egress.sh --run-disposable \
  --uid 1001 --gid 1001 -- /absolute/path/to/local-fixture-provisioner
```

The wrapper uses a fresh network + PID + mount namespace, only loopback, no
default IP route, no external DNS, private `/run`, cleared inherited env and
kernel connect denial on both reserved IPv4 and IPv6 addresses. The local
provisioner is **runner-owned and not bundled**: use local binaries/services
and synthetic fixture environment as specified below. Its exit status is the
wrapper result; don't claim the gate passes if provisioning/browser fails.
The wrapper is an egress harness, not a general filesystem sandbox. The runner
must itself be disposable and free of actual customer data/credentials.

### Local provisioner contract

1. Create files only below `$PRACTICE_DISPOSABLE_ROOT` (wrapper-owned 0700
   temporary directory) and inherit `PRACTICE_NO_EGRESS_NET` from the wrapper.
   Generate a new `PRACTICE_NATIVE_MARKER=fixture-<32 lowercase hex>` and
   `PRACTICE_HANDOFF_SECRET=fixture-<64 lowercase hex>`; all other fixture
   credentials and keys must be newly generated, never copied. No real APIs.
2. Start PG16 using a dedicated fresh data directory; bind to loopback
   port 5432 and create exactly `practice_acceptance`, with the owner login
   `practice_fixture_owner` (temporary isolated migration superuser),
   non-superuser app `practice_fixture_app`, and valid synthetic login
   `practice_fixture_standard_probe` solely for proving **database** denial.
   Configure SCRAM passwords and require peer fixture access only. Set the
   database comment exactly `oxsteed-disposable-practice:<marker>`. Revoke
   PUBLIC and ordinary probe CONNECT and grant app CONNECT before app startup.

   SQL on that new disposable service only, as fixture owner:
   ```sql
   REVOKE CONNECT ON DATABASE practice_acceptance FROM PUBLIC;
   REVOKE CONNECT ON DATABASE practice_acceptance FROM practice_fixture_standard_probe;
   GRANT CONNECT ON DATABASE practice_acceptance TO practice_fixture_app;
   ```

   Do not pass these role/ACL adjustments off as an existing production
   guarantee. Current bootstrap grants app CONNECT but does **not** itself
   explicitly revoke PUBLIC CONNECT; a deployment must prove this separately.
3. Configure three explicit synthetic fixture-only DSNs:
   `PRACTICE_NATIVE_OWNER_URL=postgresql://practice_fixture_owner:<generated>@practice-db:5432/practice_acceptance`,
   `PRACTICE_NATIVE_APP_URL=postgresql://practice_fixture_app:<generated>@practice-db:5432/practice_acceptance`,
   `PRACTICE_NATIVE_STANDARD_PROBE_URL=postgresql://practice_fixture_standard_probe:<generated>@practice-db:5432/practice_acceptance`.
   These are example formats, not actual secrets. Export
   `PRACTICE_NATIVE_DISPOSABLE=true` (wrapper), `OXSTEED_APP_MODE=practice`,
   `PRACTICE_DEPLOYMENT=true`, `PRACTICE_DATABASE_NAME=practice_acceptance`,
   `PRACTICE_APP_DB_ROLE=practice_fixture_app`,
   `PRACTICE_APP_DB_PASSWORD=<generated>` and
   `MIGRATION_DATABASE_URL=$PRACTICE_NATIVE_OWNER_URL` only for migrations;
   use `DATABASE_SSL_ALLOW_PLAINTEXT=true` and `DATABASE_SSL_REQUIRE_TLS=false`
   solely for this local network namespace. Follow the actual startup steps:
   ```sh
   node scripts/bootstrap-practice-db-role.js
   node server/scripts/prepare-runtime-schema.cjs
   node server/scripts/verifyPracticeNativeFixture.cjs --run-disposable-native --preflight-only
   ```
   The verifier queries actual PG16 role/database/comment identity, insists
   app isn't an owner member, and checks PUBLIC and ordinary role lack CONNECT.
   It also tries the ordinary role's correct synthetic password and demands PG
   42501 (not DNS, SSL, bad password, network failure or a guessed refusal).
   It verifies actual RLS/routine/view policy. Failure blocks the rest of the
   gate. Do not replace full migrations with a toy schema.
4. Start Redis and ClamAV on loopback only with dedicated fixture directories
   and no updating/fetching from outside. Start a synthetic S3-compatible
   local fixture endpoint `https://practice-store.test:<port>` with a private
   `fixture-practice-bucket` and dedicated synthetic credentials; pre-create
   the bucket. Local CA trust for that endpoint, app and handoff is required.
   Configure the actual app with `DATABASE_URL=$PRACTICE_NATIVE_APP_URL` (no
   owner DSN in app runtime), `PRACTICE_MIGRATIONS_MANAGED=true`,
   `PRACTICE_APP_URL=https://practice-app.test:8443`,
   `PRACTICE_PRODUCTION_API_URL=https://practice-handoff.test:9443`,
   `APP_URL`, `CLIENT_URL`, `CORS_ORIGINS` equal to practice app origin.
   Configure remaining runtime-only keys from the repository practice compose
   and deployment runbook, generated locally; disable all real payment,
   email, SMS, KYC, growth, tracking, telemetry, analytics, push and integration
   credentials. A fixture-local safety scanner stub may provide synthetic hash
   screening by documented local endpoint if needed; never bypass production
   safety requirements or import actual scanner keys. This checks no provider
   egress and generic private PDF upload, **not** external scanner or
   cloud-bucket IAM certification. Do not set a live bucket or public endpoint.
5. Use a local HTTPS reverse proxy on `practice-app.test:8443` to the actual
   mounted app (port 5000). Required trusted CA must be local and certificate
   SAN must match the literal hosts; do **not** disable browser TLS validation.
   Create a separate local TLS certificate for `practice-handoff.test` under
   `$PRACTICE_DISPOSABLE_ROOT/handoff-cert.pem` with key
   `handoff-key.pem`; the browser runner itself starts the synthetic signed,
   one-use handoff listener on port 9443. The app trusts that fixture-only CA.
   Verify mounted `/ready` before proceeding, no mock routes for app API.
   Use an already-built candidate client, **not** a mock HTML page.
6. Execute from checkout root, with fixture-only **test** environment (owner
   and probe DSNs supplied to verifier, not actual app process):
   ```sh
   node server/scripts/testPracticeEgressFixture.cjs
   node client/scripts/practiceMountedAcceptance.fixture.cjs --run-disposable-mounted
   ```
   Set `PRACTICE_FIXTURE_CHROMIUM` to the absolute installed chromium
   executable if the existing Playwright core installation lacks a browser.
   The mounted fixture invokes native preflight itself before browser use,
   then real handoff (synthetic signed local backchannel), desktop and mobile
   contexts, 24 persona switches, actual authenticated /auth/me, distinct
   user IDs/worlds, actual encrypted inbox capture via native fixture app role,
   two-world native RLS proof, mounted inbox read and foreign mutation rejection,
   private signed upload URLs with cross-world denial, mounted reset, old
   object URL + old cookie denial, B persistence and one-use code rejection.
   Result is evidence only when every assertion passes. The browser aborts
   off-origin requests; it does not replace app/server API responses.
7. Preserve a **secret-free JSON** result and process exit status, then stop all
   namespace children and discard fixture directories. Do not upload any
   cookies, app logs containing test secrets, TLS key or fixture database.
   The wrapper kills its PID namespace on exit and deletes its temporary
   directory. The fixture runner closes Chrome and its handoff listener.

## Remaining gates not implied by this fixture

- Actual native PG16 full migration chain and mounted browser run are unexecuted
  at this checkpoint. Existing local PGlite is PG19, not an acceptable stand-in.
- Full production-side **synthetic standard-app** handoff issuance/country
  authorization and true cross-process production/practice isolation must
  be independently rehearsed; mounted fixture signs a local synthetic profile
  rather than instantiating an ordinary app with a production-like schema.
- Native foreign keys/views/functions plus actual live ACL topology, practice
  bucket-specific IAM, actual retirement cleanup worker verifies physical
  deletion, provider/identity/notification worker interactions and world-scoped
  Stripe simulations must receive independent complete acceptance. The mock
  provider deny suite is evidence only for covered adapters.
- The browser's actual upload gate may reveal scanner, authorization or runtime
  blockers; don't change validation to make fixture pass. Capturing email/SMS
  content is world-scoped (all personas within same world may view it by design),
  and no real message/payment may escape. Existing dashboard/source gating
  remains unchanged; no practice activation, push or production changes.

## Local checkpoint

On macOS, source syntax validation and fail-closed invocation checks only:
`node --check` for both new Node fixtures and native verifier, `bash -n`
for wrapper, plain browser/native invocation refuses, fixture seeding without
namespace refuses, Linux wrapper on macOS refuses. No Docker, PG16 cluster,
browser build, install, live credentials, provider calls, push or merge.

## Hosted native CI successor

The separate `Practice isolated native acceptance` GitHub Actions workflow
(`.github/workflows/practice-isolated-acceptance.yml`) stages a reproducible
**native-only** gate. It uses the repository's existing Ubuntu 24.04 hosted
runner/pinned checkout and setup-node revisions, Node 22 and locked server npm
dependencies. Checkout does not persist credentials; permissions are only
contents: read. There is no deployment trigger, production environment,
secrets reference, self-hosted runner, or provider API action.

The existing migration job uses `postgis/postgis:16-3.4-alpine`; this gate
installs native Ubuntu PG16/PostGIS before network isolation, so the exact
PostGIS patch version can differ. No Docker service, mounted host socket,
root app process or existing database is used. The workflow invokes the
no-egress wrapper with the installed Node path passed only to the
**unprivileged** local provisioner, which creates a fresh native PG16
database with generated synthetic password and key material, explicitly
revokes PUBLIC/probe CONNECT, runs real complete migration entrypoint
twice (checksum replay), verifies all migration files appear as applied with
checksums, and independently runs the native preflight before any world
creation. The app-role-only seed process uses actual world and inbox
services, creates 2 worlds × 12 identities, and then the native verifier
checks actual RLS, ACL and cross-world denied SELECT/UPDATE/DELETE.
The existing synthetic adapter deny suite runs inside the same kernel
no-egress namespace. Both the kernel proof and every native assertion must
pass; no skip or fallback. The temporary namespace and data are destroyed.

This workflow does **not** start the mounted app, Redis, ClamAV, S3 emulator,
or local TLS handoff/browser runner. It must not be treated as the mounted
browser or physical cleanup gate. The fixture provisioner above remains
required for those independently. Native CI and browser acceptance were not
run in this source-only checkpoint; no workflow dispatch, push or merge.

### Draft PR #1611 first hosted CI repair

The first native job (run 52502019156, job 162426048477) failed **before
PostgreSQL started** because Ubuntu's /etc/resolv.conf symlink pointed into
/run, which the isolated wrapper had deliberately hidden. The repaired wrapper
resolves the existing resolver target before mounting private /run, recreates
only that precise target inside the private tmpfs if applicable, binds the
isolated DNS file to it, and verifies /etc/resolv.conf matches. The original
network namespace, no-default-route, kernel deny probe and privilege-drop
requirements remain mandatory. A dangling or unexpected target still fails
closed. This Linux repair needs hosted CI verification; no native acceptance
has passed yet.

Ordinary draft CI (run 52502019065) reported seven failing suites: practice's
private system routes lacked a visibility disposition, root slug was not
reserved, encrypted/hashed registry totals had advanced, the new world seed
writer and contact readers were absent from the exact lexical inventories.
The /practice session/handoff/home/reset/inbox namespace is now explicitly
never hideable (the opt-in /settings/practice page remains registered); practice
is reserved against profile slug claims. Exact registry protection assertions
account for five new encrypted fields and one hashed handoff token, with the
plaintext debt baseline unchanged. The world creation transaction uses the
canonical contact writer and the same source-off successor finish fence; logical
writer coverage is now 21/22, not activated. The exact source and contact-reader
inventories record the reviewed new callsites, including the fact that the
handoff copies no contact data. All seven failed suites were reproduced and
passed locally (107/107), plus practiceSandbox.test.js (14/14), pure/PGlite
boundary suite (10/10) and mocked egress suite (12/12, zero intercepted
outbound attempts). These remain synthetic checks; native, mounted browser and
physical cleanup still require independent proof before any merge/activation.

### Draft native retry: typed SQL bootstrap repair

The next dedicated run (52507037387, job 162443102272) passed the actual
kernel IPv4/IPv6 deny probe and started disposable PostgreSQL 16, then
failed role bootstrap with SQLSTATE 42P18. PostgreSQL's variadic format()
cannot infer the type of bind variables in these calls. Add explicit text
casts to role/password parameters for CREATE/ALTER ROLE and the CONNECT
grant. This preserves database-side %I/%L quoting, exact role target,
non-superuser/no-bypass flags, and all namespace/role/ACL checks. No migration
or readiness check was skipped. Reproduced 42P18 in in-memory PGlite for
untyped CREATE ROLE and GRANT statements; the typed helper regression passed
actual CREATE/ALTER/GRANT SQL, quoted synthetic passwords, and confirmed
the restricted login's privileges. The next native PG16 run is still needed;
the failed job did not reach the complete migration chain.

### Native retry: complete schema proof, world seed still blocked

Run 52511574469 / job 162458390047 **passed** the actual kernel deny probe,
restricted bootstrap, all 1,620 migrations plus checksum replay, 1,787
protected tables and 26 protected views, and native preflight verifying
PUBLIC and ordinary-role CONNECT denial. Its next step failed creating
synthetic practice worlds with SQLSTATE 23505. This does not identify
the failing unique constraint; no constraint or seed behavior is changed
speculatively. The diagnostic-only successor logs the phase (create world
A/B, capture inbox A/B, or compare IDs), SQLSTATE, and PostgreSQL table/
constraint names **only when matched to the verified disposable PG16
public-schema index/constraint catalog**. It never logs exception message,
detail, SQL, values or connection strings. Local diagnostic/refusal checks
passed. The next native run is needed to prove the exact unique-key blocker;
the browser/physical cleanup gates remain separate. No production data or
actual provider credentials were used.

### Native seed: canonical restaurant primary store

Run 52516109490 / job 162473598403 proved that world A failed with
SQLSTATE 23505 on public.restaurant_locations,
idx_restaurant_locations_one_primary. Migration 963 installs an AFTER INSERT
trigger on food_restaurants to provision the only primary location. The
current 20261215130000 launch gate deliberately creates it paused. The
practice seed erroneously tried to insert a second primary. The repaired seed
sets the intended restaurant timezone before the canonical trigger fires,
then resolves and locks the **existing** primary by exact restaurant and
practice world, and uses that ID for the sample order and staff memberships.
It never creates another primary or marks the provisioned store launched/
active. Missing or foreign primary fails closed. No index, trigger, launch
gate, RLS or cleanup behavior is disabled. An in-memory SQL regression using
the actual 319 index, 963 AFTER INSERT trigger and current launch migration
reproduced the original 23505, verified exactly one paused location per two
worlds, rejected cross-world/missing IDs and activation without readiness,
and passed. Hosted native full-chain and remaining mounted acceptance are
still required.

### Native seed: custom trigger diagnostic

Run 52521422696 / job 162491549069 again passed kernel network isolation,
all 1,620 migrations with checksum replay, and native restricted-role/
1,787-table isolation preflight. The preceding duplicate-primary repair
progressed to a new world-A SQLSTATE 23514, without a catalog table or check
constraint name. Source contains several possible custom 23514 raises,
including the practice foreign-key guard, but this result does not prove
which raised the error. Do not change a product guard speculatively.

The diagnostic-only successor preserves the verified disposable PG16
catalog and adds a verified public trigger-function catalog, an explicit
fixed allowlist of known guard signals, and a fixture-only query wrapper
that associates the original thrown error with its allowlisted leading
INSERT/UPDATE/DELETE operation and catalog table. No actual SQL, arguments,
error message/detail/context, row values or DSN are printed. Unknown trigger
or table names are not output. The wrapper preserves exact original result,
error, callback and transaction behavior; no seed retries or bypasses.
Local positive/negative and original-result/error assertions passed, as did
plain invocation refusal. Hosted retry is required for a precise causal
fix; no native world proof, browser or activation is claimed yet.

### Native seed: administrative Credit issuance guard

Run 52523356463 / job 162498117438 identified world A's SQLSTATE 23514
as `validate_oxsteed_credit_issuance_actor_evidence` on INSERT INTO
`oxsteed_credit_transactions`. Migration 487 correctly requires an
identified administrator, admin actor type and actual reason for every
load/adjustment. The optional source seed tried to mint $50 with system
actor and no administrator. This conflicts with approved D-2483 (no admin,
super-admin, employee or support-agent practice personas). Neither D-2483
nor D-2484/D-2490 requires a pre-funded Credit wallet; the scoped internal
simulated checkout is a different path. Remove only this optional
administrative grant. New/reset practice worlds intentionally start
unfunded; any future separate practice-only Credit balance simulation needs
an independently approved and audited design, not an invented admin,
fabricated issuance evidence, treasury mutation or relaxed financial fence.
No real or simulated issuance occurs during provisioning. Existing payment
simulation, persona set, seed version record, provider guards, money/ledger
triggers and world isolation remain unchanged.

The focused in-memory SQL regression applied the exact migration 487 trigger,
reproduced 23514 for the original system adjustment and verified zero ledger
rows; the actual customer-only seed then completed once, replayed idempotently,
and left the ledger untouched. PASS. Full native PG16 retry and mounted
acceptance remain required.

## Mounted hosted CI successor (staged, unexecuted)

The preceding native job at 663b257e passed all 22 GitHub checks including
run 52526689733/job 162509453563. The successor adds a **separate** hosted
`Practice mounted two-world and physical purge` job after the existing
native gate. It uses the same namespace wrapper and common PG16 full-chain/
checksum replay/CONNECT proof with a fresh empty fixture DB, then browser
handoff creates the worlds (not the native seed shortcut). Native job behavior
remains unchanged. The mounted job has only contents:read, no environment,
secrets, provider account, deploy event, persistent checkout token or
self-hosted runner. Dependency installation and client build happen before
network isolation. No host services or freshclam updater should start during
apt installation (disposable runner service-start policy denies them).

The mounted provisioner generates its synthetic app/Redis/S3/hash/TLS keys
inside the 0700 disposable namespace root. It starts real Redis and actual
clamd with a single benign synthetic marker signature, proves actual INSTREAM
clean/flagged (never static skip), and mounts the built production-configured
web-only app (worker interaction still separate) with no migration-owner or
probe DSN, actual origin lock and private CA HTTPS proxy.
Node trusts the generated CA; Chrome receives it through disposable NSS trust
and must run with Chromium sandbox enabled; no TLS or browser-security
override. The local endpoints are:
- `practice-app.test:8443`: HTTPS proxy exclusively to loopback actual app;
- `practice-handoff.test:9443`: synthetic signed one-use handoff listener;
- `practice-store.test:9444`: local bounded S3-compatible endpoint (actual
  AWS SDK SigV4 request verification, one fixed practice bucket, safe
  world-prefixed keys, disk objects, verified signatures; rejects wrong
  credentials, bucket, path or unsupported operation);
- `practice-store.test:9445`: local synthetic hash-only Thorn protocol
  response; endpoint accepts only SHA-256 and source (no raw files, real
  credentials, external provider or actual CSAM database).

Browser exercises desktop+mobile, 24 mounted persona switches, complete
native RLS proof, encrypted private inboxes/read mutation, actual PDF upload
through clamd and real S3 SDK, private signed app links and foreign-world
denial, and a local hash-only request via the actual configured adapter.
Then reset, stale-cookie denial and one-use replay proof. It invokes the real
cleanup entrypoint using the independently verified disposable owner role,
after proving old world retired and the other two active. Verify every
world-scoped relation has zero old-world rows, two active worlds' core counts
unchanged, old object's actual disk file and all old-prefix objects absent,
B object's bytes preserved, all original public trigger modes restored, then
B browser re-reads its object. App/browser subprocesses do not receive
production credentials and browser seed/hash subprocesses do not inherit
owner/probe DSNs. Failures report stage and safe code rather than raw URLs/
cookies/signed links. The wrapper kills the namespace children and discards
fixture data; no object/DB artifact/credential upload.

Local proof only: actual existing AWS SDK signed PUT/LIST/GET/DELETE through
a mocked transport passed, wrong secret/mutated bucket/unsafe path denied;
exact ClamAV synthetic signature checked; source syntax (Node, bash, YAML)
and unapproved direct-invocation refusals passed. No local app build,
dependency installation, actual browser, TLS proxy, clamd daemon, Redis,
PG16 or physical cleanup run was performed; **hosted execution is mandatory**.
A local emulator is not evidence of real dedicated bucket IAM or actual
vendor certification. Standard-side synthetic handoff/country authorization,
real provider/worker review, production ACL/IAM/operator readiness, and owner
activation remain separate. Do not report mounted/cleanup as passed before
the dedicated job is green. No push/workflow dispatch/merge/deployment or
production/provider action in this source-only checkpoint.

### First mounted CI retry: real readiness prerequisites

Run 52532537428 / job 162530191915 successfully repeated 1,620 migrations,
actual restricted CONNECT/ACL and row isolation preflight, the kernel
no-egress proof, real ClamAV synthetic clean/flagged decisions, local signed
S3 protocol checks, web schema verification and asset synchronization.
The actual app exited before /ready, with no raw logs printed. Independent
source/config review found two deterministic readiness blockers: the
practice-only isolation installer enabled the Credit rail even though
practice has no admin issuance/production monitoring and fixture
SENTRY_ENABLED=false; readiness requires genuine monitoring before enabling
Credit. Also the namespace intentionally clears inherited environment, and
the fixture did not supply a release identifier (the actual checkout has no
tracked runtime .release file). Production readiness correctly rejects
both conditions. The exact fatal error was not emitted by that run, so
additional blockers remain possible.

Do not relax readiness or manufacture monitoring. Practice-only isolation
now keeps the Credit rail suspended, consistent with the prior optional
grant removal: no issuance or treasury movement, independent simulated
checkout remains unchanged. Native preflight explicitly checks the suspended
flag. The mounted fixture passes the exact checked-out SHA as COMMIT_SHA,
SOURCE_COMMIT and GIT_SHA, then requires /ready's release to match and rail
to remain suspended. This is actual fixture build provenance, not invented
deployment metadata. A local startup diagnostic parses only fixed known
stages, guard labels, readiness-check names and existing repository-relative
server source locations; it emits no raw logs, credentials, URL/token,
values, query or error details. Local existing-lock Jest 23/23 passed
(including actual production-configured prerequisite refusal, suspended
Credit hold denial before money writes, and release evidence); actual
PGlite isolation 10/10 proved the previously enabled fixture flag is
suspended with RLS retained, fake checkout/provider egress 12/12 with zero
attempted sinks, and syntax/refusal/diff checks passed. Hosted mounted
retry is mandatory; browser and physical cleanup remain unverified.

### Second mounted CI retry: actual practice runtime topology

Run 52538959023 / job 162552189359 repeated the entire native PG16 migration
ledger, actual CONNECT denial, kernel no-egress proof, ClamAV clean/flagged,
SigV4 protocol and schema/asset preflight. The sanitized startup stack
identified `delegatedWorkers.js:13`/`:30`, `applicationRuntime.js:40`, and
`index.js:1193`. The mounted fixture selected `web` without the required
private `BACKGROUND_READINESS_URL`, so the real constructor refused
startup. Unlike the temporary web-only fixture, `docker-compose.practice.yml`
selects `combined` and disables managed handoff for its single practice-app.
Match that topology in the disposable mounted harness, keeping real
worker ownership and readiness. Assert `checks.workers.ok === true` and
`checks.workers.mode === "combined"` on the actual readiness response;
never substitute a synthetic ready endpoint, bypass the worker guard,
or change ordinary production readiness. All background activity stays inside
the same kernel no-egress namespace, synthetic DB and local test endpoints.
Hosted retry is required; this does not certify every worker operation or
production provider/ACL/activation readiness.

### Third mounted CI retry: combined app ready, browser diagnosis

Run 52542238682 / job 162563562071 passed full native migration/ACL, actual
ClamAV, S3 SigV4, production-configured startup, exact SHA release and
combined worker readiness before reaching the mounted browser script. It
then reported `preflight Error` (the original label covered initial fixture
assertions, locale loading, native preflight subprocess, Playwright module,
loopback handoff listener and Chromium launch). Source inspection confirms
the correct locale catalog exists and local dependency listeners use other
ports; the exact failure is not proven by this output. Distinguish each
operation and report only fixed known error categories plus bounded fixture
line numbers, never raw exceptions or paths. On an actual Chromium launch
failure, test user-namespace availability as the same isolated unprivileged
process without changing host policy or dropping the Chromium sandbox.
The next hosted run is required to establish the exact browser blocker.
No application behavior, safety gates or fixture acceptance were relaxed.

### Fourth mounted CI retry: distribution-profiled Chromium sandbox

Run 52547920709 / job 162586764412 reported precisely
`sandboxed-chromium-launch`, `no-usable-sandbox`, `browser-closed`, line 90,
`userNamespace: refused`. The job acquired Chrome for Testing from a zip
through setup-chrome. Ubuntu 24.04 restricts unprivileged user namespaces;
[Chromium's official explanation](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md)
identifies the distribution's existing stable Chrome profile at
`/opt/google/chrome/chrome`. [GitHub's Ubuntu 24.04 runner image inventory](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md)
includes the installed stable package. Use only that exact existing package
executable and verify package ownership, canonical path, root-owned
non-writable path chain before entering the existing kernel namespace. If
the runner's package or permissions do not meet that gate, stop. No new
AppArmor profile, global sysctl, capability, setuid workaround, executable
permission repair, alternate path, sandbox override or host policy change.
Actual launch still requires `chromiumSandbox: true` under non-root,
no-new-privileges and loopback-only network restrictions. The next hosted
run remains required; the documented OS mechanism is not claimed as a
verified runtime result.

### Fifth mounted CI retry: official stable package integrity

Run 52550687789 / job 162592700960 found the installed stable Chrome package
and canonical executable but correctly stopped because the runner path
was writable by the fixture user. Before any candidate dependency install
or browser launch, reinstall only the exact stable candidate from the
runner's existing Google APT source. Require the package download plan to
identify the official Google Chrome Debian repository and explicitly disable
unauthenticated or insecure APT repositories; actual install verifies signed
repository metadata and archive hashes. The read-only exact ownership and
non-writability checks run immediately after reinstall and again before
namespace entry. A failure prints only the fixed affected path. No manual
mode/ownership edits, AppArmor changes, sandbox override, provider access
or production state. If the authentic package install leaves a writable
path, the hosted job MUST refuse rather than launch. Actual package
reinstall and browser launch remain unverified until hosted retry.

### Sixth mounted CI retry: missing official APT source

Run 52553722707 / job 162603341733 stopped at the signed-source plan before
any Chrome installation output. The actual apt update preceding it listed
Ubuntu and Microsoft sources but no Google Chrome repository. Configure
only a disposable runner's dedicated HTTPS Chrome source, not global trust.
Google's [official Linux repository key publication](https://www.google.com/linuxrepositories/)
identifies the active primary signing fingerprint
`EB4C1BFD4F042F6DDDCCEC917721F63BD38B4796`. Fetch it over HTTPS, require
exact primary fingerprint, export that active key only, and isolate the
APT source to the dedicated signed-by keyring. Explicitly refuse
unauthenticated/insecure repositories. APT verifies signed repository
metadata and archive hashes, then the immutable path gate independently
verifies the installed package. Fixed stage failures distinguish absent
source, key mismatch, candidate absence, unexpected download source, and
installation failure. No manual file mode repairs, host sandbox policy
changes, globally trusted key, credentials, or production operations.
Hosted validation mandatory; no claim that reinstall fixed runner mode yet.

### Seventh mounted CI retry: exact writable parent directory

Run 52558148579 / job 162618757404 successfully authenticated, downloaded
and installed official Chrome 159.0.8154.112-1 from the pinned signed
Google HTTPS repository. The immutable gate then reported the exact
root-owned writable ancestor: `/opt`. Another reinstall cannot repair
that ancestor. For the disposable hosted Linux runner only, before any
candidate dependency hooks, verify `/opt` is a canonical, real, root-owned
directory (no symlink); remove only its group/other write bits, preserving
all other bits and root ownership. Verify exact before/after masks and
non-writability as the unprivileged fixture user. Refuse any unexpected mode,
owner, canonical-path or write-access outcome. This is a restrictive
normalization, not a sandbox policy change. No recursive chmod/chown,
additive permission, arbitrary path, AppArmor/sysctl, setuid fallback,
network change, application change or production machine. The full existing
package and path gate still runs after signed installation and before
namespace entry. Hosted retry and actual sandboxed browser verification
remain mandatory.

### Eighth mounted CI retry: complete fixed directory-chain restriction

Run 52560155011 / job 162625847886 again authenticated and installed the
official signed package; `/opt` passed its restrictive normalization. The
next exact immutable failure was `/opt/google` writable. Apply the approved
complete fixed directory-chain restriction once, parent-first, to **only**
`/opt`, `/opt/google`, `/opt/google/chrome`, before signed reinstall and
candidate hooks. Each must be a canonical real root-owned directory, not
a symlink. Change only group/other write bits when present, assert the exact
old mode AND NOT 0022 result and unprivileged non-writability afterward.
No executable chmod, arbitrary paths, recursion, chown, additive permission,
AppArmor/sysctl or Chromium sandbox modifications. The signed package
reinstall and separate entire path/executable validation still run. If the
executable or path cannot be independently trusted after reinstall, refuse
launch and return for review. No production or local machine chmod.

### Ninth mounted CI retry: real browser passes launch and handoff

Run 52561488883 / job 162630654374 passed signed Chrome package and entire
immutable executable path, native PG16/CONNECT/ACL and kernel no-egress,
actual combined worker readiness, local TLS/ClamAV/S3, and **sandboxed
Chromium launch**. Both handoff navigation and practice page heading/banner
were reached for the attempted world; native `/api/practice/current`
returned HTTP 200 with expected world display name, exact 12 distinct
personas. The next failure was a Playwright `TimeoutError`, stage
`handoff-and-personas`, lines 137/143, on the required accessible persona
button visibility wait. The canonical mounted `PracticeHomePage` renders
its cards from its own `/practice/current` state, and both English locale
catalogs agree on these labels. No source evidence yet proves whether the
UI state or accessible role matcher is failing. Retain the real access
checks and report only the fixed synthetic persona key, bounded role/text
counts, known error presence and practice-current XHR/fetch status/count
metadata. Do not expose DOM, screenshots, response data, session cookies,
IDs or URLs. No browser or runner security settings changed; next hosted
result is needed for the precise UI correction.

### Tenth mounted CI retry: real synthetic Terms/Privacy journey

Run 52564773447 / job 162641930264 reached both the mounted practice
heading and banner, then found zero `main` elements or persona buttons.
The actual `/practice/current` XHRs returned two 200 responses with all 12
personas and direct fetch also returned 200. Source inspection confirms
`createPracticeUser` makes no `user_consents` rows; canonical
`/api/consent/status` derives Terms/Privacy from these rows; global
`TermsGate` asynchronously loads outstanding consents and unmounts route
children when a newly created user must acknowledge policies. The fixture
previously skipped this actual user journey. It now verifies exact
disposable practice world + current persona identity, checks canonical
consent status, uses actual mounted checkboxes and accept button for new
synthetic personas, verifies the real POST result and subsequent canonical
readback, and then checks all accessible persona controls. Repeat for
newly switched synthetic identities and reset customer; previously
acknowledged customer must already be up-to-date, no second mutation.
Require exactly 25 fresh acknowledgements over two 12-persona worlds and
reset customer. No direct POST shortcut, fake seed consent, real user
legal acceptance or TermsGate bypass. Ordinary application consent and
security policy unchanged; hosted retry is mandatory.

## Schema-first disabled release and standard handoff hardening

The confirmed hosted two-world/mounted/physical-purge acceptance is green
before the updated default integration. This candidate is suitable for a
**schema-only/disabled** review, not activation: standard deployment must
keep `OXSTEED_APP_MODE` unset/standard, `PRACTICE_DEPLOYMENT` unset, and
`PRACTICE_APP_URL` / `PRACTICE_HANDOFF_SECRET` unset. In that configuration
status reports disabled, start returns unavailable before issuing a link,
redeem cannot authenticate a signature, practice-only enter/current/persona/
reset/inbox routes refuse standard mode, and the deletion worker does not
connect to an external practice app. The additive migration creates six
practice relations; the world-isolation installer runs only for explicitly
identified practice databases and must never run against standard data.
Before any release, verify standard env **presence/absence only** (never
print values), migration identity/absence of an unexpected prior practice
schema, verified backup/rollback, and post-migration ordinary app readiness.
Never set practice endpoints or credentials merely to make a release pass.

Independent review found the signed remote deletion route referenced the
system-context helper without importing it, and standard handoff checked a
stale role only at start. The corrected route imports the real context
and runs the existing link/world locks and retirement in the trusted system
scope only after signature verification. A regression exercises invalid
signature, standard-mode refusal, system context, and exact retired-world
payment-state forgetting.

Handoff issue and redemption now both read live active/nondeleted ordinary
account identity and reject privileged global roles (including support_agent),
active/training/paused support-agent assignments, and active business
support-agent memberships. Inactive or revoked former support assignments do
not block an otherwise eligible current ordinary identity. User row shared
lock holds during the eligibility check; redemption also locks the active
link. The existing one-use code, signed host/timestamp, 60-second lifetime,
minimal profile projection, and rollback on denied redemption remain.
No new role grant, provider request, or real account was used. The focused
in-memory PGlite fixture exercises actual issue/redeem SQL, initial denied
states, valid former staff, one-use replay, and ten post-issuance state/role
transitions; all blocked before disclosure. PGlite is supplementary evidence,
not native PG16 production-side proof.

Activation remains separately blocked pending native **standard-side**
concurrent handoff/deletion acceptance against an isolated standard
fixture, deployed host/credential separation, dedicated storage IAM and
vendor certification, country/entitlement authorization review, and worker
interaction/provider audit. Previously completed practice-only native PG16,
real local browser, local private S3/ClamAV/Redis/TLS and physical purge are
valuable but do not prove these deployment-side requirements. Verify current
eligibility at redemption; do not assume a role grant occurring after the
transaction is permanently fenced by a prior authorization. No activation,
credential provisioning or live migration is authorized by this source-only
checkpoint. Original PR #1252 remains preserved.

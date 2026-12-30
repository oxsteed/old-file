# Practice account sandbox deployment

This runbook prepares a separate practice deployment on the existing Coolify
host. The practice stack has its own Postgres, Redis, uploads volume, bucket,
secrets, and application database role. Do not copy production rows into it and
do not connect it to production storage or provider credentials.

The PR adds configuration only. Emile must complete the operator steps below
after review and merge; this change does not deploy or activate practice.

## 1. Create the isolated Coolify project

1. Create a new Coolify project and application from the reviewed `old-file`
   revision. Set the Compose file to `docker-compose.practice.yml`.
2. Assign a dedicated HTTPS domain such as `practice.oxsteed.com`. Configure
   Cloudflare DNS and TLS, and set the practice-only `ORIGIN_SHARED_SECRET`
   expected by the origin lock.
3. Keep the database, Redis, ClamAV, and app services on the Compose private
   network. Only route the `practice-app` service's exposed port 5000 through
   Coolify. The database and Redis have no host port mappings.
4. Confirm that the current host has room for the configured always-on limits:
   Postgres 3 GB, Redis 512 MB, ClamAV 1.5 GB, and app 3 GB, with up to 4.5
   CPU cores in total. The one-shot migration service can use another 2 GB
   during a release. Leave enough headroom for the live site and Docker.

## 2. Configure environment values

Create generated values in Coolify's secret store. Do not commit a populated
`.env` file or paste the values into a PR.

| Variable | Practice value |
| --- | --- |
| `PRACTICE_APP_URL` | The public HTTPS practice origin, with no path, query, or fragment. |
| `PRACTICE_PRODUCTION_API_URL` | The production HTTPS origin used only for the signed handoff backchannel. |
| `PRACTICE_HANDOFF_SECRET` | At least 32 random bytes; set the same value on production and practice. |
| `PRACTICE_DATABASE_NAME` | A dedicated database name beginning with `practice`, for example `practice_app`. |
| `PRACTICE_MIGRATOR_USER` / `PRACTICE_MIGRATOR_PASSWORD` | The practice Postgres bootstrap and migration-owner credentials. Keep them scoped to the practice database. |
| `PRACTICE_MIGRATION_DATABASE_URL` | The owner connection to the practice Postgres service and `PRACTICE_DATABASE_NAME`. Used only by bootstrap, migration, and cleanup services. |
| `PRACTICE_APP_DB_ROLE` / `PRACTICE_APP_DB_PASSWORD` | A separate non-owner, non-superuser app role and generated password. |
| `PRACTICE_DATABASE_URL` | Connection to the practice database as `PRACTICE_APP_DB_ROLE`, on the private `practice-db` host. |
| `PRACTICE_JWT_SECRET` | A new practice-only value of at least 32 characters. It must differ from production. |
| `PRACTICE_ENCRYPTION_KEY` | 64 hexadecimal characters generated only for practice. |
| `PRACTICE_SIGNED_URL_SECRET` | A new practice-only signing secret. |
| `PRACTICE_CAREERS_IP_PEPPER` | A new practice-only pepper of at least 32 characters. |
| `PRACTICE_CREDIT_LEDGER_HMAC_SECRET` | A new practice-only Credit ledger HMAC secret. |
| `PRACTICE_AWS_ACCESS_KEY_ID` / `PRACTICE_AWS_SECRET_ACCESS_KEY` | Credentials whose IAM policy permits access only to the practice upload bucket and required object operations. |
| `PRACTICE_AWS_S3_BUCKET` | A dedicated bucket with `practice` in its name. |
| `PRACTICE_AWS_S3_ENDPOINT` | Optional S3-compatible endpoint; leave empty for AWS S3. |
| `PRACTICE_MEDIA_CLOUDFLARE_HOST` | A dedicated practice media hostname backed only by the practice bucket, configured with Cloudflare CSAM scanning. |
| `PRACTICE_CSAM_VENDOR` | One supported hash scanner: `thorn`, `photodna`, or `google_csai`. |
| `PRACTICE_CSAM_THORN_API_KEY`, `PRACTICE_PHOTODNA_SUBSCRIPTION_KEY`, or `PRACTICE_GOOGLE_CSAI_CREDENTIALS_JSON` | Set only the key or mounted secret path for the selected scanner. Use a separate practice credential. |
| `PRACTICE_ORIGIN_SHARED_SECRET` | A practice-only Cloudflare-to-origin secret. |
| Stripe API, publishable, and webhook keys | Leave unset, including Stripe test keys. The simulator is internal and isolated by practice world and persona. |
| `PRACTICE_SENTRY_DSN` | Optional practice-only Sentry DSN; do not reuse an unrestricted production destination. |

Set `AWS_REGION` as required by the bucket. The Compose file supplies separate
PostGIS 16, Redis 7, ClamAV, local upload storage, hard-off growth tracking, and
the practice origin marker. Configure the practice S3 bucket as private, enable
server-side encryption, require TLS in its bucket policy, block public access,
and scope IAM to the practice bucket and required object operations. Keep
independent backups and a retention lifecycle for that bucket.

Do not pass production database, Redis, storage, SMTP, Resend, Twilio, AWS SMS,
Didit, Checkr, calendar, or other integration credentials into this project.
The only external safety credential is the separate practice CSAM hash-scanner
credential. It receives file hashes, not raw uploads. A dedicated media host
and scanner are required; without them startup refuses rather than accepting
unscreened practice uploads. Stripe API, publishable, and webhook secrets (including test credentials) are prohibited. Growth
tracking must remain hard off.

## 3. Add the production handoff configuration

On production, set only:

- `PRACTICE_APP_URL` to the public practice HTTPS origin.
- `PRACTICE_HANDOFF_SECRET` to the same generated handoff secret as practice.

The existing production country access gate decides whether the signed-in
user may open practice. Practice launch is refused during admin impersonation
and for admin, super-admin, and employee accounts. The handoff copies display
name, language, and country only.

## 4. Release and migration order

For every release, build one image from the same revision used by production.
Coolify must start dependencies in this order:

1. `practice-db` becomes healthy.
2. `practice-db-bootstrap` creates or reconciles the non-owner app role.
3. `practice-migrate` runs the full repository migration chain with the
   practice migration-owner URL, then installs and verifies practice RLS and
   foreign-key guards.
4. `practice-app` uses only the app-role `DATABASE_URL`; it verifies that the
   schema is prepared before accepting traffic and starts the app's background
   workers under practice system context.

The app role must not own relations or inherit migration-owner privileges.
Postgres 15 or newer is required; the stack uses PostGIS 16. Startup refuses
traffic if the practice DB, role, RLS policies, foreign-key guard, or view
security configuration does not pass verification.

Check `/ready` after startup. `/health` confirms process liveness only. The
practice host responds with `X-Robots-Tag: noindex, nofollow, noarchive`, and
its `robots.txt` disallows crawling.

## 5. Schedule world cleanup

Create a daily Coolify scheduled command using the same project and secret
values:

```sh
docker compose -f docker-compose.practice.yml --profile maintenance run --rm practice-world-cleanup
```

This service uses the practice migration-owner URL and practice bucket only.
It deletes retired worlds and active worlds with no use for 60 days. A reset
retires the old world and starts a fresh seeded world immediately; the retired
world and its uploads are removed on the next cleanup pass. Keep the separate
Postgres, Redis, ClamAV, and uploads volumes and backups on the practice
lifecycle. Never mount or reuse production volumes.

## 6. Acceptance after deployment

After Emile deploys, check the following before announcing practice as
available:

- A user in an open production country can start practice; a user from a
  closed country remains blocked by the production gate.
- Two test accounts receive distinct worlds. Reads and writes in either world
  cannot see or change the other world.
- Persona switching, the banner, Reset practice, the practice inbox, and Back
  to OxSteed work on the practice domain.
- Email and SMS reach only the matching world's practice inbox. Push is not
  sent. Provider hooks and integration endpoints do not call outside URLs.
- Marketplace simulated checkout marks only the current world's own order
  paid. Verify that no Stripe API, test keys, checkout links, or webhook callbacks are used.
- A retired world and its uploads are removed by the scheduled practice
  cleanup service.
- `/ready` is healthy and Coolify resource graphs show the live app retains
  sufficient CPU and memory headroom.

Record the deployed revision, verification evidence, and any unavailable
provider path in this runbook after deployment. No live acceptance was done as
part of the PR.

# Remote access-request conditional capability (source-only; not mounted)

Reviewed base `51861e84c99e9661089c8eb845ea90d7e6e65512`. This detached adapter
does not modify the generic legacy storage client, route, encryption gate,
database, cleanup worker or configuration. Production factory literally
refuses; test-only constructors exist only under test with deployment
environment variables absent. No actual credentials, account, provider,
network or objects were used. It accepts only canonical regular access-request
source and encrypted shadow namespaces, not practice, arbitrary paths/URLs
or other document families.

Official provider contract (not proof of the deployed account):
- Cloudflare R2 conditional PUT atomically tests existence via If-None-Match:*;
  collisions 412; bucket lock may yield 409. No adoption on lost ACK.
  https://developers.cloudflare.com/r2/api/s3/conditional-operations/
  https://developers.cloudflare.com/r2/api/s3/api/
- AWS S3 general-purpose bucket PutObject supports conditional create;
  conflicting writes may return 409/412. Although docs mention retries,
  this adapter refuses every ambiguous outcome, leaves the independent
  database hold, never retries/overwrites automatically.
  https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html
- S3 GetObject If-Match ties readback to returned ETag; version ID when present
  also pinned, and AWS expected bucket owner is required.
  https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html

Strict profiles are exact R2 account endpoint (32 hex, region auto) or AWS
regional general-purpose endpoint and exact bucket-owner ID; no arbitrary
compatible endpoint, access point, directory bucket, custom host, fallback
environment config or local storage. A future trusted boot factory must be
independently reviewed against an operator-attested bucket/credential
profile and actual provider test. A public client cannot supply the profile.

Fresh PUT uses IfNoneMatch:* with a unique server-generated write-id, exact
SHA-256 metadata, exact size/content type and maxAttempts:1. Successful
200+valid ETag yields one-use short-lived in-memory receipt; no public
identifier/secret logging. Subsequent readExact pins ETag/version/owner,
requires exact write-id, size, MIME and digest metadata and hashes bounded
stream bytes; no early return until all checks pass. Unknown, collision,
lost ACK, malformed, timeout, missing or incorrect metadata fail. A timeout
poisons instance and invalidates pending receipts. No copy, HEAD-before-PUT,
DELETE, signer, generic GET or historical reconciliation method exists.
Caller still owns durable exclusive reservation; retained original is
intentional. A timed-out operation may have committed remotely, so never
release its hold based on this failure. This proof does not establish
long-lived canonical read/custody, credential scope, private bucket policy,
remote version-list completeness, or retention/legal-hold policy.

Tests:
- `NODE_ENV=test node --test staging/access-request-attachment-conditional/remote-conditional.command.test.cjs`
  (run from server, actual installed AWS SDK 3.1021.0 command objects with
  synthetic in-memory command handler): 5/5 passed on Mac.
- `NODE_ENV=test node --test staging/access-request-attachment-conditional/remote-conditional.test.cjs`
  (real Smithy S3 serialization, synthetic custom request handler only):
  mandatory hosted proof pending. Mac iCloud dependency lazy-load stalled
  before the handler; do not count this suite as passed. Run hosted environment
  with no AWS_, S3_, DATABASE_URL or OXSTEED_ variables. No provider credentials
  or network dependencies; tests use explicit synthetic HTTP transport.

Before activation: exact default/protected CI, actual isolated synthetic
provider account test with narrow approved credentials, actual provider
ownership and retention proof, dedicated generation and backup recovery,
complete canonical census, then integrate this adapter behind current
source-hard-OFF flags using explicitly verified storage identity and
separate authorized exact object stream reader. Do not flip any gates,
replace generic PUT, adopt historical pointers, delete objects or release
uncertainty holds based on this detached proof.

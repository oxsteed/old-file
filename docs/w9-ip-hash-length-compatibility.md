# W9 IP audit storage compatibility repair

Code-only schema repair on default
`a98ea147ffd556b1358ff1c4d4d32b6bc1f707a3`.

Migration 025 originally created the W9 IP audit column as
`VARCHAR(45) NOT NULL`, suitable for literal IPv4/IPv6 observations.
The current sole observed app writer, `helperRegistrationController.saveW9`,
supplies `hashIP(req.ip || 'unknown')`, a 64-character SHA-256 digest.
There is no later widening migration in the inspected default.
The signature and TIN encryption migration is unrelated.
The actual canonical schema therefore rejects the existing writer with
SQLSTATE 22001. This does not assert any specific production schema or
filing failure; no production W9 records were queried.

The additive migration `20261227042200_w9_ip_hash_length.sql` conditionally
widens only bounded VARCHAR shorter than 64 to VARCHAR(64). It leaves
already wider, unbounded VARCHAR or TEXT deployments unchanged, and
rejects missing/unexpected column types instead of silently casting.
There is no runtime writer modification, hash truncation, data UPDATE,
new raw IP write, signature/tax/consent/authorization change, data
retention change, or historical evidence transformation. Existing
NOT NULL stays intact. PostgreSQL typmod widening is binary-compatible;
the synthetic fixture checks unchanged heap relation identity and
historical row values. As any ALTER TABLE, it requires normal DDL lock
coordination when eventually applied by the owner/release process.

Synthetic verification applies the actual legacy schema and the D-2507
encryption migration in fresh embedded PostgreSQL. The actual
controller and transaction helper reject the pre-fix insert and roll
back completion flags. After the widening, the exact same synthetic
request succeeds with full 64-character hash, encrypted signature,
transactional completion flags, and unchanged existing IPv4/IPv6
audit rows and microsecond timestamps. Missing certification remains
rejected, NULL IP remains rejected, rerun is idempotent and wider/TEXT
schemas are not narrowed. No real user, signature, tax identification,
filing, legal acceptance, external provider or production data involved.

```sh
cd server
W9_IP_PGLITE_MODULE=/path/to/@electric-sql/pglite \
NODE_OPTIONS=--experimental-vm-modules NODE_ENV=test \
  ./node_modules/.bin/jest --runInBand --no-coverage \
    __tests__/w9IpHashLength.test.js \
    __tests__/helperRegistrationW9.test.js \
    __tests__/g1ActivationCarveOut.test.js
```

Registry regenerated with no diff (no new columns or debt change).
This length compatibility repair is separate from the source-disabled
W9 signature coverage checkpoint and does not activate it.

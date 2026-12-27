'use strict';

// No DB import or connection before the reviewed hard source gate.
const { runOwnerAuthenticatedCoverage } = require('../security/authenticatedCiphertextCoverage');

(async () => {
  if (process.argv.length !== 2) throw new Error('No arguments accepted');
  const report = await runOwnerAuthenticatedCoverage();
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.complete && report.nonNullCurrentAuthenticated ? 0 : 1);
})().catch(() => {
  // Never print low-level crypto/SQL/config errors or row data.
  console.error('Owner authenticated coverage is unavailable or failed; no usable proof');
  process.exit(1);
});

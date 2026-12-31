'use strict';

// pg connection strings can carry host/dbname/port overrides in their
// query string. Reject all query flags other than the CI TLS setting so
// a superficially local URL cannot redirect this synthetic test elsewhere.
function checkedUrl(raw, databasePattern) {
  if (!raw) throw Error('A disposable scheduling test database URL is required');
  const url = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
      || !['localhost', '127.0.0.1'].includes(url.hostname)
      || url.username !== 'oxsteed' || !databasePattern.test(url.pathname)
      || url.hash
      || [...url.searchParams].some(([key, value]) => key !== 'sslmode' || value !== 'disable')) {
    throw Error('Expected the dedicated OxSteed loopback test database');
  }
  return url;
}

const templateUrl = raw => checkedUrl(raw, /^\/credit_statement_test$/);
const nativeUrl = raw => checkedUrl(raw, /^\/pass6_schedule_test(?:_[0-9a-f]{16})?$/);

module.exports = { templateUrl, nativeUrl };

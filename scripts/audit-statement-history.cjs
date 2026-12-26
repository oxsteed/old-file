'use strict';

// Keep the developer-facing repository command stable while shipping the
// canonical operator audit in the production server image.
const audit = require('../server/scripts/audit-statement-history.cjs');

module.exports = audit;

if (require.main === module) {
  audit.main().then(code => { process.exitCode = code; });
}

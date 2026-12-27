'use strict';
// Source-only staged switches; no environment or request override. BOTH
// remain disabled until immutable audit mirror protection is fully reviewed,
// the actual explicit identity writer is deployed, and a complete census
// proves authenticated shadow coverage.
module.exports = Object.freeze({dualWrite:false,strictRead:false});

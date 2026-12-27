'use strict';

// No product writer/read cutover is implemented. These gates cannot be
// set by request, environment, persisted scan or dry run. A separate
// exact-source review must establish complete dual-writer/reader coverage.
module.exports = Object.freeze({
  ownerProofEnabled: false,
  ownerApplyEnabled: false,
  dualWriteEnabled: false,
  successorReadsEnabled: false,
  writerCoverageComplete: false,
});

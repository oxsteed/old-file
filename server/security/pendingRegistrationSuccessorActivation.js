'use strict';

// All independent gates are literal OFF. A successful synthetic proof,
// environment key, request or persisted status cannot turn them on.
module.exports=Object.freeze({
  ownerProofEnabled:false,
  ownerApplyEnabled:false,
  dualWriteEnabled:false,
  successorReadsEnabled:false,
  writerCoverageComplete:false,
});

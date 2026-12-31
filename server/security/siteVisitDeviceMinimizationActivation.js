'use strict';
// Staged only. A future source-reviewed release may stop raw UA retention
// after exact writer/reader, privacy retention and rollout proof. No env or
// request is allowed to select this posture.
module.exports = Object.freeze({ omitRawUserAgent: false });

'use strict';

// Prerequisite only. A later reviewed source release may enable candidate
// generation after recovery, fleet, schema, writer and proof readiness are
// independently verified. No environment flag or request can enable this.
module.exports = Object.freeze({ candidateGenerationEnabled: false });

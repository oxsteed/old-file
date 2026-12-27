'use strict';

// Leg 2 is staged, NOT activated. A distinct reviewed source release may
// change this constant only after the owner validates current production
// sweep + full authenticated ciphertext/blind-index congruence evidence,
// key continuity, all runtime reader inventory dispositions and rollout.
// No environment variable, dry-run, request or local test can enable it.
module.exports = Object.freeze({ encryptedReads: false });

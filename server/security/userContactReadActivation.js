'use strict';

// Leg 2 strict-reader release candidate. This source belongs to a separately
// controlled release: the owner must validate exact current scoped contact
// verification, authenticated recovery, reader coverage, and rollout.
// Dual writes and all leg3/successor gates remain unchanged. There is no
// environment variable, request, dry-run, or test-based runtime switch.
module.exports = Object.freeze({ encryptedReads: true });

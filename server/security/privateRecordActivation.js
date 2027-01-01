'use strict';

// Source gates only. Strict payout reads also require the existing bank
// display writer. A read cutover requires independent owner coverage proof.
module.exports = Object.freeze({
  clinic: Object.freeze({ dualWrite: false, strictRead: false, ownerMaintenance: false }),
  filing: Object.freeze({ dualWrite: false, strictRead: false, ownerMaintenance: false }),
  payout: Object.freeze({ dualWrite: false, strictRead: false, ownerMaintenance: false }),
});

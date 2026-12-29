'use strict';
// The canonical SQL capture writer and immutable update guard must remain.
// No runtime writer/read or owner backfill/rotation activation.
module.exports=Object.freeze({ownerMaintenance:false});

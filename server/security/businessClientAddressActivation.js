'use strict';
// Independent source-only gates, deliberately both OFF. Owner production
// proof, explicit keys, verified dual writer deployment and separate source
// reviews are mandatory. No environment/CLI flag can enable either.
module.exports=Object.freeze({dualWrite:false,strictRead:false,ownerMaintenance:false});

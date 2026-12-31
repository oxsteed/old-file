'use strict';
// Scoped writer + strict-reader release candidate. Deploy only after the
// authenticated zero-row fence, dedicated address key and runtime ACL proof.
// Owner maintenance remains disabled; no environment/request activation.
module.exports=Object.freeze({dualWrite:true,strictRead:true,ownerMaintenance:false});

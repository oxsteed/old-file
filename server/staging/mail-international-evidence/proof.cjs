'use strict';
// Separate source-only evidence. Neither feature nor provider activation.
const ENABLED=false;
module.exports=Object.freeze({ENABLED,create(){throw Object.assign(new Error('International evidence unavailable'),{code:'international_evidence_unavailable'});}});

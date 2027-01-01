'use strict';
// Evidence-only review candidate. No runtime import or environment activation.
const ENABLED=false;
module.exports=Object.freeze({ENABLED,create(){throw Object.assign(new Error('Return evidence unavailable'),{code:'return_evidence_unavailable'});}});

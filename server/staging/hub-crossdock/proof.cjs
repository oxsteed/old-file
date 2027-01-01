'use strict';
// No runtime route, activation environment variable or public API.
const ENABLED=false;
const unavailable=()=>Object.assign(new Error('Crossdock proof unavailable'),{code:'crossdock_proof_unavailable'});
module.exports=Object.freeze({ENABLED,create(){throw unavailable();}});

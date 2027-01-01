'use strict';
// Match the existing enforced blacklist windows. A versioned token must
// never remain valid longer than its corresponding revocation marker.
const STANDARD_ACCESS_MAX_SECONDS=15*60;
const IMPERSONATION_ACCESS_MAX_SECONDS=30*60;
function accessTokenMaxSeconds(payload){return payload?.impersonation===true?IMPERSONATION_ACCESS_MAX_SECONDS:STANDARD_ACCESS_MAX_SECONDS;}
module.exports=Object.freeze({STANDARD_ACCESS_MAX_SECONDS,IMPERSONATION_ACCESS_MAX_SECONDS,accessTokenMaxSeconds});

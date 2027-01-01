'use strict';
// This is a containment-only candidate, not approval to sell refrigerated
// transport. No verified sensor history, packaging or policy adapter exists.
// A manual point reading, recent timestamp, asserted insulation or a caller's
// "temperature ok" is never a release receipt.
const COLD_CONTAINMENT_ACTIVE=false;
const enabled=()=>COLD_CONTAINMENT_ACTIVE;
const requiresEvidence=row=>!row||!['station_station','last_mile','diaspora_barrel','merchant','document'].includes(row.service_type)||row.cold_chain!==false;
const requested=input=>input?.serviceType==='cold_chain'||Boolean(input?.coldChain);
const blocked=row=>enabled()&&requiresEvidence(row);
const bookingBlocked=input=>enabled()&&requested(input);
const reason='cold_chain_continuity_unverified';
module.exports=Object.freeze({COLD_CONTAINMENT_ACTIVE,enabled,blocked,bookingBlocked,reason});

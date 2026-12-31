'use strict';

// Internal hire correlation must never cross a bid API or socket boundary.
// It is not an authorization token, but exposing it to bidders lets
// unrelated helpers correlate the same accepted hire.
function serializeBid(bid) {
  if (!bid) return bid;
  const {hire_provenance_id,auto_rejected_hire_id,...safe}=bid;
  return safe;
}
module.exports={serializeBid};

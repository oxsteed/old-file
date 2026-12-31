'use strict';
// Test fixture models a customer review. Take the snapshot before any
// concurrent edit; do not refresh it in a race or stale-response test.
function reviewedBid(bid) {
  if(!bid?.updated_at||bid.amount_cents==null||!bid.currency_code)throw Error('Bid fixture must include complete reviewed terms');
  return {expected_bid_amount_cents:Number(bid.amount_cents),expected_bid_currency:bid.currency_code,expected_bid_updated_at:new Date(bid.updated_at).toISOString()};
}
async function reviewBid(db,id) {
  const {rows:[bid]}=await db.query('SELECT amount_cents,currency_code,updated_at FROM bids WHERE id=$1',[id]);
  return reviewedBid(bid);
}
module.exports={reviewedBid,reviewBid};

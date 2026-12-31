'use strict';

// Existing profile DTOs return arbitrary profile rows from three owner-facing
// actions. The payment-method reference is a provider-side financial
// identifier, not a UI status or last-four field. Never expose its storage
// representation; keep all other established fields and response shape.
function presentLenderProfile(row){
  if(row==null)return row;
  const {stripe_bank_payment_method_id,payment_method_encrypted,...presented}=row;
  return presented;
}
module.exports={presentLenderProfile};

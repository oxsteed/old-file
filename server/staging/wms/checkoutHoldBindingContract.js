'use strict';

// STAGED DESIGN ONLY. The canonical checkout writer does not yet persist
// this immutable order-line identity, so no present order is dispatchable.
// A future trusted checkout transaction, never client JSON, must author it.
const REQUIRED_IMMUTABLE_BINDING=Object.freeze([
  'marketplaceOrderId','marketplaceSuborderId','marketplaceOrderItemId',
  'buyerId','merchantBusinessId','merchantOwnerId','marketplaceProductId',
  'businessProductId','variantId','skuId','tenantId','clientId','custodyId','warehouseId',
  'offerId','offerRevision','holdOrderId','holdRequestId','holdFingerprint',
  'quantityBaseUnits','lot','serial','currency','minorExponent','unitMinor','lineMinor',
  'acceptedOrderTotalMinor','tenderAllocationId','checkoutRequestId',
]);

// This deliberately cannot be used as a validation/authorization API.
// Even a genuine local paid order and exactly matching hold are insufficient
// absent the canonical checkout-authored immutable binding and funding gate.
function missingBindingEvidence(issues,recordedCardState){
  return Object.freeze({
    reviewOnly:true,
    recordedCardState,
    bindingStatus:'missing_authoritative_order_item_hold_snapshot',
    missingFields:REQUIRED_IMMUTABLE_BINDING,
    issues:Object.freeze([...new Set([...issues,'checkout_binding_missing'])]),
    verifiedFunding:false,
    allocationAuthorized:false,
    dispatchAuthorized:false,
    pickupAuthorized:false,
    settlementAuthorized:false,
  });
}
module.exports={missingBindingEvidence,REQUIRED_IMMUTABLE_BINDING};

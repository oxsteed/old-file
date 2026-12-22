'use strict';

const { isValidShippingAddress } = require('./shippingService');

// MK-04: the buyer chooses how the order reaches them. Shipping
// needs a real address (tax and shipping are computed from it);
// pickup needs no address and charges no shipping. Anything else
// fails closed with a validation error instead of silently
// defaulting to an address-less shipment.
function parseFulfillment(body) {
  const method = body?.fulfillmentMethod;
  if (method !== 'shipping' && method !== 'pickup') {
    return { error: { fulfillmentMethod: 'Choose shipping or pickup' } };
  }
  if (method === 'shipping') {
    const address = body.shippingAddress;
    if (!address || !isValidShippingAddress(address)) {
      return {
        error: {
          shippingAddress: 'A complete shipping address is required for shipping',
        },
      };
    }
    const clean = {
      street: String(address.street).trim().slice(0, 200),
      city: String(address.city).trim().slice(0, 100),
      state: String(address.state || '').trim().slice(0, 50),
      zip: String(address.zip).trim().slice(0, 20),
      country: String(address.country).trim().toUpperCase().slice(0, 2),
    };
    if (clean.country.length !== 2) {
      return { error: { shippingAddress: 'Country must be a two-letter code' } };
    }
    return { method, shippingAddress: clean, pickupWindowStart: null, pickupWindowEnd: null };
  }
  let pickupWindowStart = null;
  let pickupWindowEnd = null;
  if (body.pickupWindowStart || body.pickupWindowEnd) {
    pickupWindowStart = new Date(body.pickupWindowStart);
    pickupWindowEnd = new Date(body.pickupWindowEnd);
    if (Number.isNaN(pickupWindowStart.getTime())
      || Number.isNaN(pickupWindowEnd.getTime())
      || pickupWindowEnd <= pickupWindowStart) {
      return { error: { pickupWindow: 'Pickup window end must be after its start' } };
    }
  }
  return { method, shippingAddress: null, pickupWindowStart, pickupWindowEnd };
}


module.exports = { parseFulfillment };

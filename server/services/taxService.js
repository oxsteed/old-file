'use strict';

/**
 * Collectible-only checkout tax wrapper over checkoutTaxEngine.
 * The legacy invented-rate helpers (8% default for unknown
 * jurisdictions) are deleted: no caller may price tax from a guess.
 * Callers that can display an honest estimate use
 * quoteCheckoutTax from checkoutTaxEngine directly.
 */

const { US_STATE_TAX_RATES } = require('./taxRates');

function calculateCheckoutTax(subtotalCents, address = {}) {
  const { quoteCheckoutTax, assertCollectibleTax } = require('./checkoutTaxEngine');
  const snapshot = quoteCheckoutTax({
    lines: [{
      amountCents: subtotalCents,
      sellerCountry: address.sellerCountry || null,
      sellerTcaRegistered: address.sellerTcaRegistered ?? null,
      isDigital: address.isDigital === true,
    }],
    destination: address,
    promoDiscountCents: address.promoDiscountCents || 0,
    promoFundedBy: address.promoFundedBy || null,
  });
  return assertCollectibleTax(snapshot).taxCents;
}

module.exports = { calculateCheckoutTax, US_STATE_TAX_RATES };

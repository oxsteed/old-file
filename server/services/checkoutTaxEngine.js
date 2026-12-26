'use strict';

/**
 * Checkout tax engine (batch A, 2026-12-23).
 *
 * Long-term system: one funding-source-aware tax quote whose full
 * snapshot is persisted on the order, replacing the gross-subtotal
 * rate lookup that could not tell who funded a discount.
 *
 * Funding-source rule (collect gross when reimbursed):
 * - Platform-funded promo: the seller is reimbursed the gross price,
 *   so tax is collected on the GROSS subtotal.
 * - Seller/restaurant/merchant-funded promo: the seller's price is
 *   the net amount, so tax is collected on the NET subtotal.
 * - Bonus Credit / main Credit tender is a payment method, never a
 *   price reduction: it never reduces the taxable base.
 * - A discount with unknown funding fails closed; guessing gross vs
 *   net either over-collects from the buyer or under-remits.
 *
 * Haiti (TCA, Taxe sur le Chiffre d'Affaires, 10% standard rate):
 * - Domestic (every seller in HT, destination HT): final TCA per
 *   seller. A seller under the franchise threshold charges no TCA, so
 *   the seller's declared registration status decides per line;
 *   unknown status fails closed instead of inventing a charge.
 * - Cross-border into HT (any seller outside HT or unknown): the
 *   import TCA base is customs value plus duties/levies, which
 *   checkout cannot prove, so the quote is an honest ESTIMATE only
 *   (duties excluded) and is never collectible as a final tax.
 * - Digital lines into HT are counsel-gated: no counsel clearance is
 *   on record for digital-services TCA treatment, so checkout fails
 *   closed rather than guessing a place-of-supply rule.
 *
 * US destination keeps the known-state sales-tax table (D-3169:
 * unknown state/country refuses, never an invented rate).
 */

const { AppError } = require('../middleware/errorHandler');
const { US_STATE_TAX_RATES } = require('./taxRates');

const HAITI_TCA_RATE_BP = 1000; // 10%
const SELLER_FUNDED = new Set(['seller', 'restaurant', 'merchant', 'business']);
const KNOWN_FUNDING = new Set(['platform', ...SELLER_FUNDED]);

function taxError(code, message) {
  return new AppError(message, 409, code);
}

function intCents(value, field) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) {
    throw taxError('checkout_tax_invalid', `Tax quote ${field} is invalid`);
  }
  return n;
}

function countryOf(value) {
  const c = String(value || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(c) ? c : null;
}

/** Allocate a seller-funded discount across lines pro-rata, largest
 *  remainder, so per-line net bases sum exactly to gross - discount. */
function allocateDiscount(lines, discountCents, grossCents) {
  if (!discountCents || !grossCents) return lines.map(() => 0);
  const shares = lines.map((line, index) => {
    const exact = (BigInt(discountCents) * BigInt(line.amountCents));
    return { index, floor: Number(exact / BigInt(grossCents)), rem: exact % BigInt(grossCents) };
  });
  let allocated = shares.reduce((sum, s) => sum + s.floor, 0);
  shares.sort((a, b) => (a.rem === b.rem ? a.index - b.index : a.rem > b.rem ? -1 : 1));
  const out = lines.map((_, i) => shares.find((s) => s.index === i).floor);
  for (const share of shares) {
    if (allocated >= discountCents) break;
    out[share.index] += 1;
    allocated += 1;
  }
  return out;
}

function quoteCheckoutTax({
  lines,
  destination = {},
  promoDiscountCents = 0,
  promoFundedBy = null,
  bonusPaidMinor = 0,
  creditPaidMinor = 0,
} = {}) {
  if (!Array.isArray(lines) || !lines.length) {
    throw taxError('checkout_tax_invalid', 'Tax quote needs at least one line');
  }
  const normLines = lines.map((line) => ({
    amountCents: intCents(line.amountCents, 'line amount'),
    sellerCountry: countryOf(line.sellerCountry),
    sellerTcaRegistered: line.sellerTcaRegistered === true ? true
      : line.sellerTcaRegistered === false ? false : null,
    isDigital: line.isDigital === true,
  }));
  const grossSubtotalCents = normLines.reduce((sum, l) => sum + l.amountCents, 0);
  const discountCents = intCents(promoDiscountCents, 'promo discount');
  if (discountCents > grossSubtotalCents) {
    throw taxError('checkout_tax_invalid', 'Promo discount exceeds the subtotal');
  }
  const fundedBy = promoFundedBy == null ? null : String(promoFundedBy).trim().toLowerCase();
  if (discountCents > 0 && !KNOWN_FUNDING.has(fundedBy)) {
    throw taxError('checkout_tax_funding_unknown',
      'Tax cannot be calculated until the promo funding source is known');
  }
  const sellerFunded = discountCents > 0 && SELLER_FUNDED.has(fundedBy);
  const platformFunded = discountCents > 0 && fundedBy === 'platform';
  const allocations = allocateDiscount(
    normLines, sellerFunded ? discountCents : 0, grossSubtotalCents);
  const lineBases = normLines.map((line, i) => line.amountCents - allocations[i]);
  const taxableBaseCents = lineBases.reduce((sum, b) => sum + b, 0);

  const destinationCountry = countryOf(destination.country);
  const destinationState = String(destination.state || '').trim().toUpperCase() || null;
  const sellerCountries = [...new Set(normLines.map((l) => l.sellerCountry))];
  const hasDigital = normLines.some((l) => l.isDigital);

  let kind; let rateBp; let taxCents; let isEstimate = false; let collectible = true;
  let dutiesExcluded = false; let mixedFranchise = false;

  if (destinationCountry === 'HT' && hasDigital) {
    throw taxError('checkout_digital_tax_counsel_gated',
      'Digital items cannot be checked out for Haiti yet; tax treatment is pending counsel review');
  }

  if (destinationCountry === 'US'
    && destinationState
    && Object.prototype.hasOwnProperty.call(US_STATE_TAX_RATES, destinationState)) {
    kind = 'us_sales_tax';
    rateBp = Math.round(US_STATE_TAX_RATES[destinationState] * 10000);
    taxCents = Math.round((taxableBaseCents * rateBp) / 10000);
  } else if (destinationCountry === 'HT'
    && normLines.every((l) => l.sellerCountry === 'HT')) {
    if (normLines.some((l) => l.sellerTcaRegistered === null)) {
      throw taxError('checkout_tax_seller_status_unknown',
        'Tax cannot be calculated until the seller confirms their Haiti TCA status');
    }
    kind = 'haiti_tca_domestic';
    const registered = normLines.map((l) => l.sellerTcaRegistered);
    mixedFranchise = registered.some(Boolean) && registered.some((r) => !r);
    rateBp = mixedFranchise ? null : (registered[0] ? HAITI_TCA_RATE_BP : 0);
    taxCents = normLines.reduce((sum, line, i) => sum
      + (line.sellerTcaRegistered
        ? Math.round((lineBases[i] * HAITI_TCA_RATE_BP) / 10000) : 0), 0);
  } else if (destinationCountry === 'HT') {
    // Cross-border import: honest estimate only. The real import TCA
    // base includes customs duties/levies checkout cannot prove, so
    // this number is labelled, never collected as final tax.
    kind = 'haiti_tca_cross_border_estimate';
    rateBp = HAITI_TCA_RATE_BP;
    taxCents = Math.round((taxableBaseCents * HAITI_TCA_RATE_BP) / 10000);
    isEstimate = true;
    collectible = false;
    dutiesExcluded = true;
  } else {
    throw taxError('checkout_tax_unavailable',
      'Tax cannot be calculated for this destination yet; checkout is unavailable for this address');
  }

  return Object.freeze({
    version: 1,
    kind,
    destinationCountry,
    destinationState,
    sellerCountries,
    rateBp,
    grossSubtotalCents,
    netSubtotalCents: grossSubtotalCents - discountCents,
    promoDiscountCents: discountCents,
    promoFundedBy: discountCents > 0 ? fundedBy : null,
    // Platform-funded: seller reimbursed gross, tax collected gross.
    collectGross: platformFunded,
    reimbursedGrossCents: platformFunded ? discountCents : 0,
    taxableBaseCents,
    taxCents,
    isEstimate,
    collectible,
    dutiesExcluded,
    mixedFranchise,
    hasDigital,
    // Tender funding sources: payment, never a base reduction.
    bonusPaidMinor: intCents(bonusPaidMinor, 'bonus tender'),
    bonusFundingSource: Number(bonusPaidMinor) > 0 ? 'platform_bonus' : null,
    creditPaidMinor: intCents(creditPaidMinor, 'credit tender'),
    creditFundingSource: Number(creditPaidMinor) > 0 ? 'oxsteed_credit' : null,
    tenderReducesTaxBase: false,
    lineBasesCents: lineBases,
  });
}

/** Gate: only a final, collectible quote may price a payable total. */
function assertCollectibleTax(snapshot) {
  if (!snapshot || snapshot.collectible !== true || snapshot.isEstimate) {
    throw taxError('checkout_tax_estimate_only',
      'Tax for this destination is an estimate only; checkout is unavailable until final tax can be calculated');
  }
  return snapshot;
}

module.exports = {
  HAITI_TCA_RATE_BP,
  quoteCheckoutTax,
  assertCollectibleTax,
};

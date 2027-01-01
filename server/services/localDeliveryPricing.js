'use strict';

const AppError = require('../utils/appError');
const { currentRule } = require('../pricing/pricingRegistry');
const baseline = require('../pricing/operationalPolicySpecs/local_delivery').defaults;

// Launch pricing for simple point-to-point delivery. Keep this model small and
// transparent until OxSteed has enough completed trips to calibrate by market.
// Values are intentionally centralized so operators can tune them without
// changing the delivery workflow or payment records.
const PRICING_VERSION = 'local-delivery-v1';const DEFAULTS = Object.freeze({
  minimumFareCents: baseline.minimumFareCents,
  baseFareCents: baseline.baseFareCents,
  includedMiles: baseline.includedMiles,
  extraMileCents: baseline.extraMileCents,
  // Platform fee lives in the pricing registry (delivery channel);
  // these mirrors are only the seed fallback shape.
  platformFeeRate: 0.12,
  platformFeeMinimumCents: 299,
  driverShareRate: baseline.driverShareBps / 10000,
  driverMinimumCents: baseline.driverMinimumCents,
  demandMultiplier: baseline.demandBps / 10000,
  quoteTtlMinutes: baseline.quoteTtlMinutes,
});

const PACKAGE_TYPES = Object.freeze({
  small: Object.freeze({ maxWeightLbs: baseline.smallMaxWeightLbs, surchargeCents: baseline.smallSurchargeCents }),
  medium: Object.freeze({ maxWeightLbs: baseline.mediumMaxWeightLbs, surchargeCents: baseline.mediumSurchargeCents }),
  large: Object.freeze({ maxWeightLbs: baseline.largeMaxWeightLbs, surchargeCents: baseline.largeSurchargeCents }),
  oversized: Object.freeze({ maxWeightLbs: baseline.oversizedMaxWeightLbs, surchargeCents: baseline.oversizedSurchargeCents }),
});

const SERVICE_LEVELS = Object.freeze({
  standard: Object.freeze({ multiplier: baseline.standardMultiplierBps / 10000, label: 'standard' }),
  same_day: Object.freeze({ multiplier: baseline.sameDayMultiplierBps / 10000, label: 'same_day' }),
  rush: Object.freeze({ multiplier: baseline.rushMultiplierBps / 10000, label: 'rush' }),
});

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function cents(value) {
  return Math.max(0, Math.round(finiteNumber(value)));
}

function dollars(value) {
  return Number((cents(value) / 100).toFixed(2));
}

function normalizePackageType(value) {
  return Object.prototype.hasOwnProperty.call(PACKAGE_TYPES, value) ? value : 'small';
}

function normalizeServiceLevel(value) {
  return Object.prototype.hasOwnProperty.call(SERVICE_LEVELS, value) ? value : 'standard';
}

function resolveDemandMultiplier(value = DEFAULTS.demandMultiplier) {
  // Demand can only add a bounded premium. It can never make a quote cheaper
  // and is not accepted from a customer as an arbitrary price override.
  return Math.min(Math.max(finiteNumber(value, DEFAULTS.demandMultiplier), 1), 1.5);
}

// Only a server-loaded reviewed policy may supply these terms. The old
// synchronous calculator/config interface remains intact for callers and
// the gate-off default path retains its exact legacy rounding.
function policyRules(policy) {
  if (!policy || policy.source !== 'reviewed') return { packages: PACKAGE_TYPES, services: SERVICE_LEVELS, config: DEFAULTS };
  const v=policy.values;
  const packages=Object.fromEntries(Object.keys(PACKAGE_TYPES).map(k=>[k,{maxWeightLbs:v[k+'MaxWeightLbs'],surchargeCents:v[k+'SurchargeCents']}]));
  const services={standard:{multiplier:v.standardMultiplierBps/10000},same_day:{multiplier:v.sameDayMultiplierBps/10000},rush:{multiplier:v.rushMultiplierBps/10000}};
  return { packages,services,config:{...DEFAULTS,minimumFareCents:v.minimumFareCents,baseFareCents:v.baseFareCents,includedMiles:v.includedMiles,extraMileCents:v.extraMileCents,driverShareRate:v.driverShareBps/10000,driverMinimumCents:v.driverMinimumCents,demandMultiplier:v.demandBps/10000,quoteTtlMinutes:v.quoteTtlMinutes} };
}

function calculateLocalDeliveryPrice({
  distanceMiles,
  packageType = 'small',
  weightLbs = 0,
  serviceLevel = 'standard',
  demandMultiplier = DEFAULTS.demandMultiplier,
  tollsCents = 0,
  parkingCents = 0,
  config = DEFAULTS,
  operationalPolicy = null,
  previewFareOnly = false,
} = {}) {
  const miles = Math.max(0, finiteNumber(distanceMiles));
  const normalizedPackage = normalizePackageType(packageType);
  const normalizedService = normalizeServiceLevel(serviceLevel);
  const reviewed=operationalPolicy?.source==='reviewed';
  const rules=policyRules(operationalPolicy);
  const packageRule = rules.packages[normalizedPackage];
  const serviceRule = rules.services[normalizedService];
  if(reviewed){config=rules.config;demandMultiplier=config.demandMultiplier;}
  const weight = Math.max(0, finiteNumber(weightLbs));

  if (weight > packageRule.maxWeightLbs) {
    throw new AppError(`Weight exceeds the ${normalizedPackage} package limit`, 400, 'delivery_weight_exceeds_package_limit', { maxWeightLbs: packageRule.maxWeightLbs });
  }

  const extraMiles = Math.max(0, miles - finiteNumber(config.includedMiles, DEFAULTS.includedMiles));
  const distanceCents = Math.ceil(extraMiles * finiteNumber(config.extraMileCents, DEFAULTS.extraMileCents));
  const baseCents = cents(config.baseFareCents ?? DEFAULTS.baseFareCents);
  const packageSurchargeCents = cents(packageRule.surchargeCents);
  const distanceSubtotalCents = baseCents + distanceCents + packageSurchargeCents;
  const ceilBps=(minor,bps)=>Number((BigInt(minor)*BigInt(bps)+9999n)/10000n);
  const v=operationalPolicy?.values;
  const serviceBps=reviewed?({standard:v.standardMultiplierBps,same_day:v.sameDayMultiplierBps,rush:v.rushMultiplierBps})[normalizedService]:null;
  const serviceAdjustedCents = reviewed?ceilBps(distanceSubtotalCents,serviceBps):Math.ceil(distanceSubtotalCents * serviceRule.multiplier);
  const demandAdjustedCents = reviewed?ceilBps(serviceAdjustedCents,v.demandBps):Math.ceil(serviceAdjustedCents * resolveDemandMultiplier(demandMultiplier));
  const deliverySubtotalCents = Math.max(cents(config.minimumFareCents ?? DEFAULTS.minimumFareCents), demandAdjustedCents);
  const driverPayoutCents = Math.max(
    cents(config.driverMinimumCents ?? DEFAULTS.driverMinimumCents),
    reviewed?Number((BigInt(deliverySubtotalCents)*BigInt(v.driverShareBps)+5000n)/10000n):Math.round(deliverySubtotalCents * finiteNumber(config.driverShareRate, DEFAULTS.driverShareRate)),
  );
  // Admin illustration intentionally omits the separately governed platform
  // fee and pass-through costs. It cannot be mistaken for a bookable total.
  if(previewFareOnly)return {currency:'USD',baseFareCents:baseCents,distanceCents,packageSurchargeCents,serviceAndDemandAdjustmentCents:demandAdjustedCents-distanceSubtotalCents,minimumFareAdjustmentCents:deliverySubtotalCents-demandAdjustedCents,deliverySubtotalCents,driverPayoutCents,platformFeeIncluded:false};
  const deliveryRule = currentRule('delivery', { currency: 'USD' });
  const platformFeeCents = Math.max(
    deliveryRule.minMinorUsd || 0,
    Math.ceil(deliverySubtotalCents * ((deliveryRule.rateBps || 0) / 10000)),
  );
  const passThroughCents = cents(tollsCents) + cents(parkingCents);
  const customerTotalCents = deliverySubtotalCents + platformFeeCents + passThroughCents;

  return {
    pricingVersion: reviewed ? PRICING_VERSION+'/op-'+operationalPolicy.version : PRICING_VERSION,
    ...(reviewed?{operationalPolicyVersion:operationalPolicy.version,packageLimitLbs:packageRule.maxWeightLbs,serviceMultiplier:serviceRule.multiplier}:{}),
    currency: 'USD',
    packageType: normalizedPackage,
    serviceLevel: normalizedService,
    distanceMiles: Number(miles.toFixed(2)),
    includedMiles: finiteNumber(config.includedMiles, DEFAULTS.includedMiles),
    demandMultiplier: resolveDemandMultiplier(demandMultiplier),
    breakdown: {
      baseFare: dollars(baseCents),
      distance: dollars(distanceCents),
      packageSurcharge: dollars(packageSurchargeCents),
      serviceLevelAdjustment: dollars(demandAdjustedCents - distanceSubtotalCents),
      tolls: dollars(tollsCents),
      parking: dollars(parkingCents),
      deliverySubtotal: dollars(deliverySubtotalCents),
      platformFee: dollars(platformFeeCents),
      driverPayout: dollars(driverPayoutCents),
      customerTotal: dollars(customerTotalCents),
    },
    cents: {
      deliverySubtotal: deliverySubtotalCents,
      platformFee: platformFeeCents,
      passThrough: passThroughCents,
      driverPayout: driverPayoutCents,
      customerTotal: customerTotalCents,
    },
    quoteTtlMinutes: Number(config.quoteTtlMinutes ?? DEFAULTS.quoteTtlMinutes),
  };
}

function milesFromMeters(distanceMeters) {
  return Math.max(0, finiteNumber(distanceMeters) / 1609.344);
}

module.exports = {
  DEFAULTS,
  PACKAGE_TYPES,
  PRICING_VERSION,
  SERVICE_LEVELS,
  calculateLocalDeliveryPrice,
  policyRules,
  milesFromMeters,
  normalizePackageType,
  normalizeServiceLevel,
};

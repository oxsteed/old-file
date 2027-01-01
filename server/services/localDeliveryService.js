'use strict';

const AppError = require('../utils/appError');
const geoRouteProvider = require('./geoRouteProviderService');
const pool=require('../db');
const {loadOperationalPolicy}=require('../pricing/operationalPolicies');
const {
  calculateLocalDeliveryPrice,
  milesFromMeters,
  normalizePackageType,
  normalizeServiceLevel,
  policyRules,
} = require('./localDeliveryPricing');

function finiteCoordinate(value, min, max) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

function normalizePoint(point) {
  const lat = finiteCoordinate(point?.lat ?? point?.latitude, -90, 90);
  const lng = finiteCoordinate(point?.lng ?? point?.longitude, -180, 180);
  return lat === null || lng === null ? null : { lat, lng };
}

function haversineMiles(origin, destination) {
  const radians = (value) => value * Math.PI / 180;
  const dLat = radians(destination.lat - origin.lat);
  const dLng = radians(destination.lng - origin.lng);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(origin.lat)) * Math.cos(radians(destination.lat)) * Math.sin(dLng / 2) ** 2;
  return (6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))) * 0.621371;
}

async function estimateRoute(origin, destination) {
  const route = await geoRouteProvider.calculateRoute({
    origin: [origin.lng, origin.lat],
    destination: [destination.lng, destination.lat],
    travelMode: 'Car',
  });
  if (route?.distanceMeters > 0) {
    const distanceMiles = milesFromMeters(route.distanceMeters);
    return {
      provider: route.provider || 'route_provider',
      distanceMiles,
      durationMinutes: route.durationSeconds
        ? Math.max(1, Math.ceil(route.durationSeconds / 60))
        : Math.max(1, Math.ceil((distanceMiles / 25) * 60)),
      fallback: Boolean(route.fallback),
    };
  }

  const distanceMiles = haversineMiles(origin, destination);
  return {
    provider: 'haversine',
    distanceMiles,
    // Conservative local estimate used only when no road-routing provider is configured.
    durationMinutes: Math.max(1, Math.ceil((distanceMiles / 25) * 60)),
    fallback: true,
  };
}

async function calculateLocalDeliveryQuote(input = {}, {operationalPolicy=null}={}) {
  const origin = normalizePoint(input.origin);
  const destination = normalizePoint(input.destination);
  if (!origin || !destination) {
    throw new AppError('Pickup and drop-off coordinates are required', 400, 'delivery_coordinates_required');
  }
  if (!String(input.originAddress || '').trim() || !String(input.destinationAddress || '').trim()) {
    throw new AppError('Pickup and drop-off addresses are required', 400, 'delivery_addresses_required');
  }

  const packageType = normalizePackageType(input.packageType);
  const serviceLevel = normalizeServiceLevel(input.serviceLevel);
  const weightLbs = Math.max(0, Number(input.weightLbs) || 0);
  const policy=operationalPolicy||await loadOperationalPolicy(pool,'local_delivery');
  const rules=policyRules(policy);
  if (weightLbs > rules.packages[packageType].maxWeightLbs) {
    throw new AppError(`Weight exceeds the ${packageType} package limit`, 400, 'delivery_weight_exceeds_package_limit');
  }

  const route = await estimateRoute(origin, destination);
  const pricing = calculateLocalDeliveryPrice({
    distanceMiles: route.distanceMiles,
    packageType,
    weightLbs,
    serviceLevel,
    operationalPolicy:policy,
  });
  return {
    origin,
    destination,
    route,
    pricing,
    packageType,
    serviceLevel,
    weightLbs,
    packageLimitLbs: rules.packages[packageType].maxWeightLbs,
    serviceMultiplier: rules.services[serviceLevel].multiplier,
  };
}

module.exports = {
  calculateLocalDeliveryQuote,
  estimateRoute,
  haversineMiles,
  normalizePoint,
};

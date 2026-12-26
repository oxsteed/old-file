'use strict';

// Explicit franchise store-to-agreement mapping (design-review item 44).
//
// A location maps to exactly one launched franchise agreement through
// franchise_location_agreements — never through city/region string
// matching. Reporting reads this table; a location with no row reports
// as unmapped (fail closed), never string-matched. The royalty accrual
// for revenue that belongs to a store (food orders, which carry a
// location_id) reads the same table; revenue that is only a territory
// point (jobs, marketplace shipping addresses, Direct bookings) has no
// store to map and keeps the deterministic territory match in
// franchiseRoyaltyService.findTerritoryAgreement.
//
// Grain: one agreement per location (UNIQUE location_id). A location
// belongs to one restaurant and nothing lets it belong to two
// agreements; two stores of one restaurant in different cities can
// belong to different franchisees, so restaurant-level would be wrong.

const AppError = require('../utils/appError');

const LAUNCHED_AGREEMENT = `
  FROM franchise_location_agreements fla
  JOIN franchise_agreements fagr ON fagr.id = fla.agreement_id
  JOIN franchise_applications fa ON fa.id = fagr.application_id
 WHERE fa.status = 'launched'`;

function agreementRow(row) {
  if (!row) return null;
  return {
    agreementId: String(row.agreement_id),
    applicationId: String(row.application_id),
    ownerUserId: row.owner_user_id || null,
    royaltyBps: Number(row.royalty_bps || 0),
    marketingFeeBps: Number(row.marketing_fee_bps || 0),
    initialFeeCents: row.initial_fee_cents == null ? null : Number(row.initial_fee_cents),
    currency: row.currency || null,
    territoryExclusive: row.territory_exclusive === true,
    territoryCity: row.desired_city || null,
    territoryRegion: row.desired_region || null,
    mappingSource: row.mapping_source || null,
    mappingAmbiguous: row.mapping_ambiguous === true,
    ambiguousCandidateCount: Number(row.ambiguous_candidate_count || 0),
  };
}

// The explicit agreement for one location, or null when unmapped (or
// when the mapped agreement is no longer launched — fail closed, the
// store surfaces as unmapped rather than attributing to a dead deal).
async function findLocationAgreement(client, locationId) {
  const id = Number(locationId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const { rows } = await client.query(
    `SELECT fagr.id AS agreement_id, fagr.application_id,
            fa.owner_user_id, fagr.royalty_bps, fagr.marketing_fee_bps,
            fagr.initial_fee_cents, fagr.currency, fagr.territory_exclusive,
            fa.desired_city, fa.desired_region,
            fla.source AS mapping_source, fla.ambiguous AS mapping_ambiguous,
            fla.ambiguous_candidate_count
       ${LAUNCHED_AGREEMENT}
        AND fla.location_id = $1`,
    [id]
  );
  return agreementRow(rows[0]);
}

// Resolve the exact locations from already authorized restaurant/location
// grants. Assigned ids are paired with their restaurant, never broadcast to
// the whole brand. Empty assignment lists are not an all-store wildcard.
async function loadBrandLocations(client, brandId, accessible = null) {
  const params = [Number(brandId)];
  let filter = '';
  if (accessible != null) {
    const allRestaurantIds = [];
    const assignedRestaurantIds = [];
    const assignedLocationIds = [];
    for (const { restaurant, scope } of accessible) {
      const id = Number(restaurant.id);
      if (scope?.mode === 'all') allRestaurantIds.push(id);
      else if (scope?.mode === 'assigned') {
        for (const locationId of scope.location_ids) {
          assignedRestaurantIds.push(id);
          assignedLocationIds.push(Number(locationId));
        }
      }
    }
    params.push(allRestaurantIds, assignedRestaurantIds, assignedLocationIds);
    filter = ` AND (fr.id = ANY($2::bigint[])
      OR (fr.id, loc.id) IN (SELECT * FROM unnest($3::bigint[], $4::bigint[])))`;
  }
  const { rows } = await client.query(
    `SELECT loc.id AS location_id, loc.name AS location_name,
            loc.address_city, loc.address_state,
            fr.id AS restaurant_id, fr.display_name AS restaurant_name
       FROM restaurant_locations loc
       JOIN food_restaurants fr ON fr.id = loc.restaurant_id
      WHERE fr.brand_id = $1 AND loc.status <> 'archived'${filter}
      ORDER BY fr.display_name ASC, fr.id ASC, loc.is_primary DESC, loc.id ASC`,
    params
  );
  return rows;
}

// No brand FK exists on a launched agreement. Keep the prior global
// launched-choice policy only for callers authorized across the entire
// brand with all-store scope, and only if there are authorized locations.
// Otherwise candidate terms must have an explicit relationship: mapped to
// an authorized location or linked to the business of an all-store
// authorized restaurant. Assigned scope alone does not authorize business-
// wide linked agreements. Never infer from territory strings or owner id.
async function resolveBrandMappingScope(client, { brandId, accessible }) {
  const locations = await loadBrandLocations(client, brandId, accessible);
  const locationIds = locations.map((row) => Number(row.location_id));
  const restaurantIds = new Set(locations.map((row) => Number(row.restaurant_id)));
  const allEntries = accessible.filter((entry) => entry.scope?.mode === 'all');
  const allRestaurantIds = allEntries.map((entry) => Number(entry.restaurant.id));
  const linkedBusinessIds = [...new Set(allEntries
    .filter((entry) => restaurantIds.has(Number(entry.restaurant.id)))
    .map((entry) => Number(entry.restaurant.business_id)))];
  let fullBrand = false;
  if (locationIds.length && allRestaurantIds.length) {
    const { rows: [row] } = await client.query(
      `SELECT NOT EXISTS (
         SELECT 1 FROM food_restaurants
          WHERE brand_id = $1 AND NOT (id = ANY($2::bigint[]))
       ) AS full_brand`,
      [Number(brandId), allRestaurantIds]
    );
    fullBrand = row?.full_brand === true;
  }
  return { locations, locationIds, linkedBusinessIds, fullBrand };
}

function agreementScopeFilter(scope, params) {
  if (!scope || scope.fullBrand) return '';
  params.push(scope.locationIds, scope.linkedBusinessIds);
  return ` AND (EXISTS (
    SELECT 1 FROM franchise_location_agreements allowed_mapping
     WHERE allowed_mapping.agreement_id = fagr.id
       AND allowed_mapping.location_id = ANY($${params.length - 1}::bigint[])
  ) OR fa.linked_business_id = ANY($${params.length}::bigint[]))`;
}

// Advertise only controls whose target and choices are present in both
// the current read result and independently resolved settings.manage scope.
// The mutation endpoints still recompute that scope, so this is UI metadata,
// not an authorization token. Query only IDs that are already read-visible.
async function intersectWritableMappingScope(client, { readResult, writeScope }) {
  const visibleLocationIds = new Set([
    ...readResult.mappings.map((row) => row.locationId),
    ...readResult.unmappedStores.map((row) => row.locationId),
  ]);
  const writableLocationIds = [...new Set((writeScope?.locationIds || [])
    .filter((id) => Number.isSafeInteger(id) && id > 0 && visibleLocationIds.has(id)))];
  const visibleAgreementIds = [...new Set(readResult.agreements
    .map((row) => row.agreementId)
    .filter((id) => typeof id === 'string' && id.trim().length > 0))];
  if (!writableLocationIds.length || !visibleAgreementIds.length) {
    return { writableLocationIds, writableAgreementIds: [] };
  }
  const params = [visibleAgreementIds];
  const filter = agreementScopeFilter(writeScope, params);
  const { rows } = await client.query(
    `SELECT fagr.id AS agreement_id
       FROM franchise_agreements fagr
       JOIN franchise_applications fa ON fa.id = fagr.application_id
      WHERE fagr.id = ANY($1::uuid[]) AND fa.status = 'launched'${filter}`,
    params
  );
  const writable = new Set(rows.map((row) => String(row.agreement_id)));
  return {
    writableLocationIds,
    writableAgreementIds: visibleAgreementIds.filter((id) => writable.has(id)),
  };
}

// Authorized stores with their explicit mapping (or lack of one), and
// only the launched agreements eligible for assignment in this read scope.
// Direct internal service callers may retain the legacy full-brand path.
async function listBrandLocationAgreements(client, { brandId, scope = null } = {}) {
  const locations = scope ? scope.locations : await loadBrandLocations(client, brandId);
  if (scope && locations.length === 0) {
    return { mappings: [], unmappedStores: [], agreements: [], scope: { locationsScoped: true } };
  }
  const mappings = [];
  const unmappedStores = [];
  for (const location of locations) {
    const agreement = await findLocationAgreement(client, Number(location.location_id));
    const store = {
      locationId: Number(location.location_id),
      locationName: location.location_name,
      restaurantId: Number(location.restaurant_id),
      restaurantName: location.restaurant_name,
      city: location.address_city || null,
      region: location.address_state || null,
    };
    if (agreement) mappings.push({ ...store, agreement });
    else unmappedStores.push(store);
  }
  const params = [];
  const agreementFilter = agreementScopeFilter(scope, params);
  const { rows: agreements } = await client.query(
    `SELECT fagr.id AS agreement_id, fa.id AS application_id,
            fa.owner_user_id, fa.desired_city, fa.desired_region,
            fagr.royalty_bps, fagr.marketing_fee_bps,
            fagr.initial_fee_cents, fagr.currency, fagr.territory_exclusive
       FROM franchise_agreements fagr
       JOIN franchise_applications fa ON fa.id = fagr.application_id
      WHERE fa.status = 'launched'${agreementFilter}
      ORDER BY fa.desired_city ASC NULLS LAST, fa.desired_region ASC NULLS LAST, fa.id ASC`,
    params
  );
  return {
    mappings,
    unmappedStores,
    ...(scope ? { scope: { locationsScoped: true } } : {}),
    agreements: agreements.map((row) => ({
      agreementId: String(row.agreement_id),
      applicationId: String(row.application_id),
      ownerUserId: row.owner_user_id || null,
      territoryCity: row.desired_city || null,
      territoryRegion: row.desired_region || null,
      royaltyBps: Number(row.royalty_bps || 0),
      marketingFeeBps: Number(row.marketing_fee_bps || 0),
      initialFeeCents: row.initial_fee_cents == null ? null : Number(row.initial_fee_cents),
      currency: row.currency || null,
      territoryExclusive: row.territory_exclusive === true,
    })),
  };
}

// Check exact scoped store membership first, then lock/recheck the
// restaurant-location relationship in the mutation transaction.
async function assertMappingStore(client, { brandId, location, scope }) {
  const scopedStore = scope?.locations.find((row) => Number(row.location_id) === location);
  if (scope && !scopedStore) {
    throw new AppError('Location not found', 404, 'location_not_found');
  }
  const { rows: [store] } = await client.query(
    `SELECT loc.id AS location_id, fr.brand_id
       FROM restaurant_locations loc
       JOIN food_restaurants fr ON fr.id = loc.restaurant_id
      WHERE loc.id = $1 AND loc.status <> 'archived'${scopedStore ? ' AND loc.restaurant_id = $2' : ''}
      FOR UPDATE OF loc, fr`,
    [location, ...(scopedStore ? [Number(scopedStore.restaurant_id)] : [])]
  );
  if (!store || Number(store.brand_id) !== Number(brandId)) {
    throw new AppError('Location not found', 404, 'location_not_found');
  }
}

// Assign (or reassign) a location to a launched agreement. A manual
// assignment clears the backfill ambiguity flag: a human has now
// decided, so the old overlap is no longer ambiguous. The location
// must belong to the brand the caller was authorized for.
async function assignLocationAgreement(client, { brandId, locationId, agreementId, actorUserId, scope = null } = {}) {
  const location = Number(locationId);
  if (!Number.isSafeInteger(location) || location <= 0) {
    throw new AppError('A valid location is required', 400, 'validation_failed');
  }
  if (typeof agreementId !== 'string' || agreementId.trim() === '') {
    throw new AppError('A valid agreement is required', 400, 'validation_failed');
  }
  await assertMappingStore(client, { brandId, location, scope });
  const agreementParams = [agreementId.trim()];
  const agreementFilter = agreementScopeFilter(scope, agreementParams);
  const { rows: [agreement] } = await client.query(
    `SELECT fagr.id AS agreement_id
       FROM franchise_agreements fagr
       JOIN franchise_applications fa ON fa.id = fagr.application_id
      WHERE fagr.id = $1 AND fa.status = 'launched'${agreementFilter}`,
    agreementParams
  );
  if (!agreement) {
    throw new AppError('Agreement not found or not launched', 404, 'agreement_not_found');
  }
  const { rows: [saved] } = await client.query(
    `INSERT INTO franchise_location_agreements
       (location_id, agreement_id, source, ambiguous, ambiguous_candidate_count, created_by, updated_at)
     VALUES ($1, $2, 'manual', FALSE, 0, $3, NOW())
     ON CONFLICT (location_id) DO UPDATE
        SET agreement_id = EXCLUDED.agreement_id,
            source = 'manual',
            ambiguous = FALSE,
            ambiguous_candidate_count = 0,
            created_by = EXCLUDED.created_by,
            updated_at = NOW()
     RETURNING location_id, agreement_id, source, ambiguous, ambiguous_candidate_count`,
    [location, agreement.agreement_id, actorUserId || null]
  );
  return {
    locationId: Number(saved.location_id),
    agreementId: String(saved.agreement_id),
    source: saved.source,
    ambiguous: saved.ambiguous === true,
    ambiguousCandidateCount: Number(saved.ambiguous_candidate_count || 0),
  };
}

// Remove a location's mapping. The store becomes unmapped and reports
// (and accrues) nothing until an operator assigns an agreement.
async function removeLocationAgreement(client, { brandId, locationId, scope = null } = {}) {
  const location = Number(locationId);
  if (!Number.isSafeInteger(location) || location <= 0) {
    throw new AppError('A valid location is required', 400, 'validation_failed');
  }
  await assertMappingStore(client, { brandId, location, scope });
  const { rowCount } = await client.query(
    'DELETE FROM franchise_location_agreements WHERE location_id = $1',
    [location]
  );
  return { locationId: location, removed: rowCount > 0 };
}

module.exports = {
  findLocationAgreement,
  resolveBrandMappingScope,
  intersectWritableMappingScope,
  listBrandLocationAgreements,
  assignLocationAgreement,
  removeLocationAgreement,
};

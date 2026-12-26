'use strict';

// Phase 8 Track E — franchise reporting (baseline gap 18, section 6).
//
// Per-store franchise reporting with conversion, and royalty/fee
// reporting from the fee terms that already exist on
// franchise_agreements — royalty_bps, marketing_fee_bps,
// initial_fee_cents, and the agreement currency. Nothing is
// invented: a royalty is store sales in the period times the stored
// basis points, and an initial fee is the stored amount. There is no
// fee schedule in the model beyond those stored terms, so there is
// nothing else to report.
//
// A store maps to its franchise agreement EXPLICITLY, through
// franchise_location_agreements (design-review item 44) — never
// through city/region string matching. When two launched agreements
// covered the same city, the old most-recently-updated-wins string
// match attributed the store (and its royalty and marketing fee) to
// the wrong franchisee. A store with no mapping reports with no
// agreement and no royalty — it is listed in `unmappedStores`, not
// dropped and never string-matched. A backfilled mapping whose old
// match was ambiguous is flagged on the store (`mappingAmbiguous`)
// and listed in `ambiguousStores` so an operator can confirm it.
//
// The royalty ACCRUAL for store revenue (food orders, which carry a
// location_id) reads the same table through
// franchiseRoyaltyService.accrueTerritoryRoyalty. Revenue that is only
// a territory point (jobs, marketplace shipping addresses, Direct
// bookings) has no store to map, so it keeps the deterministic
// territory match in franchiseRoyaltyService.findTerritoryAgreement;
// report and accrual agree wherever a store exists, and the
// territory-point path is documented there, not silently unified.
//
// Permission boundary: an HQ caller sees every store they can
// already access; a franchisee (the owner_user_id of a launched
// agreement) sees only the stores that match their own
// agreement(s); anyone else sees nothing (brand_not_found, the
// same indistinguishable 404 the brand console uses).

const AppError = require('../utils/appError');
const fx = require('./restaurantFxService');
const brandService = require('./restaurantBrandService');
const hq = require('./restaurantHQService');
const locationAgreements = require('./restaurantFranchiseLocationAgreementService');

function dateOnly(value, field = 'date') {
  const text = value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) {
    throw new AppError(`A valid ${field} (YYYY-MM-DD) is required`, 400, 'validation_failed');
  }
  return text;
}

// Agreements a user owns as franchisee: launched applications with
// a signed agreement. The owner sees only stores matching these.
async function listFranchiseeAgreements(client, userId) {
  const { rows } = await client.query(
    `SELECT fagr.id AS agreement_id,
            fa.id AS application_id,
            fa.owner_user_id,
            fa.desired_city,
            fa.desired_region,
            fagr.royalty_bps,
            fagr.marketing_fee_bps,
            fagr.initial_fee_cents,
            fagr.currency,
            fagr.territory_exclusive,
            fagr.signed_at
       FROM franchise_applications fa
       JOIN franchise_agreements fagr ON fagr.application_id = fa.id
      WHERE fa.owner_user_id = $1 AND fa.status = 'launched'`,
    [userId]
  );
  return rows;
}

// Reporting agreement for one store: the explicit mapping only.
// No city/region string fallback — an unmapped store reports as
// unmapped, never guessed. Returns the mapped agreement row or null.
async function findReportingAgreement(client, locationId) {
  return locationAgreements.findLocationAgreement(client, locationId);
}

async function getFranchiseReport(client, {
  brandId,
  accessibleRestaurantIds,
  restaurantScopes,
  from,
  to,
  franchiseeUserId = null,
} = {}) {
  const fromDate = dateOnly(from, 'from date');
  const toDate = dateOnly(to, 'to date');
  const restaurants = await brandService.listBrandRestaurants(client, brandId);
  const allowed = new Set((accessibleRestaurantIds || []).map((id) => Number(id)));
  const inScope = brandService.visibleRestaurants(restaurants.filter((row) => allowed.has(Number(row.id))), restaurantScopes);
  if (!inScope.length) throw new AppError('Brand not found', 404, 'brand_not_found');

  const franchiseeAgreements = franchiseeUserId
    ? await listFranchiseeAgreements(client, franchiseeUserId)
    : [];
  const franchiseeAgreementIds = new Set(franchiseeAgreements.map((row) => String(row.agreement_id)));

  // Agreement accrual records include territory-point events with no
  // location as well as store events. A restricted HQ read cannot safely
  // attribute the agreement-wide ledger/failure amounts to visible stores.
  // Keep the existing full-brand/worker and own-franchisee evidence path.
  const restrictedHq = restaurantScopes !== undefined && !franchiseeUserId
    && (inScope.length !== restaurants.length
      || inScope.some(row => brandService.assignedStoreIds(restaurantScopes, row.id) !== null));

  const stores = [];
  const unmappedStores = [];
  const ambiguousStores = [];
  const perCurrencySales = new Map();
  const perCurrencyRoyalty = new Map();
  const perCurrencyMarketing = new Map();
  const perCurrencyInitialFees = new Map();
  const missingCurrencies = new Set();
  const staleCurrencies = new Set();
  let maxRateAgeDays = null;
  let stalestRateDate = null;
  let convertedSalesTotal = 0;
  let convertedRoyaltyTotal = 0;
  let convertedMarketingTotal = 0;
  const agreementsSeen = new Map();
  // G-38: computed royalty per agreement per currency, for the
  // accrual-status comparison below (cents are never summed across
  // currencies: a royalty in HTG is not comparable to one in USD).
  const computedRoyaltyByAgreement = new Map();

  for (const restaurant of inScope) {
    const assignedIds = brandService.assignedStoreIds(restaurantScopes, restaurant.id);
    if (assignedIds && !assignedIds.length) continue;
    if (franchiseeUserId && !franchiseeAgreementIds.size) continue;
    // Apply the exact restaurant/location and franchisee boundaries before
    // asking the rollup service to read any sales. Explicit mapped
    // agreements are the only franchisee path; no territory text fallback.
    const locationParams = [restaurant.id];
    let locationPredicate = '';
    if (assignedIds !== null) {
      locationParams.push(assignedIds);
      locationPredicate += ` AND l.id = ANY($${locationParams.length}::bigint[])`;
    }
    if (franchiseeUserId) {
      locationParams.push(franchiseeUserId);
      locationPredicate += ` AND EXISTS (
          SELECT 1 FROM franchise_location_agreements fla
          JOIN franchise_agreements fagr ON fagr.id = fla.agreement_id
          JOIN franchise_applications fa ON fa.id = fagr.application_id
          WHERE fla.location_id = l.id AND fa.owner_user_id = $${locationParams.length}
            AND fa.status = 'launched'
        )`;
    }
    const { rows: locations } = await client.query(
      `SELECT l.id, l.name, l.address_city, l.address_state, l.currency_code, l.timezone
         FROM restaurant_locations l
        WHERE l.restaurant_id = $1 AND l.status <> 'archived'${locationPredicate}
        ORDER BY l.is_primary DESC, l.id`,
      locationParams
    );
    const agreementsByLocation = new Map();
    const visibleLocations = [];
    for (const location of locations) {
      const agreement = await findReportingAgreement(client, Number(location.id));
      // Recheck explicit ownership before any money aggregation, including
      // the initial fee (previously recorded before this filter).
      if (franchiseeUserId && (!agreement
        || String(agreement.ownerUserId) !== String(franchiseeUserId)
        || !franchiseeAgreementIds.has(String(agreement.agreementId)))) continue;
      agreementsByLocation.set(Number(location.id), agreement);
      visibleLocations.push(location);
    }
    if (!visibleLocations.length) continue;
    const locationIds = visibleLocations.map((row) => Number(row.id));
    const { salesRows } = await hq.rollupLocations(client, {
      restaurantId: Number(restaurant.id),
      locationIds,
      from: fromDate,
      to: toDate,
      timezone: restaurant.timezone || 'UTC',
    });
    const salesByLocation = new Map();
    for (const row of salesRows) {
      const key = Number(row.location_id);
      if (!salesByLocation.has(key)) salesByLocation.set(key, []);
      salesByLocation.get(key).push(row);
    }
    for (const location of visibleLocations) {
      const sales = (salesByLocation.get(Number(location.id)) || []).map((row) => ({
        currencyCode: row.currency_code,
        orderCount: Number(row.order_count || 0),
        netCollectedCents: Number(row.net_collected_cents || 0),
      }));
      // Explicit mapping only: the store's agreement comes from
      // franchise_location_agreements, never from a city/region
      // string match. No mapping means no agreement, full stop.
      const agreement = agreementsByLocation.get(Number(location.id));
      let agreementOut = null;
      let royaltyLines = [];
      if (agreement) {
        agreementOut = {
          agreementId: String(agreement.agreementId),
          ownerUserId: agreement.ownerUserId,
          royaltyBps: Number(agreement.royaltyBps || 0),
          marketingFeeBps: Number(agreement.marketingFeeBps || 0),
          initialFeeCents: agreement.initialFeeCents,
          currency: agreement.currency,
          territoryExclusive: agreement.territoryExclusive === true,
          territoryCity: agreement.territoryCity,
          territoryRegion: agreement.territoryRegion,
        };
        if (!agreementsSeen.has(String(agreementOut.agreementId))) {
          // Count the terms only once, after the store/owner boundary.
          agreementsSeen.set(String(agreementOut.agreementId), agreementOut);
          const feeCurrency = agreementOut.currency;
          if (agreementOut.initialFeeCents != null) {
            perCurrencyInitialFees.set(
              feeCurrency,
              (perCurrencyInitialFees.get(feeCurrency) || 0) + agreementOut.initialFeeCents
            );
          }
        }
        agreementOut = agreementsSeen.get(String(agreementOut.agreementId));
        // Royalty and marketing fee accrue on this store's sales in
        // the period, at the stored basis points, in the sale
        // currency. The agreement currency is the denomination of
        // the initial fee, not a conversion instruction for sales.
        royaltyLines = sales.map((sale) => {
          const royaltyCents = Math.round((sale.netCollectedCents * agreementOut.royaltyBps) / 10000);
          const marketingCents = Math.round((sale.netCollectedCents * agreementOut.marketingFeeBps) / 10000);
          return {
            currencyCode: sale.currencyCode,
            salesCents: sale.netCollectedCents,
            royaltyBps: agreementOut.royaltyBps,
            royaltyCents,
            marketingFeeBps: agreementOut.marketingFeeBps,
            marketingCents,
          };
        });
        // G-38: accumulate the period's computed royalty per
        // agreement per currency for the accrual-status check.
        if (!computedRoyaltyByAgreement.has(String(agreementOut.agreementId))) {
          computedRoyaltyByAgreement.set(String(agreementOut.agreementId), new Map());
        }
        const computedForAgreement = computedRoyaltyByAgreement.get(String(agreementOut.agreementId));
        for (const line of royaltyLines) {
          computedForAgreement.set(
            line.currencyCode,
            (computedForAgreement.get(line.currencyCode) || 0) + line.royaltyCents
          );
        }
      }
      for (const sale of sales) {
        perCurrencySales.set(sale.currencyCode, (perCurrencySales.get(sale.currencyCode) || 0) + sale.netCollectedCents);
      }
      for (const line of royaltyLines) {
        perCurrencyRoyalty.set(line.currencyCode, (perCurrencyRoyalty.get(line.currencyCode) || 0) + line.royaltyCents);
        perCurrencyMarketing.set(line.currencyCode, (perCurrencyMarketing.get(line.currencyCode) || 0) + line.marketingCents);
      }
      const storeOut = {
        restaurantId: Number(restaurant.id),
        restaurantName: restaurant.display_name,
        locationId: Number(location.id),
        locationName: location.name,
        city: location.address_city || null,
        region: location.address_state || null,
        currencyCode: location.currency_code || restaurant.currency_code || null,
        sales,
        agreement: agreementOut,
        royalty: royaltyLines,
        // No mapping: the store still reports its sales; royalty is
        // simply absent, never zero-filled from a guess. The store is
        // also listed in unmappedStores so an operator can assign it.
        noAgreement: agreementOut == null,
        mappingSource: agreement ? agreement.mappingSource : null,
        // Backfilled from an ambiguous old string match: the
        // attribution is the old winner, flagged for confirmation.
        mappingAmbiguous: agreement ? agreement.mappingAmbiguous === true : false,
      };
      if (agreementOut == null) {
        unmappedStores.push({
          locationId: storeOut.locationId,
          locationName: storeOut.locationName,
          restaurantId: storeOut.restaurantId,
          restaurantName: storeOut.restaurantName,
          city: storeOut.city,
          region: storeOut.region,
        });
      } else if (agreement.mappingAmbiguous) {
        ambiguousStores.push({
          locationId: storeOut.locationId,
          locationName: storeOut.locationName,
          restaurantId: storeOut.restaurantId,
          restaurantName: storeOut.restaurantName,
          agreementId: agreementOut.agreementId,
          ambiguousCandidateCount: agreement.ambiguousCandidateCount,
        });
      }
      stores.push(storeOut);
    }
  }

  // ── G-38: per-agreement accrual status ─────────────────────────
  // A franchisee sees a computed royalty but not whether it
  // actually accrued. The status is derived from two records, both
  // filtered to the agreements in this report (which, for the
  // franchisee view, are already only the caller's agreements):
  //   failed  — an unresolved franchise_royalty_failures row exists
  //             for the agreement. Only the count, the most recent
  //             failure time, and the failed amount are exposed;
  //             error text and source ids stay on the super-admin
  //             list (GET /super/franchise-royalty-failures).
  //   accrued — every currency's computed royalty for the period is
  //             covered by platform_ledger franchise_royalty rows
  //             for the agreement created inside the report period,
  //             or nothing was owed in the period and nothing failed.
  //   pending — royalty was computed for the period but the ledger
  //             covers less than the computed amount (including
  //             zero: accrual runs on revenue events and may not
  //             have run yet). The accrued figures are included so
  //             partial accrual is visible.
  // Limitation: franchiseRoyaltyService records accruals in the
  // ledger without a currency, so they land in the ledger's default
  // USD. A non-USD royalty may therefore read pending even when
  // accrued; the failed path is unaffected.
  const agreementIds = [...agreementsSeen.keys()];
  if (agreementIds.length && restrictedHq) {
    for (const [agreementId, agreement] of agreementsSeen) {
      agreement.computedRoyaltyByCurrency = [...(computedRoyaltyByAgreement.get(agreementId) || new Map()).entries()]
        .map(([currencyCode, amountCents]) => ({ currencyCode, amountCents }));
      agreement.accrualScope = 'unavailable_for_store_scope';
      agreement.accrualStatus = null;
      agreement.accruedRoyaltyByCurrency = null;
      agreement.failedAccrualCount = null;
      agreement.lastFailedAt = null;
      agreement.failedAmountCents = null;
    }
  } else if (agreementIds.length) {
    const { rows: failures } = await client.query(
      `SELECT agreement_id, COUNT(*)::int AS failed_count,
              MAX(created_at) AS last_failed_at,
              COALESCE(SUM(amount_cents), 0)::int AS failed_amount_cents
         FROM franchise_royalty_failures
        WHERE agreement_id = ANY($1::uuid[]) AND resolved_at IS NULL
        GROUP BY agreement_id`,
      [agreementIds]
    );
    const failureByAgreement = new Map(failures.map((row) => [String(row.agreement_id), row]));
    const { rows: accruedRows } = await client.query(
      `SELECT metadata->>'agreement_id' AS agreement_id, currency,
              COALESCE(SUM(amount_cents), 0)::int AS accrued_cents
         FROM platform_ledger
        WHERE type = 'franchise_royalty'
          AND metadata->>'agreement_id' = ANY($1::text[])
          AND created_at >= $2::timestamptz
          AND created_at < ($3::date + INTERVAL '1 day')::timestamptz
        GROUP BY metadata->>'agreement_id', currency`,
      [agreementIds, fromDate, toDate]
    );
    const accruedByAgreement = new Map();
    for (const row of accruedRows) {
      if (!accruedByAgreement.has(String(row.agreement_id))) accruedByAgreement.set(String(row.agreement_id), new Map());
      // The ledger stores its default currency lowercase ('usd');
      // sales currency codes are uppercase ('USD'). Compare in one
      // case so a USD accrual is not missed.
      accruedByAgreement.get(String(row.agreement_id)).set(String(row.currency || '').toUpperCase(), Number(row.accrued_cents || 0));
    }
    const asList = (map) => [...(map || new Map()).entries()].map(([currencyCode, amountCents]) => ({ currencyCode, amountCents }));
    for (const [agreementId, agreement] of agreementsSeen) {
      const computed = computedRoyaltyByAgreement.get(agreementId) || new Map();
      const accrued = accruedByAgreement.get(agreementId) || new Map();
      const failure = failureByAgreement.get(agreementId);
      agreement.computedRoyaltyByCurrency = asList(computed);
      agreement.accruedRoyaltyByCurrency = asList(accrued);
      if (failure) {
        agreement.accrualStatus = 'failed';
        agreement.failedAccrualCount = Number(failure.failed_count || 0);
        agreement.lastFailedAt = failure.last_failed_at ? new Date(failure.last_failed_at).toISOString() : null;
        agreement.failedAmountCents = Number(failure.failed_amount_cents || 0);
      } else if ([...computed.entries()].every(([currencyCode, cents]) => (accrued.get(currencyCode) || 0) >= cents)) {
        agreement.accrualStatus = 'accrued';
      } else {
        agreement.accrualStatus = 'pending';
      }
    }
  }

  // Empty explicitly scoped reports have no conversion. Do not read an
  // FX policy for a brand with no visible stores or present a borrowed
  // reporting currency/zero. The trusted scheduled worker retains its
  // historical empty-report behavior.
  if (stores.length === 0 && (restaurantScopes !== undefined || franchiseeUserId)) {
    return {
      brandId: Number(brandId), from: fromDate, to: toDate,
      reportingCurrency: null, rateDate: null, rateSource: null, isDefaultPolicy: null,
      missingCurrencies: [], stale: false, staleCurrencies: [], maxRateAgeDays: null, stalestRateDate: null,
      stores: [], unmappedStores: [], ambiguousStores: [], agreements: [],
      totals: {
        salesByCurrency: [], salesConvertedCents: null,
        royaltyByCurrency: [], royaltyConvertedCents: null,
        marketingFeeByCurrency: [], marketingFeeConvertedCents: null,
        initialFeesByCurrency: [], initialFeesConvertedCents: null,
      },
    };
  }
  const policy = await fx.getFxPolicy(client, { brandId });
  const rateDate = fx.resolveRateDate(policy, toDate);

  // Converted totals: sales, royalties, and marketing fees each
  // convert from their own native currency. Any currency without a
  // stored rate leaves its converted total null and is named. The
  // staleness summary is aggregated across all four conversions in
  // the breakdown's own shape (any stale line, the union of stale
  // currencies, the oldest rate's age and date), so a converted
  // franchise total built on an old rate carries the same warning
  // the HQ rollups surface — no new threshold, just carried through.
  async function convertMap(map) {
    const entries = [...map.entries()].map(([currencyCode, amountCents]) => ({ currencyCode, amountCents }));
    const converted = await fx.convertBreakdown(client, {
      entries,
      reportingCurrency: policy.reportingCurrency,
      rateDate,
      rateSource: policy.rateSource,
    });
    for (const missing of converted.missingCurrencies) missingCurrencies.add(missing);
    for (const stale of converted.staleCurrencies || []) staleCurrencies.add(stale);
    if (converted.maxRateAgeDays != null && (maxRateAgeDays == null || converted.maxRateAgeDays > maxRateAgeDays)) {
      maxRateAgeDays = converted.maxRateAgeDays;
      stalestRateDate = converted.stalestRateDate;
    }
    return converted;
  }
  const salesConverted = await convertMap(perCurrencySales);
  const royaltyConverted = await convertMap(perCurrencyRoyalty);
  const marketingConverted = await convertMap(perCurrencyMarketing);
  const initialFeeConverted = await convertMap(perCurrencyInitialFees);
  convertedSalesTotal = salesConverted.convertedTotalCents;
  convertedRoyaltyTotal = royaltyConverted.convertedTotalCents;
  convertedMarketingTotal = marketingConverted.convertedTotalCents;

  const asList = (map) => [...map.entries()].map(([currencyCode, amountCents]) => ({ currencyCode, amountCents }));
  return {
    brandId: Number(brandId),
    from: fromDate,
    to: toDate,
    reportingCurrency: policy.reportingCurrency,
    rateDate,
    rateSource: policy.rateSource,
    isDefaultPolicy: policy.isDefault,
    missingCurrencies: [...missingCurrencies],
    stale: staleCurrencies.size > 0,
    staleCurrencies: [...staleCurrencies],
    maxRateAgeDays,
    stalestRateDate,
    stores,
    unmappedStores,
    ambiguousStores,
    agreements: [...agreementsSeen.values()],
    totals: {
      salesByCurrency: asList(perCurrencySales),
      salesConvertedCents: convertedSalesTotal,
      royaltyByCurrency: asList(perCurrencyRoyalty),
      royaltyConvertedCents: convertedRoyaltyTotal,
      marketingFeeByCurrency: asList(perCurrencyMarketing),
      marketingFeeConvertedCents: convertedMarketingTotal,
      initialFeesByCurrency: asList(perCurrencyInitialFees),
      initialFeesConvertedCents: initialFeeConverted.convertedTotalCents,
    },
  };
}

module.exports = {
  getFranchiseReport,
  listFranchiseeAgreements,
  findReportingAgreement,
};

'use strict';

// Phase 6 (gap 10): plate cost / margin per dish, computed on read from the
// live recipe mappings and supplier costs so it can never go stale. The
// formula mirrors the theoretical-cost math in foodCostSummary:
//   cost = SUM(required_qty x conversion_factor x 100/yield_percent x unit_cost)
// unit_cost is stored in major units of the restaurant's currency, so the
// cost is converted to integer minor units (cents x currency precision is
// NOT assumed: every figure carries its currency_code and the margin is
// only computed when the dish price and the cost share a currency).
// Currency precision: minor-unit conversion uses the currency's exponent
// (JPY 0, BHD 3, most 2) instead of a hardcoded 100.

const { AppError } = require('../middleware/errorHandler');
// Minor-unit precision comes from the shared ISO 4217 module, never
// from a local copy: a local table drifts (it once listed only
// JPY/KRW/VND as 0-decimal and BHD/KWD/OMR/TND as 3-decimal, missing
// CLP, JOD and the rest) and silently misprices every dish in the
// missing currencies.
const { minorUnitsPerMajor } = require('../utils/currencyPrecision');

function costLine(row) {
  const required = Number(row.required_quantity) || 0;
  const conversion = Number(row.conversion_factor) || 1;
  const yieldPercent = Number(row.yield_percent) || 100;
  const unitCost = Number(row.unit_cost) || 0;
  const lineCostMajor = required * conversion * (100 / yieldPercent) * unitCost;
  return {
    inventory_item_id: Number(row.inventory_item_id),
    inventory_item_name: row.inventory_item_name,
    required_quantity: required,
    required_unit: row.required_unit || row.inventory_unit || null,
    conversion_factor: conversion,
    yield_percent: yieldPercent,
    unit_cost: unitCost,
    unit_cost_currency_code: row.unit_cost_currency_code || null,
    line_cost_major: lineCostMajor,
  };
}

function buildFoodCost({ item, restaurantCurrency, components }) {
  const currencyCode = item.currency_code || restaurantCurrency || null;
  const costCurrency = restaurantCurrency || item.currency_code || null;
  const minorUnits = costCurrency ? minorUnitsPerMajor(costCurrency) : null;
  // Mixed-currency and currency-less components are excluded, never
  // summed as restaurant currency and never assumed to be it; the dish
  // reports them and its margin stays unknown.
  const included = components.filter((line) => Boolean(costCurrency && line.unit_cost_currency_code)
    && String(line.unit_cost_currency_code).toUpperCase() === String(costCurrency).toUpperCase());
  const excluded = components.filter((line) => !included.includes(line));
  const costMajor = included.reduce((sum, line) => sum + line.line_cost_major, 0);
  const costCents = minorUnits == null ? null : Math.round(costMajor * minorUnits);
  const currencyMismatch = currencyCode !== costCurrency || excluded.length > 0;
  const priceCents = Number(item.price_cents) || 0;
  // No recipe means no cost basis: report the margin as unknown, never as
  // a 100% margin on a zero cost, or an unmapped dish looks free to make.
  const noCostBasis = components.length === 0;
  const marginCents = currencyMismatch || noCostBasis || costCents == null ? null : priceCents - costCents;
  const marginPercent = currencyMismatch || noCostBasis || priceCents <= 0
    ? null
    : Math.round(((priceCents - costCents) / priceCents) * 10000) / 100;
  return {
    menu_item_id: Number(item.id),
    name: item.name,
    price_cents: priceCents,
    currency_code: currencyCode,
    cost_cents: costCents,
    cost_currency_code: costCurrency,
    cost_major: Math.round(costMajor * 10000) / 10000,
    margin_cents: marginCents,
    margin_percent: marginPercent,
    currency_mismatch: currencyMismatch,
    excluded_mixed_currency_components: excluded.map((line) => ({
      inventory_item_id: line.inventory_item_id,
      inventory_item_name: line.inventory_item_name,
      unit_cost_currency_code: line.unit_cost_currency_code,
      line_cost_major: line.line_cost_major,
    })),
    has_mappings: components.length > 0,
    components: components.map((line) => ({
      ...line,
      line_cost_cents: minorUnits == null || !included.includes(line)
        ? null : Math.round(line.line_cost_major * minorUnits),
    })),
    computed_at: new Date().toISOString(),
  };
}

async function loadComponents(db, restaurantId, menuItemIds, locationIds = null) {
  const params = [restaurantId, menuItemIds];
  let locationFilter = '';
  if (locationIds) {
    params.push(locationIds);
    locationFilter = ` AND rii.location_id = ANY($${params.length}::bigint[])`;
  }
  const { rows } = await db.query(
    `SELECT rim.menu_item_id,
            rim.inventory_item_id,
            rii.name AS inventory_item_name,
            rii.unit AS inventory_unit,
            rim.required_quantity,
            rim.required_unit,
            rim.conversion_factor,
            rim.yield_percent,
            rii.unit_cost,
            rii.unit_cost_currency_code
       FROM restaurant_inventory_item_mappings rim
       JOIN restaurant_inventory_items rii
         ON rii.id = rim.inventory_item_id
        AND rii.restaurant_id = rim.restaurant_id
        AND rii.is_active = TRUE AND rii.deleted_at IS NULL${locationFilter}
      WHERE rim.restaurant_id = $1
        AND rim.menu_item_id = ANY($2::bigint[])
      ORDER BY rim.menu_item_id, rii.name`,
    params
  );
  const byMenuItem = new Map();
  for (const row of rows) {
    const list = byMenuItem.get(Number(row.menu_item_id)) || [];
    list.push(costLine(row));
    byMenuItem.set(Number(row.menu_item_id), list);
  }
  return byMenuItem;
}

async function computeMenuItemFoodCost(db, { restaurantId, menuItemId, locationIds = null }) {
  const { rows: [restaurant] } = await db.query(
    'SELECT currency_code FROM food_restaurants WHERE id = $1',
    [restaurantId]
  );
  if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const { rows: [item] } = await db.query(
    `SELECT id, name, price_cents, currency_code
       FROM food_menu_items
      WHERE id = $1 AND restaurant_id = $2`,
    [menuItemId, restaurantId]
  );
  if (!item) throw new AppError('Menu item not found', 404, 'menu_item_not_found');
  const components = (await loadComponents(db, restaurantId, [menuItemId], locationIds))
    .get(Number(menuItemId)) || [];
  return buildFoodCost({ item, restaurantCurrency: restaurant.currency_code, components });
}

async function listMenuFoodCosts(db, { restaurantId, locationIds = null, sort = 'margin_asc' }) {
  const { rows: [restaurant] } = await db.query(
    'SELECT currency_code FROM food_restaurants WHERE id = $1',
    [restaurantId]
  );
  if (!restaurant) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  const { rows: items } = await db.query(
    `SELECT id, name, price_cents, currency_code
       FROM food_menu_items
      WHERE restaurant_id = $1
        AND publication_status = 'published'
        AND archived_at IS NULL
      ORDER BY sort_order ASC, id ASC`,
    [restaurantId]
  );
  const byMenuItem = items.length
    ? await loadComponents(db, restaurantId, items.map((item) => Number(item.id)), locationIds)
    : new Map();
  const costs = items.map((item) => buildFoodCost({
    item,
    restaurantCurrency: restaurant.currency_code,
    components: byMenuItem.get(Number(item.id)) || [],
  }));
  const byMargin = (a, b) => {
    if (a.margin_percent == null && b.margin_percent == null) return 0;
    if (a.margin_percent == null) return 1;
    if (b.margin_percent == null) return -1;
    return a.margin_percent - b.margin_percent;
  };
  if (sort === 'margin_desc') costs.sort((a, b) => byMargin(b, a));
  else if (sort === 'margin_asc') costs.sort(byMargin);
  else if (sort === 'name') costs.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return costs;
}

module.exports = {
  computeMenuItemFoodCost,
  listMenuFoodCosts,
  minorUnitsPerMajor,
};

'use strict';

// Shared usable-stock math for restaurant inventory.
//
// On-hand quantity (restaurant_inventory_items.quantity) is the ledger
// total. Lots break that total down by expiry. Stock that predates lot
// tracking has no lot row: it is the untracked bucket, with no invented
// expiry. Usable stock is untracked plus active, unexpired lots, capped at
// on-hand so a legacy lot total above on-hand can never invent stock.
// Expired and quarantined lots are never usable: they stay on hand, visible,
// until a manager writes them off. Nothing here silently corrects a ledger.
// In-transit lots (D-2703) are staged at the destination item but on hand
// nowhere: they are excluded from lot_quantity so they cannot shrink the
// destination's untracked bucket or become usable before receiving
// confirmation credits the destination.

const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');
const { safeTimezone } = require('../utils/foodOperatingHours');

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

// Aggregate subquery over lots for one restaurant. `restaurantParam` is the
// SQL placeholder holding the restaurant id in the caller's query (for
// example '$1'). Join it as alias `lots` on inventory_item_id.
function lotTotalsSubquery(restaurantParam) {
  return `(
    SELECT inventory_item_id,
           COALESCE(SUM(quantity) FILTER (WHERE status <> 'in_transit'), 0) AS lot_quantity,
           COALESCE(SUM(quantity) FILTER (WHERE status = 'in_transit'), 0) AS in_transit_quantity,
           COALESCE(SUM(quantity) FILTER (
             WHERE status = 'active' AND (expires_at IS NULL OR expires_at > NOW())
           ), 0) AS usable_lot_quantity,
           COALESCE(SUM(quantity) FILTER (
             WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= NOW()
           ), 0) AS expired_quantity,
           COALESCE(SUM(quantity) FILTER (WHERE status = 'quarantined'), 0) AS quarantined_quantity,
           COALESCE(SUM(quantity) FILTER (
             WHERE status = 'active' AND expires_at IS NOT NULL
               AND expires_at > NOW() AND expires_at <= NOW() + INTERVAL '7 days'
           ), 0) AS expiring_soon_quantity,
           COUNT(*) FILTER (
             WHERE status = 'active' AND quantity > 0 AND expires_at IS NOT NULL
               AND expires_at > NOW() AND expires_at <= NOW() + INTERVAL '7 days'
           )::int AS expiring_soon_lots
      FROM restaurant_inventory_lots
     WHERE restaurant_id = ${restaurantParam} AND quantity > 0
     GROUP BY inventory_item_id
  )`;
}

// SQL expression for usable on-hand given item alias and lots alias.
function usableQuantitySql(itemAlias = 'i', lotsAlias = 'lots') {
  return `GREATEST(0, LEAST(${itemAlias}.quantity,
    GREATEST(0, ${itemAlias}.quantity - COALESCE(${lotsAlias}.lot_quantity, 0))
    + COALESCE(${lotsAlias}.usable_lot_quantity, 0)))`;
}

// Active reservations for one restaurant, join as alias `reserved`.
function reservedQuantitySubquery(restaurantParam) {
  return `(
    SELECT inventory_item_id, SUM(quantity) AS quantity
      FROM restaurant_inventory_order_reservations
     WHERE restaurant_id = ${restaurantParam} AND status = 'reserved'
       AND (expires_at IS NULL OR expires_at > NOW())
     GROUP BY inventory_item_id
  )`;
}

// Canonical available stock: usable minus active reservations. Every low
// summary (dashboard, reports, manager, areas, hook) uses this definition.
function availableQuantitySql(itemAlias = 'i', lotsAlias = 'lots', reservedAlias = 'reserved') {
  return `GREATEST(0, ${usableQuantitySql(itemAlias, lotsAlias)} - COALESCE(${reservedAlias}.quantity, 0))`;
}

function untrackedQuantitySql(itemAlias = 'i', lotsAlias = 'lots') {
  return `GREATEST(0, ${itemAlias}.quantity - COALESCE(${lotsAlias}.lot_quantity, 0))`;
}

// JS mirror of the SQL usable math, for rows already loaded.
function usableFromParts({ quantity, lotQuantity = 0, usableLotQuantity = 0 }) {
  const onHand = Number(quantity) || 0;
  const untracked = Math.max(0, onHand - (Number(lotQuantity) || 0));
  return round3(Math.max(0, Math.min(onHand, untracked + (Number(usableLotQuantity) || 0))));
}

// Breakdown for one item inside a transaction. Caller locks the item row.
async function getStockBreakdown(client, restaurantId, itemId) {
  const { rows: [row] } = await client.query(
    `SELECT i.quantity,
            COALESCE(lots.lot_quantity, 0) AS lot_quantity,
            COALESCE(lots.usable_lot_quantity, 0) AS usable_lot_quantity,
            COALESCE(lots.expired_quantity, 0) AS expired_quantity,
            COALESCE(lots.quarantined_quantity, 0) AS quarantined_quantity,
            COALESCE(lots.expiring_soon_quantity, 0) AS expiring_soon_quantity,
            COALESCE(reserved.quantity, 0) AS reserved_quantity
       FROM restaurant_inventory_items i
       LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
       LEFT JOIN (
         SELECT inventory_item_id, SUM(quantity) AS quantity
           FROM restaurant_inventory_order_reservations
          WHERE restaurant_id = $1 AND status = 'reserved'
            AND (expires_at IS NULL OR expires_at > NOW())
          GROUP BY inventory_item_id
       ) reserved ON reserved.inventory_item_id = i.id
      WHERE i.restaurant_id = $1 AND i.id = $2`,
    [restaurantId, itemId]
  );
  if (!row) return null;
  const quantity = Number(row.quantity) || 0;
  const lotQuantity = Number(row.lot_quantity) || 0;
  const usable = usableFromParts({
    quantity,
    lotQuantity,
    usableLotQuantity: row.usable_lot_quantity,
  });
  const reserved = Number(row.reserved_quantity) || 0;
  return {
    quantity,
    lotQuantity,
    untrackedQuantity: round3(Math.max(0, quantity - lotQuantity)),
    usableLotQuantity: Number(row.usable_lot_quantity) || 0,
    expiredQuantity: Number(row.expired_quantity) || 0,
    quarantinedQuantity: Number(row.quarantined_quantity) || 0,
    expiringSoonQuantity: Number(row.expiring_soon_quantity) || 0,
    usableQuantity: usable,
    reservedQuantity: reserved,
    availableQuantity: round3(Math.max(0, usable - reserved)),
  };
}

// FEFO consumption of usable lots only. Untracked stock is consumed last by
// the caller (it has no expiry, so it sorts after every dated lot, matching
// the order-consumption rule). Returns how much came out of lots; the
// remainder, if any, must come from the untracked bucket.
//
// Location rule, matching the lot totals every usable computation reads:
// a lot with no location is part of the item's own bucket, so it is
// consumable at the item's store. A lot pinned to a different store is
// not: when the caller states how much of this removal is lot-backed
// (expectedLotQuantity, from the same totals), allocating less than that
// is an inconsistency and throws, rolling the caller's transaction back
// instead of letting lot totals and on-hand drift apart silently.
async function consumeUsableLots(client, {
  restaurantId, inventoryItemId, quantity, locationId = null, foodOrderId = null,
  expectedLotQuantity = null,
}) {
  const params = [restaurantId, inventoryItemId];
  const locationFilter = locationId
    ? ` AND (location_id = $${params.push(locationId)} OR location_id IS NULL)`
    : '';
  const { rows: lots } = await client.query(
    `SELECT id, quantity
       FROM restaurant_inventory_lots
      WHERE restaurant_id = $1 AND inventory_item_id = $2 AND quantity > 0
        AND status = 'active'
        AND (expires_at IS NULL OR expires_at > NOW())${locationFilter}
      ORDER BY expires_at ASC NULLS LAST, created_at ASC, id ASC
      FOR UPDATE`,
    params
  );
  let remaining = round3(quantity);
  let allocated = 0;
  for (const lot of lots) {
    if (remaining <= 0) break;
    const take = Math.min(Number(lot.quantity), remaining);
    if (take <= 0) continue;
    await client.query(
      `UPDATE restaurant_inventory_lots SET quantity = quantity - $1, updated_at = NOW() WHERE id = $2`,
      [take, lot.id]
    );
    if (foodOrderId) {
      await client.query(
        `INSERT INTO restaurant_inventory_lot_consumptions
           (restaurant_id, lot_id, inventory_item_id, food_order_id, quantity)
         VALUES ($1,$2,$3,$4,$5)`,
        [restaurantId, lot.id, inventoryItemId, foodOrderId, take]
      );
    }
    remaining = round3(remaining - take);
    allocated = round3(allocated + take);
  }
  if (expectedLotQuantity != null && allocated < round3(expectedLotQuantity)) {
    throw new AppError(
      'Lot stock for this item is recorded at a different store. Reconcile the lots before removing stock.',
      409, 'inventory_consistency_conflict',
      {
        inventoryItemId: Number(inventoryItemId),
        expectedLotQuantity: round3(expectedLotQuantity),
        allocatedLotQuantity: allocated,
      }
    );
  }
  return { allocated, unallocated: remaining };
}

async function createLot(client, {
  restaurantId, inventoryItemId, locationId = null, lotNumber = null,
  quantity, expiresAt = null, receiptId = null, receivedBy = null, status = null,
}) {
  if (status && status !== 'active') {
    const { rows: [lot] } = await client.query(
      `INSERT INTO restaurant_inventory_lots
         (restaurant_id, inventory_item_id, location_id, lot_number,
          quantity, received_quantity, expires_at, receipt_id, received_by, status)
       VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9)
       RETURNING *`,
      [restaurantId, inventoryItemId, locationId, lotNumber, quantity, expiresAt, receiptId, receivedBy, status]
    );
    return lot;
  }
  const { rows: [lot] } = await client.query(
    `INSERT INTO restaurant_inventory_lots
       (restaurant_id, inventory_item_id, location_id, lot_number,
        quantity, received_quantity, expires_at, receipt_id, received_by)
     VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8)
     RETURNING *`,
    [restaurantId, inventoryItemId, locationId, lotNumber, quantity, expiresAt, receiptId, receivedBy]
  );
  return lot;
}

// Lot expiry input. A date-only value (what the date pickers send) means
// the stock is good through the end of that calendar day in the
// restaurant's timezone, never midnight UTC at the start of the day. A
// full timestamp is taken as given. Returns an ISO string, null for empty
// input, and undefined for an invalid value so callers raise their own
// validation error.
function zonedWallClockAsUtcMs(instantMs, timezone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(instantMs));
  const lookup = Object.fromEntries(
    parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)])
  );
  return Date.UTC(lookup.year, lookup.month - 1, lookup.day, lookup.hour % 24, lookup.minute, lookup.second);
}

function parseLotExpiryValue(value, timezone) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const wallClockMs = Date.UTC(year, month - 1, day, 23, 59, 59, 999);
    const roundTrip = new Date(wallClockMs);
    if (roundTrip.getUTCFullYear() !== year
      || roundTrip.getUTCMonth() !== month - 1
      || roundTrip.getUTCDate() !== day) {
      return undefined;
    }
    const zone = safeTimezone(timezone);
    // Two passes settle the UTC offset, including across a DST boundary.
    let instantMs = wallClockMs;
    for (let pass = 0; pass < 2; pass += 1) {
      instantMs = wallClockMs - (zonedWallClockAsUtcMs(instantMs, zone) - Math.floor(instantMs / 1000) * 1000);
    }
    return new Date(instantMs).toISOString();
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed.toISOString();
}

// Canonical numeric form for idempotency hashes: 2, "2", and 2.000 are the
// same payload; missing and empty are both null.
function canonicalQuantity(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? round3(number) : String(value);
}

function canonicalText(value, max = 1000) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text.slice(0, max) : null;
}

// Stable hash of an idempotent write payload, so reusing a client operation
// id with a different payload is a conflict instead of a silent replay.
function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function payloadHash(payload) {
  return crypto.createHash('sha256').update(stableStringify(payload)).digest('hex');
}

module.exports = {
  round3,
  lotTotalsSubquery,
  usableQuantitySql,
  reservedQuantitySubquery,
  availableQuantitySql,
  untrackedQuantitySql,
  usableFromParts,
  getStockBreakdown,
  consumeUsableLots,
  createLot,
  payloadHash,
  parseLotExpiryValue,
  canonicalQuantity,
  canonicalText,
};

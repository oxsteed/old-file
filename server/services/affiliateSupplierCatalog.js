'use strict';

// Group 15 Slice 7a (D-872..D-876): supplier catalog maintenance
// (791-795) — the program's catalog is its kits plus the live
// marketplace products the kit lines point at. There is no separate
// supplier-catalog table: per-program facts about a product (stock,
// lead time, pause) live in affiliate_program_catalog_items, keyed by
// (program, product), created on first write.
//
// Iron rules carried over from the kit layer (D-835, D-860):
//   - Prices are NEVER stored on program rows. Every read re-resolves
//     against marketplace_products, so a profile can never show a
//     stale or invented price.
//   - The global marketplace_products row is NEVER mutated here:
//     quantity_available is platform/business-sync owned live stock
//     (migration 132; checkout refuses orders past it), so a supplier
//     recording stock for their program writes only their own row.
//   - Nothing invented: a missing stock count, lead time, or pause
//     state renders as unset, never as a default presented as fact.
//   - Catalog maintenance moves no money and touches no payout state.
const pool = require('../db');
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');

const STOCK_MAX = 999999;
const LEAD_TIME_MAX_DAYS = 90;
const PAUSE_REASON_MAX = 500;
const PROFILE_EVENT_LIMIT = 20;
const LIST_DEFAULT_LIMIT = 50;
const LIST_MAX_LIMIT = 200;

const EVENT_TYPES = ['stock_updated', 'lead_time_set', 'lead_time_cleared', 'paused', 'resumed'];

function serializeProgramFacts(row) {
  if (!row) {
    return {
      stockQuantity: null,
      leadTimeDays: null,
      paused: false,
      pauseReason: null,
      pausedAt: null,
      pausedBy: null,
      updatedAt: null,
      updatedBy: null,
    };
  }
  return {
    stockQuantity: row.stock_quantity == null ? null : Number(row.stock_quantity),
    leadTimeDays: row.lead_time_days == null ? null : Number(row.lead_time_days),
    paused: Boolean(row.is_paused),
    pauseReason: row.pause_reason || null,
    pausedAt: row.paused_at || null,
    pausedBy: row.paused_by || null,
    updatedAt: row.updated_at || null,
    updatedBy: row.updated_by || null,
  };
}

// The program's own availability fact for one item: live availability
// AND not paused AND (no recorded stock count, or a positive one). A
// recorded zero means out of stock for this program even when the
// marketplace still lists the product as available.
function programItemAvailable(liveAvailable, facts) {
  if (!liveAvailable) return false;
  if (facts && facts.paused) return false;
  if (facts && facts.stockQuantity != null && facts.stockQuantity <= 0) return false;
  return true;
}

// One read serves every line of a kit: the program's stored facts for
// every product it has ever recorded, as a Map keyed by product id.
// The kits service uses this to thread pause/stock/lead-time into kit
// reads without an extra query per line.
async function getProgramItemStates(programId) {
  const { rows } = await pool.query(
    `SELECT product_id, stock_quantity, lead_time_days, is_paused,
            pause_reason, paused_at, paused_by, updated_at, updated_by
       FROM affiliate_program_catalog_items
      WHERE affiliate_program_id = $1`,
    [programId]
  );
  const map = new Map();
  for (const row of rows) {
    map.set(row.product_id, serializeProgramFacts(row));
  }
  return map;
}

async function loadProgramItemRow(programId, productId) {
  const { rows } = await pool.query(
    `SELECT * FROM affiliate_program_catalog_items
      WHERE affiliate_program_id = $1 AND product_id = $2`,
    [programId, productId]
  );
  return rows[0] || null;
}

async function loadProductRow(productId) {
  const { rows } = await pool.query(
    `SELECT id, source, name, description, category, sku, upc,
            price_cents, currency, product_image_url, affiliate_url,
            is_active, is_available, quantity_available, quantity_sold,
            created_at, updated_at
       FROM marketplace_products WHERE id = $1`,
    [productId]
  );
  return rows[0] || null;
}

// 791 (D-877): the profile exists for any marketplace product — live
// facts plus the program's stored facts (null when unset). Only an
// unknown product id is a 404. The program's catalog is the whole
// marketplace it can draw from; an item becomes "theirs" when it is
// used in a kit or gains a stored fact, but the profile is readable
// before either happens so the supplier can manage it.
async function getItemProfile(programId, productId) {
  const product = await loadProductRow(productId);
  if (!product) return null;
  const factsRow = await loadProgramItemRow(programId, productId);
  const facts = serializeProgramFacts(factsRow);
  const liveAvailable = Boolean(
    product.is_active && product.is_available && product.price_cents != null
  );
  const { rows: kitRows } = await pool.query(
    `SELECT k.id AS kit_id, k.name AS kit_name, k.status AS kit_status,
            k.is_paused AS kit_paused, i.quantity,
            s.id AS sub_id, s.substitute_product_id,
            sp.name AS sub_name, sp.is_active AS sub_is_active,
            sp.is_available AS sub_is_available, sp.price_cents AS sub_price_cents
       FROM affiliate_supplier_kit_items i
       JOIN affiliate_supplier_kits k ON k.id = i.kit_id
       LEFT JOIN affiliate_supplier_kit_substitutions s
              ON s.kit_item_id = i.id AND s.status = 'active'
       LEFT JOIN marketplace_products sp ON sp.id = s.substitute_product_id
      WHERE k.affiliate_program_id = $1 AND i.product_id = $2
      ORDER BY k.created_at DESC`,
    [programId, productId]
  );
  const kitsUsing = kitRows.map((row) => ({
    kitId: Number(row.kit_id),
    kitName: row.kit_name,
    kitStatus: row.kit_status,
    kitPaused: Boolean(row.kit_paused),
    quantity: Number(row.quantity),
    substitution: row.sub_id
      ? {
          id: Number(row.sub_id),
          substituteProductId: row.substitute_product_id,
          name: row.sub_name || null,
          available: Boolean(
            row.substitute_product_id && row.sub_is_active
              && row.sub_is_available && row.sub_price_cents != null
          ),
        }
      : null,
  }));
  let pausedByName = null;
  if (facts.pausedBy) {
    const { rows: byRows } = await pool.query(
      'SELECT first_name, last_name FROM users WHERE id = $1',
      [facts.pausedBy]
    );
    if (byRows.length) {
      pausedByName = `${byRows[0].first_name || ''} ${byRows[0].last_name || ''}`.trim() || null;
    }
  }
  const { rows: eventRows } = await pool.query(
    `SELECT e.*, u.first_name, u.last_name
       FROM affiliate_program_catalog_item_events e
       LEFT JOIN users u ON u.id = e.created_by
      WHERE e.affiliate_program_id = $1 AND e.product_id = $2
      ORDER BY e.created_at DESC, e.id DESC
      LIMIT $3`,
    [programId, productId, PROFILE_EVENT_LIMIT]
  );
  const events = eventRows.map((row) => ({
    id: Number(row.id),
    eventType: row.event_type,
    stockQuantity: row.stock_quantity == null ? null : Number(row.stock_quantity),
    leadTimeDays: row.lead_time_days == null ? null : Number(row.lead_time_days),
    reason: row.reason || null,
    createdBy: row.created_by,
    createdByName: row.first_name != null
      ? `${row.first_name || ''} ${row.last_name || ''}`.trim() || null
      : null,
    createdAt: row.created_at,
  }));
  return {
    productId: product.id,
    name: product.name,
    description: product.description || null,
    category: product.category || null,
    sku: product.sku || null,
    unitPriceCents: product.price_cents == null ? null : Number(product.price_cents),
    currency: product.currency || 'USD',
    imageUrl: product.product_image_url || null,
    liveAvailable,
    liveAvailableReason: !product.is_active || !product.is_available
      ? 'unavailable'
      : product.price_cents == null
        ? 'unpriced'
        : null,
    marketplaceQuantityAvailable: product.quantity_available == null
      ? null
      : Number(product.quantity_available),
    marketplaceQuantitySold: product.quantity_sold == null
      ? null
      : Number(product.quantity_sold),
    program: facts,
    pausedByName,
    effectiveAvailable: programItemAvailable(liveAvailable, facts),
    kitsUsing,
    events,
  };
}

// 791: the program's catalog list — every distinct product used in
// one of the program's kits, plus every product with a stored program
// fact. Paginated like the 6d statement list (default 50, max 200).
async function listCatalogItems(programId, { limit = LIST_DEFAULT_LIMIT, offset = 0 } = {}) {
  const lim = Math.min(Math.max(Number(limit) || LIST_DEFAULT_LIMIT, 1), LIST_MAX_LIMIT);
  const off = Math.max(Number(offset) || 0, 0);
  const idsCte = `
    WITH catalog_product_ids AS (
      SELECT i.product_id
        FROM affiliate_supplier_kit_items i
        JOIN affiliate_supplier_kits k ON k.id = i.kit_id
       WHERE k.affiliate_program_id = $1
      UNION
      SELECT product_id FROM affiliate_program_catalog_items
       WHERE affiliate_program_id = $1
    )`;
  const { rows: totalRows } = await pool.query(
    `${idsCte} SELECT COUNT(*)::int AS total FROM catalog_product_ids`,
    [programId]
  );
  const { rows } = await pool.query(
    `${idsCte}
     SELECT p.id AS product_id, p.name, p.price_cents, p.currency,
            p.product_image_url, p.is_active, p.is_available,
            p.quantity_available,
            ci.stock_quantity, ci.lead_time_days, ci.is_paused,
            ci.pause_reason, ci.paused_at, ci.updated_at,
            (SELECT COUNT(*)::int FROM affiliate_supplier_kit_items i2
              JOIN affiliate_supplier_kits k2 ON k2.id = i2.kit_id
             WHERE k2.affiliate_program_id = $1 AND i2.product_id = p.id) AS kit_count
       FROM marketplace_products p
       JOIN catalog_product_ids c ON c.product_id = p.id
       LEFT JOIN affiliate_program_catalog_items ci
              ON ci.affiliate_program_id = $1 AND ci.product_id = p.id
      ORDER BY p.name ASC, p.id ASC
      LIMIT $2 OFFSET $3`,
    [programId, lim, off]
  );
  const items = rows.map((row) => {
    const liveAvailable = Boolean(
      row.is_active && row.is_available && row.price_cents != null
    );
    const facts = serializeProgramFacts(row);
    return {
      productId: row.product_id,
      name: row.name,
      unitPriceCents: row.price_cents == null ? null : Number(row.price_cents),
      currency: row.currency || 'USD',
      imageUrl: row.product_image_url || null,
      liveAvailable,
      marketplaceQuantityAvailable: row.quantity_available == null
        ? null
        : Number(row.quantity_available),
      program: facts,
      effectiveAvailable: programItemAvailable(liveAvailable, facts),
      kitCount: Number(row.kit_count),
    };
  });
  return { items, total: totalRows[0]?.total ?? 0, limit: lim, offset: off };
}

async function recordEvent(client, { programId, productId, eventType, stockQuantity, leadTimeDays, reason, actorId }) {
  if (!EVENT_TYPES.includes(eventType)) {
    throw new AppError('Unknown catalog event type', 500, 'internal_error');
  }
  await client.query(
    `INSERT INTO affiliate_program_catalog_item_events
         (affiliate_program_id, product_id, event_type, stock_quantity, lead_time_days, reason, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      programId,
      productId,
      eventType,
      stockQuantity == null ? null : stockQuantity,
      leadTimeDays == null ? null : leadTimeDays,
      reason == null ? null : String(reason),
      actorId,
    ]
  );
}

// Upsert the program row in the same transaction as the event write,
// so a stock/lead-time/pause change is never stored without its audit
// row. `patch` carries only the columns being set; the rest keep their
// stored values (or the row defaults on first write).
async function upsertProgramItem(client, { programId, productId, patch, actorId }) {
  const columns = ['affiliate_program_id', 'product_id'];
  const values = [programId, productId];
  const sets = [];
  for (const [key, value] of Object.entries(patch)) {
    values.push(value);
    columns.push(key);
    sets.push(`${key} = EXCLUDED.${key}`);
  }
  values.push(actorId);
  columns.push('updated_by');
  sets.push('updated_by = EXCLUDED.updated_by');
  const { rows } = await client.query(
    `INSERT INTO affiliate_program_catalog_items (${columns.join(', ')})
     VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')})
     ON CONFLICT (affiliate_program_id, product_id)
     DO UPDATE SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    values
  );
  return rows[0];
}

// 792 (D-874): the supplier records a stock change for one program
// item. The count is the supplier's own on-hand number for their
// program — a whole number from 0 to 999999, or null to clear it back
// to unset (live availability decides). It is stored only on the
// program row: the shared marketplace_products.quantity_available is
// never written here. Re-submitting the same value is an idempotent
// 200 with no duplicate audit event, mirroring the 6e/6f idempotent
// re-submit shape. A changed value writes the row and its audit event
// in one transaction, so a stock change is never stored without its
// who/when.
async function setStock(programId, productId, { stockQuantity, actorId }) {
  const product = await loadProductRow(productId);
  if (!product) throw new AppError('Product not found', 404, 'product_not_found');
  let next = null;
  if (stockQuantity !== undefined && stockQuantity !== null) {
    const qty = Number(stockQuantity);
    if (!Number.isInteger(qty) || qty < 0 || qty > STOCK_MAX) {
      throw new AppError(`Stock must be a whole number from 0 to ${STOCK_MAX}`, 400, 'validation_failed');
    }
    next = qty;
  }
  const current = await loadProgramItemRow(programId, productId);
  if (current && (current.stock_quantity ?? null) === next) {
    return { profile: await getItemProfile(programId, productId), alreadySet: true };
  }
  // G15-B7 (D-921): with no row, clearing an already-unset value is a
  // no-op — no upsert, no audit event for a change that did not happen.
  if (!current && next === null) {
    return { profile: await getItemProfile(programId, productId), alreadySet: true };
  }
  await withTransaction(pool, async (client) => {
    await upsertProgramItem(client, {
      programId,
      productId,
      patch: { stock_quantity: next },
      actorId,
    });
    await recordEvent(client, {
      programId,
      productId,
      eventType: 'stock_updated',
      stockQuantity: next,
      leadTimeDays: null,
      reason: null,
      actorId,
    });
  }, 'supplier_catalog_set_stock');
  logger.info('Supplier catalog stock updated', { programId, productId, stockQuantity: next });
  return { profile: await getItemProfile(programId, productId), alreadySet: false };
}

// 793 (D-875): the supplier sets a lead time for one program item,
// in whole days from 0 to 90, or clears it back to unset. An unset
// lead time renders as unset everywhere — never as a default number
// presented as fact. Same shape as setStock: idempotent re-submit,
// one transaction for the row and its audit event.
async function setLeadTime(programId, productId, { leadTimeDays, actorId }) {
  const product = await loadProductRow(productId);
  if (!product) throw new AppError('Product not found', 404, 'product_not_found');
  let next = null;
  if (leadTimeDays !== undefined && leadTimeDays !== null) {
    const days = Number(leadTimeDays);
    if (!Number.isInteger(days) || days < 0 || days > LEAD_TIME_MAX_DAYS) {
      throw new AppError(`Lead time must be a whole number from 0 to ${LEAD_TIME_MAX_DAYS} days`, 400, 'validation_failed');
    }
    next = days;
  }
  const current = await loadProgramItemRow(programId, productId);
  if (current && (current.lead_time_days ?? null) === next) {
    return { profile: await getItemProfile(programId, productId), alreadySet: true };
  }
  // G15-B7 (D-921): with no row, clearing an already-unset value is a
  // no-op — no upsert, no audit event for a change that did not happen.
  if (!current && next === null) {
    return { profile: await getItemProfile(programId, productId), alreadySet: true };
  }
  await withTransaction(pool, async (client) => {
    await upsertProgramItem(client, {
      programId,
      productId,
      patch: { lead_time_days: next },
      actorId,
    });
    await recordEvent(client, {
      programId,
      productId,
      eventType: next == null ? 'lead_time_cleared' : 'lead_time_set',
      stockQuantity: null,
      leadTimeDays: next,
      reason: null,
      actorId,
    });
  }, 'supplier_catalog_set_lead_time');
  logger.info('Supplier catalog lead time updated', { programId, productId, leadTimeDays: next });
  return { profile: await getItemProfile(programId, productId), alreadySet: false };
}

// 794 (D-876): pause or resume one program item. Pause is a status
// on the program row — a reason (1-500), a timestamp, and the actor —
// never a mutation of the marketplace product row. Pausing an
// already-paused item (or resuming an unpaused one) is an idempotent
// 200 with no duplicate event. A paused line leaves the kit estimate
// and the public preview; resuming restores it.
async function setItemPaused(programId, productId, { paused, reason, actorId }) {
  const product = await loadProductRow(productId);
  if (!product) throw new AppError('Product not found', 404, 'product_not_found');
  const wantPaused = paused === true;
  let trimmedReason = null;
  if (wantPaused) {
    trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    if (trimmedReason.length < 1 || trimmedReason.length > PAUSE_REASON_MAX) {
      throw new AppError(`A pause reason of 1-${PAUSE_REASON_MAX} characters is required`, 400, 'validation_failed');
    }
  }
  const current = await loadProgramItemRow(programId, productId);
  if (current && Boolean(current.is_paused) === wantPaused) {
    return { profile: await getItemProfile(programId, productId), alreadySet: true };
  }
  // G15-B7 (D-921): with no row, resuming an unpaused item is a no-op
  // — no upsert, no audit event for a change that did not happen.
  if (!current && !wantPaused) {
    return { profile: await getItemProfile(programId, productId), alreadySet: true };
  }
  await withTransaction(pool, async (client) => {
    await upsertProgramItem(client, {
      programId,
      productId,
      patch: wantPaused
        ? { is_paused: true, pause_reason: trimmedReason, paused_at: new Date(), paused_by: actorId }
        : { is_paused: false, pause_reason: null, paused_at: null, paused_by: null },
      actorId,
    });
    await recordEvent(client, {
      programId,
      productId,
      eventType: wantPaused ? 'paused' : 'resumed',
      stockQuantity: null,
      leadTimeDays: null,
      reason: trimmedReason,
      actorId,
    });
  }, 'supplier_catalog_set_item_paused');
  logger.info('Supplier catalog item pause changed', { programId, productId, paused: wantPaused });
  return { profile: await getItemProfile(programId, productId), alreadySet: false };
}

// 795 (D-877): the catalog quality checklist. Read-only and derived
// live on read over the program's ACTIVE kits: nothing here is stored
// and no threshold is invented — every check is a stored or
// live-derived fact. Item-level checks dedupe by product (one check
// per product, naming every kit it appears in); kit-level checks are
// per kit. A paused kit reports only kit_paused (info): its lines are
// deliberately out, so flagging them would be noise. A paused item is
// info, not a failure — the pause is deliberate — while an
// unavailable, missing, or out-of-stock item is attention. The
// product_missing check is defensive: the kit-items FK makes a
// dangling line unreachable, but a line must never read as in stock.
async function getCatalogQuality(programId) {
  const states = await getProgramItemStates(programId);
  const { rows: lines } = await pool.query(
    `SELECT k.id AS kit_id, k.name AS kit_name, k.is_paused AS kit_paused,
            i.product_id,
            p.id AS live_id, p.name AS product_name,
            p.is_active, p.is_available, p.price_cents, p.quantity_available,
            ci.stock_quantity, ci.lead_time_days, ci.is_paused AS item_paused,
            s.id AS sub_id, s.substitute_product_id,
            sp.is_active AS sub_is_active, sp.is_available AS sub_is_available,
            sp.price_cents AS sub_price_cents
       FROM affiliate_supplier_kits k
       JOIN affiliate_supplier_kit_items i ON i.kit_id = k.id
       LEFT JOIN marketplace_products p ON p.id = i.product_id
       LEFT JOIN affiliate_program_catalog_items ci
              ON ci.affiliate_program_id = k.affiliate_program_id AND ci.product_id = i.product_id
       LEFT JOIN affiliate_supplier_kit_substitutions s
              ON s.kit_item_id = i.id AND s.status = 'active'
       LEFT JOIN marketplace_products sp ON sp.id = s.substitute_product_id
      WHERE k.affiliate_program_id = $1 AND k.status = 'active'
      ORDER BY k.created_at DESC, i.sort_order ASC, i.id ASC`,
    [programId]
  );
  const { rows: kits } = await pool.query(
    `SELECT id, name, is_paused FROM affiliate_supplier_kits
      WHERE affiliate_program_id = $1 AND status = 'active'
      ORDER BY created_at DESC`,
    [programId]
  );

  const checksByKey = new Map();
  function addCheck({ type, severity, kitId, kitName, productId, productName }) {
    const key = `${type}:${productId || ''}:${kitId || ''}`;
    if (checksByKey.has(key)) return checksByKey.get(key);
    const check = {
      type,
      severity,
      kitId: kitId == null ? null : Number(kitId),
      kitName: kitName || null,
      kitIds: kitId == null ? [] : [Number(kitId)],
      kitNames: kitName ? [kitName] : [],
      productId: productId || null,
      productName: productName || null,
    };
    checksByKey.set(key, check);
    return check;
  }
  function addItemCheck({ type, severity, kitId, kitName, productId, productName }) {
    // Item checks dedupe by product across kits; the kit lists grow.
    const key = `${type}:${productId}`;
    const existing = checksByKey.get(key);
    if (existing) {
      if (kitId != null && !existing.kitIds.includes(Number(kitId))) {
        existing.kitIds.push(Number(kitId));
        existing.kitNames.push(kitName);
      }
      return existing;
    }
    const check = {
      type,
      severity,
      kitId: kitId == null ? null : Number(kitId),
      kitName: kitName || null,
      kitIds: kitId == null ? [] : [Number(kitId)],
      kitNames: kitName ? [kitName] : [],
      productId: productId || null,
      productName: productName || null,
    };
    checksByKey.set(key, check);
    return check;
  }

  const effectiveByKit = new Map();
  for (const kit of kits) effectiveByKit.set(Number(kit.id), 0);
  for (const line of lines) {
    const kitId = Number(line.kit_id);
    if (line.kit_paused) {
      addCheck({
        type: 'kit_paused', severity: 'info',
        kitId, kitName: line.kit_name, productId: null, productName: null,
      });
      continue;
    }
    const liveAvailable = Boolean(
      line.live_id && line.is_active && line.is_available && line.price_cents != null
    );
    const itemPaused = Boolean(line.item_paused);
    const stockZero = line.stock_quantity != null && Number(line.stock_quantity) <= 0;
    const originalOk = liveAvailable && !itemPaused && !stockZero;
    const subState = line.substitute_product_id
      ? states.get(line.substitute_product_id) || null
      : null;
    const subLiveOk = Boolean(
      line.substitute_product_id && line.sub_is_active && line.sub_is_available
        && line.sub_price_cents != null
    );
    const subOk = subLiveOk
      && !(subState && subState.paused)
      && !(subState && subState.stockQuantity != null && subState.stockQuantity <= 0);
    if (originalOk || subOk) {
      effectiveByKit.set(kitId, (effectiveByKit.get(kitId) || 0) + 1);
    }
    const base = {
      kitId, kitName: line.kit_name,
      productId: line.product_id, productName: line.product_name,
    };
    if (!line.live_id) {
      addItemCheck({ ...base, type: 'product_missing', severity: 'attention' });
      continue;
    }
    if (!liveAvailable) {
      addItemCheck({ ...base, type: 'item_unavailable', severity: 'attention' });
    }
    if (itemPaused) {
      addItemCheck({ ...base, type: 'item_paused', severity: 'info' });
    }
    if (stockZero) {
      addItemCheck({ ...base, type: 'item_out_of_stock', severity: 'attention' });
    }
    if (line.quantity_available != null && Number(line.quantity_available) <= 0) {
      addItemCheck({ ...base, type: 'marketplace_out_of_stock', severity: 'attention' });
    }
    if (line.lead_time_days == null) {
      addItemCheck({ ...base, type: 'missing_lead_time', severity: 'info' });
    }
    // A recorded substitute that cannot stand in — live-unavailable,
    // paused, or recorded out of stock — is flagged even when the
    // original is currently fine: the swap fails the moment it is
    // needed.
    if (line.sub_id && !subOk) {
      addItemCheck({ ...base, type: 'substitution_unavailable', severity: 'attention' });
    }
  }
  for (const kit of kits) {
    if (kit.is_paused) continue;
    if ((effectiveByKit.get(Number(kit.id)) || 0) === 0) {
      addCheck({
        type: 'kit_no_available_lines', severity: 'attention',
        kitId: kit.id, kitName: kit.name, productId: null, productName: null,
      });
    }
  }
  const checks = [...checksByKey.values()];
  const attention = checks.filter((c) => c.severity === 'attention').length;
  return {
    programId: Number(programId),
    generatedAt: new Date().toISOString(),
    summary: { total: checks.length, attention, info: checks.length - attention },
    checks,
  };
}

module.exports = {
  STOCK_MAX,
  LEAD_TIME_MAX_DAYS,
  PAUSE_REASON_MAX,
  PROFILE_EVENT_LIMIT,
  LIST_DEFAULT_LIMIT,
  LIST_MAX_LIMIT,
  serializeProgramFacts,
  programItemAvailable,
  getProgramItemStates,
  getItemProfile,
  listCatalogItems,
  recordEvent,
  upsertProgramItem,
  loadProgramItemRow,
  loadProductRow,
  setStock,
  setLeadTime,
  setItemPaused,
  getCatalogQuality,
};

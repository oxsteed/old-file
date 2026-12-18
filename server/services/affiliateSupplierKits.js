'use strict';

// Group 15 Slice 6g (D-860..D-864): supplier-built skill kits (781-785).
//
// Verify-first: the platform already has helper-side curated job kits
// (job_kit_definitions, migration 662; jobKitService.js resolves SKUs
// against live marketplace_products, omits unavailable items, suggests
// same-category substitutes, never invents prices). No supplier-built
// kit exists anywhere. 781-785 build the supplier side: a program-
// scoped, owner-built bundle of marketplace products, resolved live
// against the catalog at read time. A kit optionally names a skill
// (skills_lookup.id) — the "skill kit" — validated when provided; the
// skill is an organizer label, not a gate.
//
// Iron rules carried over from the job-kit layer (and D-835):
//   - Prices are NEVER stored on kit rows. Every read re-resolves
//     against marketplace_products, so a kit can never show a stale
//     or invented price.
//   - An unavailable product is shown as unavailable with its reason,
//     never silently dropped from a preview and never priced.
//   - A substitution inherits its kit item's quantity (there is no
//     quantity on the substitution row), so a swap can never silently
//     change how many units the buyer gets.
//   - Kits are catalog content, not a money path: nothing here moves
//     money, touches payouts, or changes commission behavior.
const pool = require('../db');
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const { getProgramItemStates } = require('./affiliateSupplierCatalog');

const KIT_NAME_MAX = 120;
const KIT_DESCRIPTION_MAX = 2000;
const KIT_ITEM_NOTES_MAX = 500;
const SUBSTITUTION_REASON_MAX = 500;
const FALLBACK_LABEL_MAX = 80;
const KIT_ITEM_QUANTITY_MAX = 999;

function isValidKitName(name) {
  return typeof name === 'string' && name.trim().length >= 1 && name.trim().length <= KIT_NAME_MAX;
}

function isValidFallbackLabel(label) {
  return typeof label === 'string' && label.trim().length >= 1 && label.trim().length <= FALLBACK_LABEL_MAX;
}

async function skillExists(skillId) {
  const { rows } = await pool.query('SELECT id FROM skills_lookup WHERE id = $1', [skillId]);
  return rows.length > 0;
}

async function loadKitRow(kitId, programId) {
  const { rows } = await pool.query(
    `SELECT k.*, ap.program_type AS program_type, sl.name AS skill_name
       FROM affiliate_supplier_kits k
       JOIN affiliate_programs ap ON ap.id = k.affiliate_program_id
       LEFT JOIN skills_lookup sl ON sl.id = k.skill_id
      WHERE k.id = $1 AND k.affiliate_program_id = $2`,
    [kitId, programId]
  );
  return rows[0] || null;
}

async function loadKitItemRow(itemId, kitId) {
  const { rows } = await pool.query(
    `SELECT * FROM affiliate_supplier_kit_items WHERE id = $1 AND kit_id = $2`,
    [itemId, kitId]
  );
  return rows[0] || null;
}

// Resolve a kit's stored lines against the live catalog. Each line
// carries the live product row (or the reason it cannot resolve) plus
// the kit item's stored quantity and any active substitution, also
// resolved live. Nothing is priced from stored data.
//
// Slice 7a (D-874..D-876): each line also carries the program's own
// stored facts for the product — pause, recorded stock, lead time —
// from affiliate_program_catalog_items. A paused line, or a line
// whose recorded stock is zero, is effectively unavailable (unless an
// effectively available recorded substitute stands in), so the kit
// inventory view and the kit estimate reflect the supplier's stock
// and pause state on read. A paused kit gates every line at once.
async function resolveKitItems(kitId) {
  const kitRows = await pool.query(
    'SELECT affiliate_program_id, is_paused FROM affiliate_supplier_kits WHERE id = $1',
    [kitId]
  );
  const kitPaused = Boolean(kitRows.rows[0]?.is_paused);
  const programId = kitRows.rows[0]?.affiliate_program_id;
  const states = programId != null ? await getProgramItemStates(programId) : new Map();
  const { rows } = await pool.query(
    `SELECT i.id AS item_id, i.product_id, i.quantity, i.sort_order, i.notes,
            p.id AS live_id, p.name AS product_name, p.price_cents,
            p.currency, p.product_image_url, p.category,
            p.is_active, p.is_available,
            s.id AS sub_id, s.substitute_product_id, s.reason AS sub_reason,
            s.created_at AS sub_created_at,
            sp.name AS sub_name, sp.price_cents AS sub_price_cents,
            sp.currency AS sub_currency, sp.product_image_url AS sub_image_url,
            sp.is_active AS sub_is_active, sp.is_available AS sub_is_available
       FROM affiliate_supplier_kit_items i
       LEFT JOIN marketplace_products p ON p.id = i.product_id
       LEFT JOIN affiliate_supplier_kit_substitutions s
              ON s.kit_item_id = i.id AND s.status = 'active'
       LEFT JOIN marketplace_products sp ON sp.id = s.substitute_product_id
      WHERE i.kit_id = $1
      ORDER BY i.sort_order ASC, i.id ASC`,
    [kitId]
  );
  return rows.map((row) => {
    const available = Boolean(
      row.live_id && row.is_active && row.is_available && row.price_cents != null
    );
    const reason = !row.live_id
      ? 'not_found'
      : !row.is_active || !row.is_available || row.price_cents == null
        ? 'unavailable'
        : null;
    const state = states.get(row.product_id) || {
      stockQuantity: null, leadTimeDays: null, paused: false,
    };
    const subState = row.substitute_product_id
      ? states.get(row.substitute_product_id) || {
          stockQuantity: null, leadTimeDays: null, paused: false,
        }
      : null;
    const substitution = row.sub_id
      ? {
          id: row.sub_id,
          substituteProductId: row.substitute_product_id,
          reason: row.sub_reason,
          createdAt: row.sub_created_at,
          // The substitute inherits the kit item's quantity; the read
          // model states it explicitly so no caller can mistake it.
          quantity: Number(row.quantity),
          name: row.sub_name || null,
          unitPriceCents: row.sub_price_cents == null ? null : Number(row.sub_price_cents),
          currency: row.sub_currency || 'USD',
          imageUrl: row.sub_image_url || null,
          available: Boolean(
            row.substitute_product_id && row.sub_is_active && row.sub_is_available
              && row.sub_price_cents != null
          ),
          // Slice 7a: the substitute is itself a program item, so it
          // carries its own pause/stock facts. Its effective
          // availability is the live fact gated by those facts.
          paused: Boolean(subState && subState.paused),
          stockQuantity: subState ? subState.stockQuantity : null,
          leadTimeDays: subState ? subState.leadTimeDays : null,
          effectiveAvailable: Boolean(
            row.substitute_product_id && row.sub_is_active && row.sub_is_available
              && row.sub_price_cents != null
              && !(subState && subState.paused)
              && !(subState && subState.stockQuantity != null && subState.stockQuantity <= 0)
          ),
        }
      : null;
    const unitPriceCents = row.price_cents == null ? null : Number(row.price_cents);
    // 782 (D-861): the effective line is what the buyer can actually
    // get — an available recorded substitute stands in for an
    // unavailable original, at the substitute's live price and the
    // item's stored quantity. The original fields stay intact so the
    // UI can show both the gap and the swap.
    // G15-B12 (D-938): the effective product id rides the same rule so
    // checkout resolves the identical line the preview priced — the
    // substitute's id when it stands in, else the original's.
    const effectiveProductId = substitution && substitution.effectiveAvailable
      ? row.substitute_product_id
      : row.product_id;
    // Slice 7a (D-874..D-876): the original stands only when it is
    // live AND not paused AND (no recorded stock, or a positive one);
    // a paused kit gates every line at once.
    const originalEffective = available
      && !state.paused
      && !(state.stockQuantity != null && state.stockQuantity <= 0);
    const effectiveAvailable = kitPaused
      ? false
      : Boolean(originalEffective || (substitution && substitution.effectiveAvailable));
    const effectiveUnitPriceCents = substitution && substitution.effectiveAvailable
      ? substitution.unitPriceCents
      : unitPriceCents;
    // G15-B18: effective currency follows the effective product, so a
    // cross-currency substitute cannot escape the mixed-currency guard.
    const effectiveCurrency = substitution && substitution.effectiveAvailable
      ? substitution.currency
      : (row.currency || 'USD');
    return {
      id: row.item_id,
      productId: row.product_id,
      name: row.product_name || null,
      quantity: Number(row.quantity),
      sortOrder: Number(row.sort_order),
      notes: row.notes || null,
      category: row.category || null,
      imageUrl: row.product_image_url || null,
      unitPriceCents,
      currency: row.currency || 'USD',
      lineTotalCents: available ? Number(row.quantity) * Number(row.price_cents) : null,
      available,
      reason,
      paused: Boolean(state.paused),
      stockQuantity: state.stockQuantity,
      leadTimeDays: state.leadTimeDays,
      substitution,
      effectiveProductId,
      effectiveAvailable,
      effectiveUnitPriceCents,
      effectiveCurrency,
      effectiveLineTotalCents: effectiveAvailable && effectiveUnitPriceCents != null
        ? Number(row.quantity) * Number(effectiveUnitPriceCents)
        : null,
    };
  });
}

// G15-B12 (D-938, D-962): buy a kit — resolve its lines live once and
// write them into a fresh draft cart in one transaction, so the buyer
// checks out through the existing cart checkout over exactly the lines
// the preview priced. Fail closed: a paused, partial, or mixed-currency
// kit cannot be bought as a kit, and a line with no positive effective
// price never reaches an order (order items require unit_price > 0).
// Attribution needs nothing special here: the confirm flow snapshots
// each line from its product's affiliate_url/source, as for any cart.
async function addKitToCart({ kitId, buyerId }) {
  const { rows } = await pool.query(
    `SELECT k.*, ap.status AS program_status
       FROM affiliate_supplier_kits k
       JOIN affiliate_programs ap ON ap.id = k.affiliate_program_id
      WHERE k.id = $1`,
    [kitId]
  );
  const row = rows[0];
  if (!row || row.status !== 'active' || row.program_status === 'closed') {
    throw new AppError('Kit not found', 404, 'kit_not_found');
  }
  if (row.is_paused) throw new AppError('This kit is paused', 409, 'kit_paused');
  const lines = await resolveKitItems(kitId);
  if (!lines.length) throw new AppError('This kit has no items', 409, 'kit_empty');
  const unavailable = lines.filter((l) => !l.effectiveAvailable);
  if (unavailable.length) {
    throw new AppError('This kit is not fully available', 409, 'kit_not_fully_available');
  }
  const currencies = [...new Set(lines.map((l) => l.effectiveCurrency || l.currency || 'USD'))];
  if (currencies.length !== 1) {
    throw new AppError('This kit mixes currencies', 409, 'kit_mixed_currency');
  }
  const unpriced = lines.filter((l) => l.effectiveUnitPriceCents == null || l.effectiveUnitPriceCents <= 0);
  if (unpriced.length) {
    throw new AppError('This kit has a line with no price', 409, 'kit_unpriced_line');
  }
  const currency = currencies[0];
  const estimatedTotalCents = lines.reduce((sum, l) => sum + l.effectiveLineTotalCents, 0);
  const cart = await withTransaction(pool, async (db) => {
    const { rows: [c] } = await db.query(
      `INSERT INTO shopping_carts (helper_id, name, currency, subtotal_cents, total_cents, status)
       VALUES ($1, $2, $3, $4, $4, 'draft') RETURNING *`,
      [buyerId, `Kit: ${row.name}`, currency, estimatedTotalCents]
    );
    for (const [index, line] of lines.entries()) {
      await db.query(
        `INSERT INTO shopping_cart_items (cart_id, product_id, quantity, unit_price_cents, sort_order)
         VALUES ($1, $2, $3, $4, $5)`,
        [c.id, line.effectiveProductId, line.quantity, line.effectiveUnitPriceCents, index]
      );
    }
    return c;
  }, 'kit_add_to_cart');
  return {
    cartId: cart.id,
    kitId: Number(row.id),
    kitName: row.name,
    currency,
    estimatedTotalCents,
    lines: lines.map((l) => ({
      productId: l.effectiveProductId,
      name: l.name,
      quantity: l.quantity,
      unitPriceCents: l.effectiveUnitPriceCents,
      lineTotalCents: l.effectiveLineTotalCents,
      substituted: l.effectiveProductId !== l.productId,
    })),
  };
}

function kitAvailability(lines) {
  const total = lines.length;
  // 782 (D-861): a line with an available recorded substitute counts
  // as available, and the estimate prices it at the substitute's live
  // price — the buyer sees the swap, never a silently repriced line.
  const available = lines.filter((l) => (l.effectiveAvailable ?? l.available)).length;
  const estimatedTotalCents = lines.reduce(
    (sum, l) => sum + ((l.effectiveAvailable ?? l.available) && l.effectiveLineTotalCents != null ? l.effectiveLineTotalCents : 0),
    0
  );
  return {
    status: total === 0 ? 'none' : available === 0 ? 'none' : available === total ? 'full' : 'partial',
    availableCount: available,
    totalCount: total,
    estimatedTotalCents,
  };
}

function serializeKit(row, lines, fallbackProgram) {
  return {
    id: row.id,
    affiliateProgramId: Number(row.affiliate_program_id),
    programType: row.program_type || null,
    name: row.name,
    description: row.description || null,
    skillId: row.skill_id == null ? null : Number(row.skill_id),
    // G15-781 (D-1931): the kit read carries the skill name so the
    // dashboard can show it without a second lookup; the name comes
    // from the skills_lookup join on the row query, never invented.
    skillName: row.skill_name || null,
    status: row.status,
    // Slice 7a (D-876): kit-level pause rides the kit read so the
    // owner sees it next to the status, never confused with archive.
    paused: Boolean(row.is_paused),
    pauseReason: row.pause_reason || null,
    pausedAt: row.paused_at || null,
    fallbackLabel: row.fallback_label || null,
    fallbackProgram: fallbackProgram
      ? {
          id: Number(fallbackProgram.id),
          programType: fallbackProgram.program_type,
          status: fallbackProgram.status,
        }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: lines,
    availability: kitAvailability(lines),
  };
}

// 783 (D-862): the fallback program must belong to the same supplier
// as the kit's program. A stranger's program reads as not found (a
// 400 at write time, null at read time) so its existence is never
// leaked and a supplier cannot advertise someone else's program as
// their fallback.
async function loadFallbackProgram(fallbackProgramId, programId) {
  if (fallbackProgramId == null) return null;
  const { rows } = await pool.query(
    // G15-B8 (D-922): a fallback program is re-checked live at preview
    // time — a closed fallback stops resolving, so a dead program is
    // never presented as the fallback.
    `SELECT id, program_type, status FROM affiliate_programs
      WHERE id = $1 AND status = 'active'
        AND helper_id = (SELECT helper_id FROM affiliate_programs WHERE id = $2)`,
    [fallbackProgramId, programId]
  );
  return rows[0] || null;
}

async function createKit({ programId, ownerId, name, description, skillId, fallbackLabel, fallbackProgramId }) {
  if (!isValidKitName(name)) {
    throw new AppError('A kit name of 1-120 characters is required', 400, 'validation_failed');
  }
  const trimmedName = name.trim();
  const trimmedDescription = description == null ? null : String(description).trim();
  if (trimmedDescription != null && trimmedDescription.length > KIT_DESCRIPTION_MAX) {
    throw new AppError('A kit description of at most 2000 characters is allowed', 400, 'validation_failed');
  }
  let skill = null;
  if (skillId != null) {
    const skillNum = Number(skillId);
    if (!Number.isInteger(skillNum) || skillNum <= 0 || !(await skillExists(skillNum))) {
      throw new AppError('Skill not found', 400, 'skill_not_found');
    }
    skill = skillNum;
  }
  let fallback = null;
  if (fallbackLabel != null || fallbackProgramId != null) {
    if (!isValidFallbackLabel(fallbackLabel)) {
      throw new AppError('A fallback label of 1-80 characters is required', 400, 'validation_failed');
    }
    if (fallbackProgramId != null) {
      const fallbackNum = Number(fallbackProgramId);
      if (!Number.isInteger(fallbackNum) || fallbackNum <= 0) {
        throw new AppError('Fallback program not found', 400, 'fallback_program_not_found');
      }
      fallback = await loadFallbackProgram(fallbackNum, programId);
      if (!fallback) throw new AppError('Fallback program not found', 400, 'fallback_program_not_found');
      if (fallbackNum === Number(programId)) {
        throw new AppError('A kit cannot fall back to its own program', 400, 'validation_failed');
      }
      if (fallback.status !== 'active') {
        throw new AppError('Fallback program is not active', 400, 'fallback_program_inactive');
      }
    }
  }
  const clash = await pool.query(
    `SELECT id FROM affiliate_supplier_kits
      WHERE affiliate_program_id = $1 AND status = 'active' AND lower(name) = lower($2)`,
    [programId, trimmedName]
  );
  if (clash.rows.length) {
    throw new AppError('An active kit with this name already exists for this program', 409, 'duplicate_kit_name');
  }
  const { rows } = await pool.query(
    `INSERT INTO affiliate_supplier_kits
         (affiliate_program_id, created_by, name, description, skill_id, fallback_label, fallback_program_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      programId,
      ownerId,
      trimmedName,
      trimmedDescription || null,
      skill,
      fallbackLabel == null ? null : String(fallbackLabel).trim(),
      fallback ? Number(fallback.id) : null,
    ]
  );
  logger.info('Supplier kit created', { kitId: rows[0].id, programId });
  // G15-781: re-read through loadKitRow so the created kit carries
  // skillName; the INSERT ... RETURNING row has no skills_lookup join.
  const created = await loadKitRow(rows[0].id, programId);
  return serializeKit(created, [], fallback);
}

async function listKits(programId, { includeArchived = false } = {}) {
  const { rows } = await pool.query(
    `SELECT k.*, ap.program_type AS program_type, sl.name AS skill_name
       FROM affiliate_supplier_kits k
       JOIN affiliate_programs ap ON ap.id = k.affiliate_program_id
       LEFT JOIN skills_lookup sl ON sl.id = k.skill_id
      WHERE k.affiliate_program_id = $1
        AND ($2 OR k.status = 'active')
      ORDER BY k.created_at DESC`,
    [programId, includeArchived]
  );
  const out = [];
  for (const row of rows) {
    const lines = await resolveKitItems(row.id);
    const fallback = row.fallback_program_id
      ? await loadFallbackProgram(row.fallback_program_id, programId)
      : null;
    out.push(serializeKit(row, lines, fallback));
  }
  return out;
}

async function getKitDetail(kitId, programId) {
  const row = await loadKitRow(kitId, programId);
  if (!row) return null;
  const lines = await resolveKitItems(kitId);
  const fallback = row.fallback_program_id
    ? await loadFallbackProgram(row.fallback_program_id, programId)
    : null;
  return serializeKit(row, lines, fallback);
}

async function updateKit(kitId, programId, { name, description, skillId, fallbackLabel, fallbackProgramId }) {
  const row = await loadKitRow(kitId, programId);
  if (!row) return null;
  const patch = {};
  if (name !== undefined) {
    if (!isValidKitName(name)) {
      throw new AppError('A kit name of 1-120 characters is required', 400, 'validation_failed');
    }
    const trimmedName = name.trim();
    const clash = await pool.query(
      `SELECT id FROM affiliate_supplier_kits
        WHERE affiliate_program_id = $1 AND status = 'active'
          AND lower(name) = lower($2) AND id <> $3`,
      [programId, trimmedName, kitId]
    );
    if (clash.rows.length) {
      throw new AppError('An active kit with this name already exists for this program', 409, 'duplicate_kit_name');
    }
    patch.name = trimmedName;
  }
  if (description !== undefined) {
    const trimmed = description == null ? null : String(description).trim();
    if (trimmed != null && trimmed.length > KIT_DESCRIPTION_MAX) {
      throw new AppError('A kit description of at most 2000 characters is allowed', 400, 'validation_failed');
    }
    patch.description = trimmed || null;
  }
  if (skillId !== undefined) {
    if (skillId == null) {
      patch.skill_id = null;
    } else {
      const skillNum = Number(skillId);
      if (!Number.isInteger(skillNum) || skillNum <= 0 || !(await skillExists(skillNum))) {
        throw new AppError('Skill not found', 400, 'skill_not_found');
      }
      patch.skill_id = skillNum;
    }
  }
  if (fallbackLabel !== undefined || fallbackProgramId !== undefined) {
    const nextLabel = fallbackLabel !== undefined ? fallbackLabel : row.fallback_label;
    const nextProgram = fallbackProgramId !== undefined ? fallbackProgramId : row.fallback_program_id;
    if (nextLabel == null && nextProgram == null) {
      patch.fallback_label = null;
      patch.fallback_program_id = null;
    } else {
      if (!isValidFallbackLabel(nextLabel)) {
        throw new AppError('A fallback label of 1-80 characters is required', 400, 'validation_failed');
      }
      let fallback = null;
      if (nextProgram != null) {
        const fallbackNum = Number(nextProgram);
        if (!Number.isInteger(fallbackNum) || fallbackNum <= 0) {
          throw new AppError('Fallback program not found', 400, 'fallback_program_not_found');
        }
        fallback = await loadFallbackProgram(fallbackNum, programId);
        if (!fallback) throw new AppError('Fallback program not found', 400, 'fallback_program_not_found');
        if (fallbackNum === Number(programId)) {
          throw new AppError('A kit cannot fall back to its own program', 400, 'validation_failed');
        }
        if (fallback.status !== 'active') {
          throw new AppError('Fallback program is not active', 400, 'fallback_program_inactive');
        }
      }
      patch.fallback_label = String(nextLabel).trim();
      patch.fallback_program_id = fallback ? Number(fallback.id) : null;
    }
  }
  if (Object.keys(patch).length === 0) {
    const lines = await resolveKitItems(kitId);
    const fallback = row.fallback_program_id
      ? await loadFallbackProgram(row.fallback_program_id, programId)
      : null;
    return serializeKit(row, lines, fallback);
  }
  const sets = [];
  const values = [];
  for (const [key, value] of Object.entries(patch)) {
    values.push(value);
    sets.push(`${key} = $${values.length}`);
  }
  values.push(kitId);
  await pool.query(
    `UPDATE affiliate_supplier_kits
        SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP
      WHERE id = $${values.length}`,
    values
  );
  // G15-781: re-read through loadKitRow so the updated kit carries
  // skillName; the UPDATE ... RETURNING row has no skills_lookup join.
  const fresh = await loadKitRow(kitId, programId);
  const lines = await resolveKitItems(kitId);
  const fallback = fresh.fallback_program_id
    ? await loadFallbackProgram(fresh.fallback_program_id, programId)
    : null;
  return serializeKit(fresh, lines, fallback);
}

async function setKitStatus(kitId, programId, status) {
  const row = await loadKitRow(kitId, programId);
  if (!row) return null;
  if (row.status === status) {
    const lines = await resolveKitItems(kitId);
    const fallback = row.fallback_program_id
      ? await loadFallbackProgram(row.fallback_program_id, programId)
      : null;
    return serializeKit(row, lines, fallback);
  }
  if (status === 'active') {
    const clash = await pool.query(
      `SELECT id FROM affiliate_supplier_kits
        WHERE affiliate_program_id = $1 AND status = 'active'
          AND lower(name) = lower($2) AND id <> $3`,
      [programId, row.name, kitId]
    );
    if (clash.rows.length) {
      throw new AppError('An active kit with this name already exists for this program', 409, 'duplicate_kit_name');
    }
  }
  await pool.query(
    `UPDATE affiliate_supplier_kits
        SET status = $1, updated_at = CURRENT_TIMESTAMP
      WHERE id = $2`,
    [status, kitId]
  );
  // G15-781: re-read through loadKitRow so the kit carries skillName;
  // the UPDATE ... RETURNING row has no skills_lookup join.
  const fresh = await loadKitRow(kitId, programId);
  const lines = await resolveKitItems(kitId);
  const fallback = fresh.fallback_program_id
    ? await loadFallbackProgram(fresh.fallback_program_id, programId)
    : null;
  return serializeKit(fresh, lines, fallback);
}

// Slice 7a (D-876): pause or resume a whole kit. Pause is a flag
// on the kit row (the status enum is untouched — pausing never looks
// like withdrawing, and resuming never needs a name check). A paused
// kit gates every line at read time (resolveKitItems), so its
// estimate is zero and the public preview reads as paused, while the
// lines themselves are untouched: resuming restores exactly what was
// there. Same idempotent shape as archive/restore.
async function setKitPaused(kitId, programId, { paused, reason, actorId }) {
  const row = await loadKitRow(kitId, programId);
  if (!row) return null;
  const wantPaused = paused === true;
  let trimmedReason = null;
  if (wantPaused) {
    trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    if (trimmedReason.length < 1 || trimmedReason.length > 500) {
      throw new AppError('A pause reason of 1-500 characters is required', 400, 'validation_failed');
    }
  }
  if (Boolean(row.is_paused) === wantPaused) {
    const lines = await resolveKitItems(kitId);
    const fallback = row.fallback_program_id
      ? await loadFallbackProgram(row.fallback_program_id, programId)
      : null;
    return serializeKit(row, lines, fallback);
  }
  await pool.query(
    `UPDATE affiliate_supplier_kits
        SET is_paused = $1, pause_reason = $2, paused_at = $3, paused_by = $4,
            updated_at = CURRENT_TIMESTAMP
      WHERE id = $5`,
    [wantPaused, trimmedReason, wantPaused ? new Date() : null, wantPaused ? actorId : null, kitId]
  );
  // G15-781: re-read through loadKitRow so the kit carries skillName;
  // the UPDATE ... RETURNING row has no skills_lookup join.
  const fresh = await loadKitRow(kitId, programId);
  const lines = await resolveKitItems(kitId);
  const fallback = fresh.fallback_program_id
    ? await loadFallbackProgram(fresh.fallback_program_id, programId)
    : null;
  logger.info('Supplier kit pause changed', { kitId, programId, paused: wantPaused });
  return serializeKit(fresh, lines, fallback);
}

async function addKitItem(kitId, programId, { productId, quantity, notes, sortOrder }) {
  const row = await loadKitRow(kitId, programId);
  if (!row) return null;
  if (row.status !== 'active') {
    throw new AppError('Items can only be added to an active kit', 409, 'kit_archived');
  }
  if (productId == null || typeof productId !== 'string' || !productId.trim()) {
    throw new AppError('A product id is required', 400, 'validation_failed');
  }
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > KIT_ITEM_QUANTITY_MAX) {
    throw new AppError('Quantity must be a whole number from 1 to 999', 400, 'validation_failed');
  }
  const trimmedNotes = notes == null ? null : String(notes).trim();
  if (trimmedNotes != null && trimmedNotes.length > KIT_ITEM_NOTES_MAX) {
    throw new AppError('Item notes of at most 500 characters are allowed', 400, 'validation_failed');
  }
  const product = await pool.query(
    'SELECT id FROM marketplace_products WHERE id = $1',
    [productId.trim()]
  );
  if (!product.rows.length) {
    throw new AppError('Product not found', 404, 'product_not_found');
  }
  const clash = await pool.query(
    `SELECT id FROM affiliate_supplier_kit_items WHERE kit_id = $1 AND product_id = $2`,
    [kitId, productId.trim()]
  );
  if (clash.rows.length) {
    throw new AppError('This product is already in the kit', 409, 'duplicate_kit_item');
  }
  const { rows } = await pool.query(
    `INSERT INTO affiliate_supplier_kit_items (kit_id, product_id, quantity, sort_order, notes)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [kitId, productId.trim(), qty, Number.isInteger(Number(sortOrder)) ? Number(sortOrder) : 0, trimmedNotes || null]
  );
  logger.info('Supplier kit item added', { kitId, itemId: rows[0].id, programId });
  return getKitDetail(kitId, programId);
}

async function updateKitItem(kitId, programId, itemId, { quantity, notes, sortOrder }) {
  const row = await loadKitRow(kitId, programId);
  if (!row) return null;
  const item = await loadKitItemRow(itemId, kitId);
  if (!item) throw new AppError('Kit item not found', 404, 'kit_item_not_found');
  const patch = {};
  if (quantity !== undefined) {
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > KIT_ITEM_QUANTITY_MAX) {
      throw new AppError('Quantity must be a whole number from 1 to 999', 400, 'validation_failed');
    }
    patch.quantity = qty;
  }
  if (notes !== undefined) {
    const trimmed = notes == null ? null : String(notes).trim();
    if (trimmed != null && trimmed.length > KIT_ITEM_NOTES_MAX) {
      throw new AppError('Item notes of at most 500 characters are allowed', 400, 'validation_failed');
    }
    patch.notes = trimmed || null;
  }
  if (sortOrder !== undefined) {
    if (!Number.isInteger(Number(sortOrder))) {
      throw new AppError('Sort order must be a whole number', 400, 'validation_failed');
    }
    patch.sort_order = Number(sortOrder);
  }
  if (Object.keys(patch).length > 0) {
    const sets = [];
    const values = [];
    for (const [key, value] of Object.entries(patch)) {
      values.push(value);
      sets.push(`${key} = $${values.length}`);
    }
    values.push(itemId);
    await pool.query(
      `UPDATE affiliate_supplier_kit_items SET ${sets.join(', ')} WHERE id = $${values.length}`,
      values
    );
  }
  return getKitDetail(kitId, programId);
}

async function removeKitItem(kitId, programId, itemId) {
  const row = await loadKitRow(kitId, programId);
  if (!row) return null;
  const item = await loadKitItemRow(itemId, kitId);
  if (!item) throw new AppError('Kit item not found', 404, 'kit_item_not_found');
  // Substitutions hang off the item and cascade on delete; the history
  // of a removed item is gone with it, which is the same shape as
  // removing a line from an order summary — the kit row is never touched.
  await pool.query('DELETE FROM affiliate_supplier_kit_items WHERE id = $1', [itemId]);
  return getKitDetail(kitId, programId);
}

// 784 (D-863): the kit inventory view. Stock is always derived from
// the live catalog at read time — never stored, never invented. Each
// line reports one stock state: available (the original is live),
// substituted (the original is out and an available recorded
// substitute stands in), unavailable (nothing on the line can be
// supplied right now), or missing (the product row is gone —
// unreachable while the FK holds, kept as a defensive state so a
// dangling line can never read as in stock). The summary counts lines
// by state; the estimated total prices only lines the buyer can
// actually get.
// 785 (D-864): the buyer-facing kit preview. Public and read-only:
// an archived kit is a 404 (a buyer cannot preview a kit the
// supplier withdrew), and the shape carries no program id, owner, or
// timestamps — only what a buyer needs before purchase. Every line is
// a stored line re-resolved live (D-835): names, quantities, live
// prices, substitutions, and the fallback label come from the kit and
// the catalog, never invented.
async function getKitPreview(kitId) {
  const { rows } = await pool.query(
    `SELECT k.*, ap.program_type AS program_type, ap.status AS program_status
       FROM affiliate_supplier_kits k
       JOIN affiliate_programs ap ON ap.id = k.affiliate_program_id
      WHERE k.id = $1`,
    [kitId]
  );
  const row = rows[0];
  // Slice 7b (D-880/D-882): a closed program's kits stop resolving in
  // the public preview — the program ended, so buyers see the same 404
  // as an archived kit, never a live kit from a dead program.
  if (!row || row.status !== 'active' || row.program_status === 'closed') return null;
  let skillName = null;
  if (row.skill_id != null) {
    const skill = await pool.query('SELECT name FROM skills_lookup WHERE id = $1', [row.skill_id]);
    skillName = skill.rows[0]?.name || null;
  }
  const lines = await resolveKitItems(kitId);
  const availability = kitAvailability(lines);
  const fallback = row.fallback_program_id
    ? await loadFallbackProgram(row.fallback_program_id, row.affiliate_program_id)
    : null;
  return {
    id: Number(row.id),
    name: row.name,
    description: row.description || null,
    skillName,
    // Slice 7a (D-876): a paused kit reads as unavailable with its
    // pause reason, and its estimate is zero — the buyer sees the
    // pause, never a silently empty kit.
    paused: Boolean(row.is_paused),
    pauseReason: row.pause_reason || null,
    availability: row.is_paused ? 'paused' : availability.status,
    estimatedTotalCents: availability.estimatedTotalCents,
    fallbackLabel: row.fallback_label || null,
    fallbackProgramType: fallback ? fallback.program_type : null,
    items: lines.map((line) => ({
      productId: line.productId,
      name: line.name,
      quantity: line.quantity,
      imageUrl: line.imageUrl,
      unitPriceCents: line.unitPriceCents,
      effectiveUnitPriceCents: line.effectiveUnitPriceCents,
      effectiveLineTotalCents: line.effectiveLineTotalCents,
      available: line.available,
      effectiveAvailable: line.effectiveAvailable,
      // Slice 7a (D-875, D-876): the buyer sees a paused line as
      // paused (never silently dropped) and the lead time when the
      // supplier set one; an unset lead time is simply absent.
      paused: line.paused,
      leadTimeDays: line.leadTimeDays,
      reason: line.reason,
      substitution: line.substitution
        ? {
            name: line.substitution.name,
            reason: line.substitution.reason,
            quantity: line.substitution.quantity,
            unitPriceCents: line.substitution.unitPriceCents,
            // G15-B8 (D-922): the preview shows the substitute's
            // effective availability (pause and stock included), not
            // the live flag alone — the estimate prices the effective
            // line, so the preview must agree with it.
            available: line.substitution.effectiveAvailable,
          }
        : null,
    })),
  };
}

async function getKitInventory(kitId, programId) {
  const row = await loadKitRow(kitId, programId);
  if (!row) return null;
  const lines = await resolveKitItems(kitId);
  const availability = kitAvailability(lines);
  // G15-B5 (D-919): the kit pause gates every line at once (as in
  // resolveKitItems and the preview), so a paused kit's lines read
  // paused here too instead of available. A missing product still
  // reads missing: the pause does not hide that the product is gone.
  const kitPaused = Boolean(row.is_paused);
  const inventoryLines = lines.map((line) => {
    // Slice 7a (D-874, D-876): two new states join the 784 set. A
    // paused line whose recorded substitute stands in still reads as
    // substituted — the buyer gets the swap — while a paused line
    // with nothing standing in reads as paused, and a live line
    // whose recorded stock is zero reads as out of stock.
    const subStandsIn = Boolean(line.substitution && line.substitution.effectiveAvailable);
    const originalOk = line.available && !line.paused
      && !(line.stockQuantity != null && line.stockQuantity <= 0);
    const stockState = !line.name
      ? 'missing'
      : kitPaused
        ? 'paused'
        : originalOk
          ? 'available'
          : subStandsIn
            ? 'substituted'
            : line.paused
              ? 'paused'
              : line.available && line.stockQuantity != null && line.stockQuantity <= 0
                ? 'out_of_stock'
                : 'unavailable';
    return {
      itemId: line.id,
      productId: line.productId,
      name: line.name,
      quantity: line.quantity,
      stockState,
      paused: line.paused,
      stockQuantity: line.stockQuantity,
      leadTimeDays: line.leadTimeDays,
      reason: line.reason,
      unitPriceCents: line.unitPriceCents,
      effectiveUnitPriceCents: line.effectiveUnitPriceCents,
      effectiveLineTotalCents: line.effectiveLineTotalCents,
      substitution: line.substitution
        ? {
            name: line.substitution.name,
            reason: line.substitution.reason,
            quantity: line.substitution.quantity,
            unitPriceCents: line.substitution.unitPriceCents,
            available: line.substitution.available,
          }
        : null,
    };
  });
  const summary = {
    totalLines: lines.length,
    availableLines: inventoryLines.filter((l) => l.stockState === 'available').length,
    substitutedLines: inventoryLines.filter((l) => l.stockState === 'substituted').length,
    unavailableLines: inventoryLines.filter((l) => l.stockState === 'unavailable').length,
    missingLines: inventoryLines.filter((l) => l.stockState === 'missing').length,
    pausedLines: inventoryLines.filter((l) => l.stockState === 'paused').length,
    outOfStockLines: inventoryLines.filter((l) => l.stockState === 'out_of_stock').length,
    estimatedTotalCents: availability.estimatedTotalCents,
  };
  return {
    kitId: Number(kitId),
    kitName: row.name,
    kitStatus: row.status,
    availability: availability.status,
    summary,
    lines: inventoryLines,
  };
}

async function recordSubstitution(kitId, programId, itemId, { substituteProductId, reason, actorId }) {
  const row = await loadKitRow(kitId, programId);
  if (!row) return null;
  if (row.status !== 'active') {
    throw new AppError('Substitutions can only be recorded on an active kit', 409, 'kit_archived');
  }
  const item = await loadKitItemRow(itemId, kitId);
  if (!item) throw new AppError('Kit item not found', 404, 'kit_item_not_found');
  const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
  if (trimmedReason.length < 1 || trimmedReason.length > SUBSTITUTION_REASON_MAX) {
    throw new AppError('A substitution reason of 1-500 characters is required', 400, 'validation_failed');
  }
  if (substituteProductId == null || typeof substituteProductId !== 'string' || !substituteProductId.trim()) {
    throw new AppError('A substitute product id is required', 400, 'validation_failed');
  }
  const substituteId = substituteProductId.trim();
  if (substituteId === item.product_id) {
    throw new AppError('A product cannot substitute for itself', 400, 'validation_failed');
  }
  const product = await pool.query(
    'SELECT id, is_active, is_available, price_cents FROM marketplace_products WHERE id = $1',
    [substituteId]
  );
  if (!product.rows.length) {
    throw new AppError('Substitute product not found', 404, 'product_not_found');
  }
  const live = product.rows[0];
  if (!live.is_active || !live.is_available || live.price_cents == null) {
    throw new AppError('The substitute product is not available', 409, 'substitute_unavailable');
  }
  const inKit = await pool.query(
    `SELECT id FROM affiliate_supplier_kit_items WHERE kit_id = $1 AND product_id = $2 AND id <> $3`,
    [kitId, substituteId, itemId]
  );
  if (inKit.rows.length) {
    throw new AppError('The substitute product is already in the kit', 409, 'duplicate_kit_item');
  }
  const existing = await pool.query(
    `SELECT id FROM affiliate_supplier_kit_substitutions WHERE kit_item_id = $1 AND status = 'active'`,
    [itemId]
  );
  if (existing.rows.length) {
    throw new AppError('This kit item already has an active substitution; supersede it first', 409, 'active_substitution_exists');
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO affiliate_supplier_kit_substitutions
         (kit_item_id, substitute_product_id, reason, created_by)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [itemId, substituteId, trimmedReason, actorId]
    );
    logger.info('Supplier kit substitution recorded', { kitId, itemId, substitutionId: rows[0].id, programId });
  } catch (error) {
    // The partial unique index is the backstop for a race between the
    // check above and the insert; it reports as the same 409.
    if (error?.code === '23505') {
      throw new AppError('This kit item already has an active substitution; supersede it first', 409, 'active_substitution_exists');
    }
    throw error;
  }
  return getKitDetail(kitId, programId);
}

async function supersedeSubstitution(kitId, programId, itemId, substitutionId) {
  const row = await loadKitRow(kitId, programId);
  if (!row) return null;
  const item = await loadKitItemRow(itemId, kitId);
  if (!item) throw new AppError('Kit item not found', 404, 'kit_item_not_found');
  const { rows } = await pool.query(
    `SELECT * FROM affiliate_supplier_kit_substitutions WHERE id = $1 AND kit_item_id = $2`,
    [substitutionId, itemId]
  );
  if (!rows.length) throw new AppError('Substitution not found', 404, 'substitution_not_found');
  // Idempotent: superseding an already-superseded row returns the
  // current detail, mirroring the archive/restore status handler.
  if (rows[0].status === 'superseded') {
    return getKitDetail(kitId, programId);
  }
  await pool.query(
    `UPDATE affiliate_supplier_kit_substitutions
        SET status = 'superseded', superseded_at = CURRENT_TIMESTAMP
      WHERE id = $1`,
    [substitutionId]
  );
  logger.info('Supplier kit substitution superseded', { kitId, itemId, substitutionId, programId });
  return getKitDetail(kitId, programId);
}

module.exports = {
  KIT_NAME_MAX,
  KIT_DESCRIPTION_MAX,
  KIT_ITEM_NOTES_MAX,
  SUBSTITUTION_REASON_MAX,
  FALLBACK_LABEL_MAX,
  isValidKitName,
  isValidFallbackLabel,
  createKit,
  listKits,
  getKitDetail,
  updateKit,
  setKitStatus,
  setKitPaused,
  addKitItem,
  updateKitItem,
  removeKitItem,
  recordSubstitution,
  supersedeSubstitution,
  getKitInventory,
  getKitPreview,
  resolveKitItems,
  kitAvailability,
  addKitToCart,
};

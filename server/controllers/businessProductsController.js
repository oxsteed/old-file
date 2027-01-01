/**
 * Business Products Controller
 * Handles product listing, inventory, variants, and stock management per business.
 *
 * Endpoints (all under /api/businesses/:businessId/products):
 *   GET    /                              – list products (authorized business members)
 *   GET    /alerts/low-stock             – low-stock alerts (owner)
 *   GET    /:productId                   – get single product (authorized business members)
 *   POST   /                             – create product (owner)
 *   PUT    /:productId                   – update product (owner)
 *   DELETE /:productId                   – soft-delete product (owner)
 *   POST   /:productId/variants          – create variant (owner)
 *   PUT    /:productId/variants/:variantId/inventory – update stock (owner)
 */

const pool = require('../db');
const { AppError } = require('../utils/apiError');
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const marketplaceSync = require('../services/businessProductMarketplaceSync');
const { hubOperationsEnabled } = require('../services/hubOperationsGate');

// The binding marker remains visible to the scoped merchant even while Hub
// intake is paused, so legacy zero stock is never presented as available.
// Only the canonical released, active marketplace listing is operational.
function catalogProjection() {
  const enabled=hubOperationsEnabled()&&process.env.OXSTEED_HUB_COMMERCE_ENABLED==='true';
  return `LEFT JOIN LATERAL (
    SELECT bool_or(c.available>0) AS in_stock,CASE WHEN count(*)=1 THEN max(c.available) ELSE NULL END AS available,min(c.unit_minor) AS min_price,max(c.unit_minor) AS max_price,count(c.marketplace_product_id) AS listing_count
    FROM hub_marketplace_catalog c
    JOIN marketplace_products m ON m.id=c.marketplace_product_id AND m.is_active AND m.source='hub_wms' AND m.source_business_id=c.seller_business_id
    WHERE c.business_product_id=p.id AND c.seller_business_id=p.business_id AND ${enabled?'TRUE':'FALSE'}
  ) hub ON true`;
}

// Serialize legacy writes with actual binding creation. The separate binding
// check takes its snapshot after acquiring the same product lock as WMS.
// DB fences remain authoritative even if another legacy caller bypasses this.
async function lockCatalogProduct(client,productId,businessId) {
  const {rows}=await client.query('SELECT id FROM business_products WHERE id = $1 AND business_id = $2 AND deleted_at IS NULL FOR UPDATE',[productId,businessId]);
  if(!rows.length)throw new AppError('Product not found',404,'not_found');
  const {rows:[binding]}=await client.query('SELECT EXISTS(SELECT 1 FROM wms_commerce_bindings WHERE business_product_id=$1) AS managed_inventory',[productId]);
  if(binding?.managed_inventory)throw new AppError('Warehouse manages this product inventory',409,'warehouse_managed_product');
}

const validMajor = n => typeof n === 'number' && Number.isFinite(n) && /^-?\d+(?:\.\d{1,2})?$/.test(String(n));

// ── List products ────────────────────────────────────────────────────────────
async function listProducts(req, res, next) {
  try {
    const { businessId } = req.params;
    const {
      page = 0,
      limit = 20,
      category,
      search,
      minPrice,
      maxPrice,
      inStock,
      sortBy = 'created_at',
    } = req.query;

    const safeLimit = Math.max(1,Math.min(parseInt(limit)||20,100));
    const safePage = Math.max(0,Math.min(parseInt(page)||0,10000));
    const safeOffset = safePage*safeLimit;
    const params=[businessId];
    let filters='WHERE p.business_id=$1 AND p.deleted_at IS NULL';
    if(category)filters+=` AND p.category=$${params.push(category)}`;
    if(search)filters+=` AND (p.name ILIKE $${params.push('%'+String(search).slice(0,200)+'%')} OR p.description ILIKE $${params.length} OR p.sku ILIKE $${params.length})`;
    for(const [raw,op] of [[minPrice,'>='],[maxPrice,'<=']]){
      if(raw!==undefined){const n=Number(raw);if(!Number.isFinite(n)||n<0)throw new AppError('Invalid price filter',400,'validation_failed');filters+=` AND wb.business_product_id IS NULL AND p.price_cents ${op} $${params.push(Math.round(n*100))}`;}
    }
    if(inStock==='true')filters+=' AND (CASE WHEN wb.business_product_id IS NULL THEN stock.available>0 ELSE hub.in_stock END)';
    const orderBy=({created_at:'p.created_at DESC',price:'p.price_cents ASC',name:'p.name ASC',bestselling:'reviews.review_count DESC'})[sortBy]||'p.created_at DESC';
    // Aggregate stock and reviews independently: joining both child
    // collections multiplies on-hand and reservations by the review count.
    // WMS-bound products explicitly use the authorized released listing
    // availability, not the deliberately-zero legacy inventory.
    const from=`FROM business_products p
      LEFT JOIN wms_commerce_bindings wb ON wb.business_product_id=p.id
      LEFT JOIN marketplace_products mp ON mp.id=p.marketplace_product_id AND mp.business_product_id=p.id
      LEFT JOIN LATERAL (
        SELECT count(v.id) AS variant_count,coalesce(sum(i.stock_quantity),0) AS total_stock,
         coalesce(sum(i.reserved_quantity),0) AS reserved,coalesce(sum(i.stock_quantity-i.reserved_quantity),0) AS available
        FROM business_product_variants v LEFT JOIN business_product_inventory i ON i.variant_id=v.id WHERE v.product_id=p.id
      ) stock ON true
      LEFT JOIN LATERAL (
        SELECT count(*) AS review_count,round(avg(r.rating)::numeric,1) AS avg_rating
        FROM business_product_reviews r WHERE r.product_id=p.id AND r.is_approved=true
      ) reviews ON true
      ${catalogProjection()} ${filters}`;
    const countRow=await pool.query(`SELECT count(*) AS total ${from}`,params);
    const rows=await pool.query(`SELECT p.id,p.name,p.category,p.sku,p.thumbnail_url,p.is_active,p.created_at,
      p.price_cents, p.marketplace_product_id,mp.currency AS mirror_currency,mp.is_active AS mirror_active,(wb.business_product_id IS NOT NULL) AS managed_inventory,
      stock.variant_count,stock.total_stock,stock.reserved,stock.available,reviews.review_count,reviews.avg_rating,
      hub.available AS hub_available,hub.min_price,hub.max_price,hub.listing_count
      ${from} ORDER BY ${orderBy},p.id LIMIT $${params.push(safeLimit)} OFFSET $${params.push(safeOffset)}`,params);

    res.json({
      success: true,
      data: rows.rows.map(p => ({
        id:           p.id,
        name:         p.name,
        category:     p.category,
        price: p.managed_inventory || (p.marketplace_product_id && p.mirror_currency!=='USD') ? null : p.price_cents / 100,
        currencyCode:p.managed_inventory?'HTG':p.marketplace_product_id&&p.mirror_currency!=='USD'?null:'USD',
        inventorySource:p.managed_inventory?'wms':'catalog',
        isPublished:p.managed_inventory?Number(p.listing_count)>0:p.mirror_active===true,
        priceRangeMinor:p.managed_inventory&&p.min_price!=null&&p.max_price!=null?{min:String(p.min_price),max:String(p.max_price)}:null,
        availableStock:p.managed_inventory ? (p.hub_available==null?null:Number(p.hub_available)) : Number(p.available),
        reservedStock:p.managed_inventory?null:Number(p.reserved),
        sku:          p.sku,
        thumbnailUrl: p.thumbnail_url,
        variantCount: parseInt(p.variant_count),
        totalStock: p.managed_inventory?null:parseInt(p.total_stock),
        avgRating:    p.avg_rating ? parseFloat(p.avg_rating) : null,
        reviewCount:  parseInt(p.review_count),
        isActive:     p.is_active,
        createdAt:    p.created_at,
      })),
      total:  parseInt(countRow.rows[0].total),
      page: safePage,
      limit:  safeLimit,
    });
  } catch (error) {
    logger.error('businessProductsController.listProducts', { error });
    next(error);
  }
}

// ── Get single product with variants & reviews ───────────────────────────────
async function getProduct(req, res, next) {
  try {
    const { businessId, productId } = req.params;

    const productResult = await pool.query(
      `SELECT p.*,p.xmin::text AS edit_version,
              reviews.avg_rating,reviews.review_count,
              EXISTS(SELECT 1 FROM wms_commerce_bindings b WHERE b.business_product_id=p.id) AS managed_inventory,
              hub.available AS hub_available,hub.min_price,hub.max_price,hub.listing_count,
              (SELECT m.currency FROM marketplace_products m WHERE m.id=p.marketplace_product_id AND m.business_product_id=p.id) AS mirror_currency,
              (SELECT m.is_active FROM marketplace_products m WHERE m.id=p.marketplace_product_id AND m.business_product_id=p.id) AS mirror_active
       FROM business_products p
       LEFT JOIN LATERAL (SELECT round(avg(pr.rating)::numeric,1) AS avg_rating,count(*) AS review_count FROM business_product_reviews pr WHERE pr.product_id=p.id AND pr.is_approved=true) reviews ON true
       ${catalogProjection()}
       WHERE p.id = $1 AND p.business_id = $2 AND p.deleted_at IS NULL`,
      [productId, businessId]
    );
    if (!productResult.rows.length) throw new AppError('Product not found', 404, 'not_found');

    const product = productResult.rows[0];
    const canViewPrivateInventory = ['owner', 'manager'].includes(req.businessRole);

    const [variantsResult, imagesResult, reviewsResult] = await Promise.all([
      pool.query(
        `SELECT v.id, v.sku, v.variant_name, v.price_adjustment_cents,
                COALESCE(i.stock_quantity, 0) AS stock,
                i.reorder_level, i.last_restocked
         FROM business_product_variants v
         LEFT JOIN business_product_inventory i ON v.id = i.variant_id
         WHERE v.product_id = $1 ORDER BY v.created_at ASC`,
        [productId]
      ),
      pool.query(
        `SELECT id, image_url, alt_text, sort_order
         FROM business_product_gallery WHERE product_id = $1 ORDER BY sort_order ASC`,
        [productId]
      ),
      pool.query(
        `SELECT id, customer_id, customer_name, rating, title, comment, created_at
         FROM business_product_reviews
         WHERE product_id = $1 AND is_approved = true
         ORDER BY created_at DESC LIMIT 5`,
        [productId]
      ),
    ]);

    res.json({
      success: true,
      data: {
        id:           product.id,
        name:         product.name,
        description:  product.description,
        category:     product.category,
        price:product.managed_inventory||product.marketplace_product_id&&product.mirror_currency!=='USD'?null:product.price_cents/100,
        currencyCode:product.managed_inventory?'HTG':product.marketplace_product_id&&product.mirror_currency!=='USD'?null:'USD',
        inventorySource:product.managed_inventory?'wms':'catalog',
        isPublished:product.managed_inventory?Number(product.listing_count)>0:product.mirror_active===true,
        priceRangeMinor:product.managed_inventory&&product.min_price!=null&&product.max_price!=null?{min:String(product.min_price),max:String(product.max_price)}:null,
        availableStock:product.managed_inventory&&product.hub_available!=null?Number(product.hub_available):null,
        ...(canViewPrivateInventory && !product.managed_inventory ? { cost: product.cost_cents / 100 } : {}),
        sku:          product.sku,
        thumbnailUrl: product.thumbnail_url,
        isActive:     product.is_active,
        avgRating:    product.avg_rating ? parseFloat(product.avg_rating) : null,
        reviewCount:  parseInt(product.review_count),
        createdAt:    product.created_at,
        updatedAt:    product.updated_at,editVersion:product.edit_version,
        variants: variantsResult.rows.map(v => ({
          id:             v.id,
          sku:            v.sku,
          name:           v.variant_name,
          priceAdjustment: product.managed_inventory?null:v.price_adjustment_cents / 100,
          stock:product.managed_inventory?null:parseInt(v.stock),
          ...(canViewPrivateInventory && !product.managed_inventory ? {
            reorderLevel: v.reorder_level,
            lastRestocked: v.last_restocked,
          } : {}),
        })),
        images:  imagesResult.rows,
        reviews: reviewsResult.rows,
      },
    });
  } catch (error) {
    logger.error('businessProductsController.getProduct', { error });
    next(error);
  }
}

// ── Create product ───────────────────────────────────────────────────────────
async function createProduct(req, res, next) {
  try {
    const { businessId } = req.params;
    const { name, description, category, price, cost, sku, isActive = true } = req.body;

    if(req.body.currencyCode!==undefined&&req.body.currencyCode!=='USD')throw new AppError('Catalog currency must be USD',400,'validation_failed');
    if (typeof name !== 'string' || !name.trim() || name.length > 255)
      throw new AppError('Product name required (1-255 chars)', 400, 'validation_failed');
    if (typeof category !== 'string' || !category.trim())
      throw new AppError('Category required', 400, 'validation_failed');
    if (!validMajor(price) || price < 0 || price > 1000000)
      throw new AppError('Valid price required (0–1,000,000)', 400, 'validation_failed');
    if (cost !== undefined && (!validMajor(cost) || cost < 0 || cost > 1000000))
      throw new AppError('Cost must be between 0 and 1,000,000', 400, 'validation_failed');
    if (typeof sku !== 'string' || !sku.trim() || sku.length > 100)
      throw new AppError('SKU required (1-100 chars)', 400, 'validation_failed');

    const skuCheck = await pool.query(
      'SELECT id FROM business_products WHERE business_id = $1 AND sku = $2',
      [businessId, sku.trim()]
    );
    if (skuCheck.rows.length) throw new AppError('SKU already exists', 409, 'duplicate_sku');

    const result = await pool.query(
      `INSERT INTO business_products
         (business_id, name, description, category, price_cents, cost_cents, sku, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING *`,
      [
        businessId, name.trim(), (description || '').trim(), category.trim(),
        Math.round(price * 100),
        cost ? Math.round(cost * 100) : 0,
        sku.trim(), isActive,
      ]
    );

    logger.info('Product created', { productId: result.rows[0].id, businessId });
    res.status(201).json({ success: true, data: result.rows[0] });
  } catch (error) {
    logger.error('businessProductsController.createProduct', { error });
    next(error);
  }
}

// ── Update product ───────────────────────────────────────────────────────────
async function updateProduct(req, res, next) {
  try {
    const { businessId, productId } = req.params;
    const { name, description, category, price, cost, isActive, expectedEditVersion } = req.body;
    if(req.body.currencyCode!==undefined&&req.body.currencyCode!=='USD')throw new AppError('Catalog currency must be USD',400,'validation_failed');
    if(expectedEditVersion!==undefined&&!/^\d+$/.test(String(expectedEditVersion)))throw new AppError('Invalid edit version',400,'validation_failed');

    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 255))
      throw new AppError('Product name must be 1-255 characters', 400, 'validation_failed');
    if (description !== undefined && typeof description !== 'string')
      throw new AppError('Description must be text', 400, 'validation_failed');
    if (category !== undefined && (typeof category !== 'string' || !category.trim()))
      throw new AppError('Category must be text', 400, 'validation_failed');
    if (price !== undefined && (!validMajor(price) || price < 0 || price > 1000000))
      throw new AppError('Valid price required (0-1,000,000)', 400, 'validation_failed');
    if (cost !== undefined && (!validMajor(cost) || cost < 0 || cost > 1000000))
      throw new AppError('Cost must be between 0 and 1,000,000', 400, 'validation_failed');
    if (isActive !== undefined && typeof isActive !== 'boolean')
      throw new AppError('isActive must be boolean', 400, 'validation_failed');

    const sets = [];
    const params = [productId, businessId];
    const p = () => `$${params.length}`;

    if (name !== undefined)        { params.push(name.trim());               sets.push(`name = ${p()}`); }
    if (description !== undefined) { params.push(description.trim());        sets.push(`description = ${p()}`); }
    if (category !== undefined)    { params.push(category.trim());           sets.push(`category = ${p()}`); }
    if (price !== undefined)       { params.push(Math.round(price * 100));   sets.push(`price_cents = ${p()}`); }
    if (cost !== undefined)        { params.push(Math.round(cost * 100));    sets.push(`cost_cents = ${p()}`); }
    if (isActive !== undefined)    { params.push(isActive);                  sets.push(`is_active = ${p()}`); }

    if (!sets.length) throw new AppError('No updates provided', 400, 'validation_failed');

    const result = await withTransaction(pool,async client=>{
      await lockCatalogProduct(client,productId,businessId);
      return client.query(
      `UPDATE business_products SET ${sets.join(', ')}, updated_at = now()
       WHERE id = $1 AND business_id = $2 AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM wms_commerce_bindings b WHERE b.business_product_id=business_products.id) ${expectedEditVersion===undefined?'':`AND xmin::text=$${params.push(String(expectedEditVersion))}`} RETURNING *`,
      params
    );});
    if (!result.rows.length) throw new AppError(expectedEditVersion===undefined?'Product not found':'Product changed; reload before editing', expectedEditVersion===undefined?404:409, expectedEditVersion===undefined?'not_found':'stale_edit');

    // Keep a published mirror honest: name/price edits republish,
    // deactivation unpublishes. If republishing fails, unpublish
    // rather than keep selling at the stale mirror price.
    if (result.rows[0].marketplace_product_id) {
      try {
        if (result.rows[0].is_active) {
          await marketplaceSync.publishBusinessProduct(productId, { businessId });
        } else {
          await marketplaceSync.unpublishBusinessProduct(productId, { businessId });
        }
      } catch (syncError) {
        logger.error('businessProductsController.updateProduct mirror sync', { error: syncError });
        await marketplaceSync.unpublishBusinessProduct(productId, { businessId }).catch(() => {});
      }
    }

    res.json({ success: true, data: result.rows[0] });
  } catch (error) {
    logger.error('businessProductsController.updateProduct', { error });
    next(error);
  }
}

// ── Delete product (soft) ────────────────────────────────────────────────────
async function deleteProduct(req, res, next) {
  try {
    const { businessId, productId } = req.params;

    // Scoped delete with a checked result (D-2423): a manager of another
    // business gets the same 404 as a missing product, and the mirror
    // unpublish below only runs for a product this business owns.
    const { rows: deleted } = await withTransaction(pool,async client=>{
      await lockCatalogProduct(client,productId,businessId);
      return client.query(
      `UPDATE business_products SET deleted_at = now()
        WHERE id = $1 AND business_id = $2 AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM wms_commerce_bindings b WHERE b.business_product_id=business_products.id)
        RETURNING id`,
      [productId, businessId]
    );});
    if (!deleted.length) throw new AppError('Product not found', 404, 'not_found');
    // A deleted catalog product must stop selling through its
    // marketplace mirror in the same request, not at the next sync.
    await marketplaceSync.unpublishBusinessProduct(productId, { businessId });

    res.json({ success: true, message: 'Product deleted' });
  } catch (error) {
    logger.error('businessProductsController.deleteProduct', { error });
    next(error);
  }
}

// ── Create variant ───────────────────────────────────────────────────────────
async function createVariant(req, res, next) {
  try {
    const { businessId, productId } = req.params;
    const { variantName, sku, priceAdjustment = 0, stock = 0, reorderLevel = 10 } = req.body;

    if(typeof variantName!=='string'||!variantName.trim()||variantName.length>255||typeof sku!=='string'||!sku.trim()||sku.length>100||
      !validMajor(priceAdjustment)||Math.abs(priceAdjustment)>1000000||
      !Number.isSafeInteger(stock)||stock<0||stock>100000000||!Number.isSafeInteger(reorderLevel)||reorderLevel<0||reorderLevel>100000000)
      throw new AppError('Invalid variant terms',400,'validation_failed');
    const variant = await withTransaction(pool, async (client) => {
      await lockCatalogProduct(client,productId,businessId);
      const varResult = await client.query(
        `INSERT INTO business_product_variants (product_id, variant_name, sku, price_adjustment_cents)
         VALUES ($1,$2,$3,$4) RETURNING *`,
        [productId, variantName.trim(), sku.trim(), Math.round(priceAdjustment * 100)]
      );
      const variantId = varResult.rows[0].id;

      await client.query(
        `INSERT INTO business_product_inventory (variant_id, stock_quantity, reorder_level)
         VALUES ($1,$2,$3)`,
        [variantId, stock, reorderLevel]
      );
      await client.query(
        `INSERT INTO business_product_stock_history (variant_id, change_type, quantity_change, reason)
         VALUES ($1,'initial',$2,'Product variant created')`,
        [variantId, stock]
      );
      return varResult.rows[0];
    });

    await marketplaceSync.syncStock(productId, { businessId });
    res.status(201).json({ success: true, data: variant });
  } catch (error) {
    logger.error('businessProductsController.createVariant', { error });
    next(error);
  }
}

// ── Update variant inventory ─────────────────────────────────────────────────
async function updateVariantInventory(req, res, next) {
  try {
    const { businessId, productId, variantId } = req.params;
    const { quantityChange, reason = 'Manual adjustment', requestId } = req.body;
    if(requestId!==undefined&&(typeof requestId!=='string'||!/^[-a-f0-9]{36}$/i.test(requestId)))throw new AppError('Invalid request ID',400,'validation_failed');

    if (!Number.isSafeInteger(quantityChange)||quantityChange===0||Math.abs(quantityChange)>100000000||typeof reason!=='string'||!reason.trim()||reason.length>500)
      throw new AppError('Quantity change required', 400, 'validation_failed');

    const inventory = await withTransaction(pool, async (client) => {
      await lockCatalogProduct(client,productId,businessId);
      const cur = await client.query(
        `SELECT pi.stock_quantity,pi.reserved_quantity
           FROM business_product_inventory pi
           JOIN business_product_variants v ON v.id = pi.variant_id
           JOIN business_products p ON p.id = v.product_id
          WHERE pi.variant_id = $1
            AND v.product_id = $2
            AND p.business_id = $3
            AND p.deleted_at IS NULL
          FOR UPDATE OF pi`,
        [variantId, productId, businessId]
      );
      if (!cur.rows.length) throw new AppError('Variant not found', 404, 'not_found');

      if(requestId){
        const {rows:[prior]}=await client.query(
         "SELECT quantity_change,reason,created_by FROM business_product_stock_history WHERE variant_id=$1 AND reference_type='hub_manual_adjustment' AND reference_id=$2",[variantId,requestId]);
        if(prior){
          if(Number(prior.quantity_change)!==quantityChange||prior.reason!==reason.trim()||String(prior.created_by)!==String(req.user?.id))
            throw new AppError('Inventory request changed',409,'inventory_request_conflict');
          return {...cur.rows[0],replayed:true};
        }
      }
      const newStock = cur.rows[0].stock_quantity + quantityChange;
      if (newStock < Number(cur.rows[0].reserved_quantity||0)||newStock>2147483647) throw new AppError('Insufficient stock', 400, 'insufficient_stock');

      const result = await client.query(
        `UPDATE business_product_inventory
         SET stock_quantity = $1, updated_at = now()
         WHERE variant_id = $2 RETURNING *`,
        [newStock, variantId]
      );
      await client.query(
        `INSERT INTO business_product_stock_history (variant_id, change_type, quantity_change, reason,created_by, reference_type,reference_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [variantId, 'adjustment', quantityChange, reason.trim(),req.user?.id||null,requestId?'hub_manual_adjustment':null,requestId||null]
      );
      return result.rows[0];
    });

    await marketplaceSync.syncStock(productId, { businessId });
    res.json({ success: true, data: { stock: inventory.stock_quantity, lastUpdated: inventory.updated_at,replayed:!!inventory.replayed } });
  } catch (error) {
    logger.error('businessProductsController.updateVariantInventory', { error });
    next(error);
  }
}

// ── Low-stock alerts ─────────────────────────────────────────────────────────
async function getLowStockAlerts(req, res, next) {
  try {
    const { businessId } = req.params;

    const result = await pool.query(
      `SELECT p.id, p.name, p.category,
              v.id AS variant_id, v.sku, v.variant_name,
              pi.stock_quantity, pi.reorder_level
       FROM business_products p
       JOIN business_product_variants v  ON p.id = v.product_id
       JOIN business_product_inventory pi ON v.id = pi.variant_id
       WHERE p.business_id = $1
         AND pi.stock_quantity <= pi.reorder_level
         AND p.deleted_at IS NULL AND p.is_active=true
         AND NOT EXISTS(SELECT 1 FROM wms_commerce_bindings wb WHERE wb.business_product_id=p.id)
       ORDER BY pi.stock_quantity ASC`,
      [businessId]
    );

    res.json({
      success: true,
      data: result.rows.map(r => ({
        productId:    r.id,
        productName:  r.name,
        category:     r.category,
        variantId:    r.variant_id,
        sku:          r.sku,
        variantName:  r.variant_name,
        currentStock: parseInt(r.stock_quantity),
        reorderLevel: parseInt(r.reorder_level),
      })),
      alertCount: result.rows.length,
    });
  } catch (error) {
    logger.error('businessProductsController.getLowStockAlerts', { error });
    next(error);
  }
}

// ── Stock movement history ──────────────────────────────────────────────────
async function getStockHistory(req, res, next) {
  try {
    const { businessId, productId } = req.params;
    const result = await pool.query(
      `SELECT h.id, h.change_type, h.quantity_change, h.reason,
              h.reference_type, h.reference_id, h.created_at,
              v.variant_name, v.sku
         FROM business_product_stock_history h
         JOIN business_product_variants v ON v.id = h.variant_id
         JOIN business_products p ON p.id = v.product_id
        WHERE p.id = $1 AND p.business_id = $2
        ORDER BY h.created_at DESC, h.id DESC
        LIMIT 50`,
      [productId, businessId]
    );
    res.json({
      success: true,
      data: result.rows.map(r => ({
        id: r.id,
        changeType: r.change_type,
        quantityChange: parseInt(r.quantity_change),
        reason: r.reason,
        referenceType: r.reference_type,
        referenceId: r.reference_id,
        variantName: r.variant_name,
        sku: r.sku,
        createdAt: r.created_at,
      })),
    });
  } catch (error) {
    logger.error('businessProductsController.getStockHistory', { error });
    next(error);
  }
}

module.exports = {
  listProducts,
  getProduct,
  createProduct,
  updateProduct,
  deleteProduct,
  createVariant,
  updateVariantInventory,
  getLowStockAlerts,
  getStockHistory,
};

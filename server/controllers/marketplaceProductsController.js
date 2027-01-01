const {verifiedPurchaseSql}=require('../services/marketplaceVerifiedPurchase');
const { resolvePublicDisplayName }=require('../utils/publicDisplayName');
const pool = require('../db');
const { sendError, sendSuccess } = require('../utils/apiError');
const logger = require('../utils/logger');
const { isPageHidden } = require('../services/pageVisibility');
const { normalizeCurrencyCode, isValidCurrencyCode } = require('../utils/currencyPrecision');
const {hubOperationsEnabled}=require('../services/hubOperationsGate');
function hubProductVisibility(){return hubOperationsEnabled()&&process.env.OXSTEED_HUB_COMMERCE_ENABLED==='true'?
  "(mp.source IS DISTINCT FROM 'hub_wms' OR EXISTS (SELECT 1 FROM hub_marketplace_catalog hc WHERE hc.marketplace_product_id=mp.id AND hc.available>0))":"mp.source IS DISTINCT FROM 'hub_wms'";}


const MAX_PRODUCT_PRICE_MINOR = 2147483647; // PostgreSQL marketplace_products.price_cents INTEGER.

function exactMinorBound(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount >= 0 && amount <= MAX_PRODUCT_PRICE_MINOR ? amount : null;
}

// New single-currency search contract. Values are already minor units;
// no rounding or conversion. Preserve the legacy unscoped major-price
// behavior for old clients that did not request a currency.
function parsePriceScope(query) {
  const { currency, minPriceMinor, maxPriceMinor, minPrice, maxPrice } = query;
  const hasMinor = minPriceMinor !== undefined || maxPriceMinor !== undefined;
  if (currency === undefined) {
    if (hasMinor) return { error: 'A currency is required for minor-unit price filters' };
    return {
      currency: null,
      min: minPrice ? Math.ceil(parseFloat(minPrice) * 100) : null,
      max: maxPrice ? Math.floor(parseFloat(maxPrice) * 100) : null,
    };
  }
  const code = normalizeCurrencyCode(currency);
  if (!code || !isValidCurrencyCode(code)) return { error: 'A valid currency is required' };
  if (minPrice !== undefined || maxPrice !== undefined) {
    return { error: 'Use minor-unit price filters with a currency' };
  }
  const min = minPriceMinor === undefined ? null : exactMinorBound(minPriceMinor);
  const max = maxPriceMinor === undefined ? null : exactMinorBound(maxPriceMinor);
  if ((minPriceMinor !== undefined && min === null) || (maxPriceMinor !== undefined && max === null)
      || (min !== null && max !== null && min > max)) {
    return { error: 'Price bounds must be nonnegative whole minor units in range, with min no greater than max' };
  }
  return { currency: code, min, max };
}

function appendPriceScope(sql, params, scope) {
  if (scope.currency) {
    params.push(scope.currency);
    sql += ` AND UPPER(mp.currency) = $${params.length}`;
  }
  if (scope.min !== null) {
    params.push(scope.min);
    sql += ` AND mp.price_cents >= $${params.length}`;
  }
  if (scope.max !== null) {
    params.push(scope.max);
    sql += ` AND mp.price_cents <= $${params.length}`;
  }
  return sql;
}

// Calculate offsets against the effective capped page size, not the raw
// requested limit, and reject values that cannot be represented safely.
function productPagination(page, limit, cap = 100) {
  const pageNumber = Number(page);
  const requestedLimit = Number(limit);
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || !Number.isSafeInteger(requestedLimit) || requestedLimit < 1) return null;
  const safeLimit = Math.min(requestedLimit, cap);
  const offset = (pageNumber - 1) * safeLimit;
  if (!Number.isSafeInteger(offset)) return null;
  return { pageNumber, safeLimit, offset };
}


/**
 * Browse marketplace products with advanced filtering and sorting
 * GET /api/marketplace/products/browse?minPrice=X&maxPrice=Y&skillIds=1,2&sortBy=rating&page=1&limit=20
 * Exact native-currency alternative: currency=JPY&minPriceMinor=100&maxPriceMinor=500
 */
const browseProducts = async (req, res) => {
  try {
    const { minPrice, maxPrice, skillIds, sortBy = 'newest', category, page = 1, limit = 20 } = req.query;
    const pagination = productPagination(page, limit);
    const priceScope = parsePriceScope(req.query);
    if (!pagination || priceScope.error) {
      return sendError(res, 400, priceScope.error || 'Invalid page or limit', 'validation_failed');
    }
    const { pageNumber, safeLimit, offset } = pagination;

    // Parse skill IDs array
    const skillIdArray = skillIds ? skillIds.split(',').map(id => parseInt(id)).filter(id => !isNaN(id)) : [];

    // GROUP BY mp.id already produces one row per product. A top-level
    // DISTINCT on the JSON aggregate fails PostgreSQL equality lookup.
    let query = `
      SELECT
        mp.id, mp.name, mp.description, mp.category, mp.sku, mp.price_cents, mp.currency,
        mp.product_image_url, mp.is_available, mp.source, mp.external_id,
        COALESCE((SELECT AVG(pr.rating)::numeric(2,1) FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE),CASE WHEN mp.source<>'internal' THEN mp.avg_rating END) AS avg_rating,
        (SELECT CASE WHEN COUNT(*)>0 THEN COUNT(*)::int WHEN mp.source<>'internal' THEN COALESCE(mp.rating_count,0) ELSE 0 END FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE) AS rating_count, mp.in_carts_count,
        COALESCE(
          json_agg(DISTINCT jsonb_build_object('id', sl.id, 'name', sl.name))
          FILTER (WHERE sl.id IS NOT NULL),
          '[]'::json
        ) as skills
      FROM marketplace_products mp
      LEFT JOIN marketplace_product_skills mps ON mp.id = mps.product_id
      LEFT JOIN skills_lookup sl ON mps.skill_id = sl.id
      WHERE mp.is_active = TRUE AND mp.is_available = TRUE AND ${hubProductVisibility()}
    `;

    const params = [];
    let paramCount = 1;

    // Filter by price range
    query = appendPriceScope(query, params, priceScope);
    paramCount = params.length + 1;

    // Filter by multiple skill IDs (ALL of them must match)
    if (skillIdArray.length > 0) {
      query += ` AND mps.skill_id = ANY($${paramCount}::int[])`;
      params.push(skillIdArray);
      paramCount++;
    }

    // Filter by category
    if (category && category.trim()) {
      query += ` AND mp.category ILIKE $${paramCount}`;
      params.push(`%${category}%`);
      paramCount++;
    }

    // Count total for pagination (before grouping)
    let countQuery = `
      SELECT COUNT(DISTINCT mp.id) as total
      FROM marketplace_products mp
      LEFT JOIN marketplace_product_skills mps ON mp.id = mps.product_id
      WHERE mp.is_active = TRUE AND mp.is_available = TRUE AND ${hubProductVisibility()}
    `;
    const countParams = [];
    let countParamCount = 1;

    countQuery = appendPriceScope(countQuery, countParams, priceScope);
    countParamCount = countParams.length + 1;

    if (skillIdArray.length > 0) {
      countQuery += ` AND mps.skill_id = ANY($${countParamCount}::int[])`;
      countParams.push(skillIdArray);
      countParamCount++;
    }

    if (category && category.trim()) {
      countQuery += ` AND mp.category ILIKE $${countParamCount}`;
      countParams.push(`%${category}%`);
    }

    const countResult = await pool.query(countQuery, countParams);
    const total = parseInt(countResult.rows[0]?.total || 0);

    // Apply grouping and ordering
    query += ` GROUP BY mp.id ORDER BY `;

    // Apply sorting
    switch (sortBy) {
      case 'price_asc':
        query += `mp.price_cents ASC${priceScope.currency ? ' NULLS LAST' : ''}`;
        break;
      case 'price_desc':
        query += `mp.price_cents DESC${priceScope.currency ? ' NULLS LAST' : ''}`;
        break;
      case 'rating':
        query += `avg_rating DESC NULLS LAST,rating_count DESC`;
        break;
      case 'in_carts':
        query += `mp.in_carts_count DESC`;
        break;
      case 'newest':
      default:
        query += `mp.updated_at DESC`;
    }

    query += `, mp.id ASC LIMIT $${paramCount} OFFSET $${paramCount + 1}`;
    params.push(safeLimit, offset);

    const result = await pool.query(query, params);

    logger.info('Marketplace products browsed', { minPrice, maxPrice, skillIds: skillIdArray, sortBy, page, limit, total });

    sendSuccess(res, {
      data: result.rows,
      pagination: {
        page: pageNumber,
        limit: safeLimit,
        total,
        hasMore: offset + safeLimit < total,
      },
    });
  } catch (err) {
    logger.error('Error browsing marketplace products', err);
    sendError(res, 500, 'Failed to browse products');
  }
};

/**
 * Get detailed product info with ratings, reviews, related/frequently bought products
 * GET /api/marketplace/products/:productId
 */
const getProductDetail = async (req, res) => {
  try {
    const { productId } = req.params;

    const query = `
      SELECT
        mp.id, mp.name, mp.description, mp.category, mp.sku, mp.upc,
        mp.price_cents, mp.currency, mp.affiliate_url, mp.product_image_url,
        mp.is_available, mp.source, mp.external_id,
        COALESCE((SELECT AVG(pr.rating)::numeric(2,1) FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE),CASE WHEN mp.source<>'internal' THEN mp.avg_rating END) AS avg_rating,
        (SELECT CASE WHEN COUNT(*)>0 THEN COUNT(*)::int WHEN mp.source<>'internal' THEN COALESCE(mp.rating_count,0) ELSE 0 END FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE) AS rating_count, mp.in_carts_count,
        (SELECT COUNT(*)::int FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE) AS helper_review_count,
        COALESCE(
          json_agg(jsonb_build_object('id', sl.id, 'name', sl.name))
          FILTER (WHERE sl.id IS NOT NULL),
          '[]'::json
        ) as skills
      FROM marketplace_products mp
      LEFT JOIN marketplace_product_skills mps ON mp.id = mps.product_id
      LEFT JOIN skills_lookup sl ON mps.skill_id = sl.id
      WHERE mp.id = $1
        AND mp.is_active = TRUE
        AND mp.is_available = TRUE AND ${hubProductVisibility()}
      GROUP BY mp.id
    `;

    const result = await pool.query(query, [productId]);

    if (result.rows.length === 0) {
      return sendError(res, 404, 'Product not found');
    }

    const product=result.rows[0];
    const variantService=require('../services/marketplaceVariants');
    if(variantService.enabled()&&product.source==='business'){
      product.business_variants=await variantService.catalogVariants(pool,productId);
      product.business_variant_selection_required=product.business_variants.length>0;
    }
    sendSuccess(res, product);
  } catch (err) {
    logger.error('Error fetching product details', err);
    sendError(res, 500, 'Failed to fetch product');
  }
};

/**
 * Legacy alias for backwards compatibility
 * GET /api/marketplace/products/:productId
 */
const getProduct = getProductDetail;

/**
 * Get products by skill (with optional relevance sorting)
 * GET /api/marketplace/products/by-skill/:skillId?limit=50&sort=relevance|rating|price
 */
const getBySkill = async (req, res) => {
  try {
    const { skillId } = req.params;
    const { limit = 50, sort = 'relevance' } = req.query;
    const safeLimit = Math.min(parseInt(limit), 200);
    const parsedSkillId = parseInt(skillId);

    // Validate skillId
    if (!skillId || isNaN(parsedSkillId)) {
      return sendError(res, 400, 'Valid skill ID is required');
    }

    let orderBy = 'mps.relevance_score DESC NULLS LAST, mp.name ASC';
    switch (sort) {
      case 'rating':
        orderBy = 'avg_rating DESC NULLS LAST, mps.relevance_score DESC NULLS LAST';
        break;
      case 'price':
        orderBy = 'mp.price_cents ASC, mps.relevance_score DESC NULLS LAST';
        break;
      case 'relevance':
      default:
        orderBy = 'mps.relevance_score DESC NULLS LAST, mp.name ASC';
    }

    const query = `
      SELECT DISTINCT
        mp.id, mp.name, mp.description, mp.category, mp.price_cents, mp.currency,
        mp.product_image_url, mp.is_available,mp.source,COALESCE((SELECT AVG(pr.rating)::numeric(2,1) FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE),CASE WHEN mp.source<>'internal' THEN mp.avg_rating END) AS avg_rating,
        (SELECT CASE WHEN COUNT(*)>0 THEN COUNT(*)::int WHEN mp.source<>'internal' THEN COALESCE(mp.rating_count,0) ELSE 0 END FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE) AS rating_count,
        mp.in_carts_count, mps.relevance_score
      FROM marketplace_products mp
      JOIN marketplace_product_skills mps ON mp.id = mps.product_id
      WHERE mps.skill_id = $1 AND mp.is_active = TRUE AND mp.is_available = TRUE AND ${hubProductVisibility()}
      ORDER BY ${orderBy}
      LIMIT $2
    `;

    const result = await pool.query(query, [parsedSkillId, safeLimit]);

    logger.info('Products fetched by skill', { skillId: parsedSkillId, count: result.rows.length, sort });

    sendSuccess(res, {
      data: result.rows,
      skillId: parsedSkillId,
      pagination: {
        limit: safeLimit,
        total: result.rows.length,
        hasMore: result.rows.length >= safeLimit,
      },
    });
  } catch (err) {
    logger.error('Error fetching products by skill', err);
    sendError(res, 500, 'Failed to fetch products');
  }
};

/**
 * Get product categories
 * GET /api/marketplace/products/categories
 */
const getCategories = async (req, res) => {
  try {
    const query = `
      SELECT DISTINCT category
      FROM marketplace_products
      WHERE is_active = TRUE AND category IS NOT NULL
      ORDER BY category ASC
    `;

    const result = await pool.query(query);
    const categories = result.rows.map((r) => r.category);

    sendSuccess(res, { categories });
  } catch (err) {
    logger.error('Error fetching categories', err);
    sendError(res, 500, 'Failed to fetch categories');
  }
};

/**
 * Search suggestions for marketplace product search boxes.
 * GET /api/marketplace/products/suggestions?q=drill
 */
const getSearchSuggestions = async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const params = [];
    const conditions = ["mp.is_active = TRUE", "mp.is_available = TRUE", hubProductVisibility()];

    if (q) {
      params.push(`%${q}%`);
      conditions.push(`(mp.name ILIKE $${params.length} OR mp.category ILIKE $${params.length})`);
    }

    const { rows } = await pool.query(
      `SELECT DISTINCT mp.name AS label, mp.category
       FROM marketplace_products mp
       WHERE ${conditions.join(' AND ')}
       ORDER BY mp.name ASC
       LIMIT 8`,
      params
    );

    const suggestions = rows.map((row) => ({
      label: row.label,
      value: row.label,
      category: row.category,
      type: 'product',
    }));

    sendSuccess(res, { suggestions });
  } catch (err) {
    logger.error('Error fetching marketplace search suggestions', err);
    sendError(res, 500, 'Failed to fetch search suggestions');
  }
};

/**
 * Search products (full-text search on name + description + filters)
 * GET /api/marketplace/products/search?q=sink&skillIds=1,2&minPrice=10&maxPrice=100&page=1&limit=20
 */
const searchProducts = async (req, res) => {
  try {
    const { q, skillIds, page = 1, limit = 20, sortBy = 'best_match', category } = req.query;
    const pagination = productPagination(page, limit);
    const priceScope = parsePriceScope(req.query);
    if (!pagination || priceScope.error) {
      return sendError(res, 400, priceScope.error || 'Invalid page or limit', 'validation_failed');
    }
    const { pageNumber, safeLimit, offset } = pagination;

    if (!q || q.trim().length < 2) {
      return sendError(res, 400, 'Search query must be at least 2 characters');
    }

    // Parse skill IDs array
    const skillIdArray = skillIds ? skillIds.split(',').map(id => parseInt(id)).filter(id => !isNaN(id)) : [];

    let query = `
      SELECT
        mp.id, mp.name, mp.description, mp.category, mp.price_cents, mp.currency,
        mp.product_image_url, mp.is_available,mp.source,
        COALESCE((SELECT AVG(pr.rating)::numeric(2,1) FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE),CASE WHEN mp.source<>'internal' THEN mp.avg_rating END) AS avg_rating,
        (SELECT CASE WHEN COUNT(*)>0 THEN COUNT(*)::int WHEN mp.source<>'internal' THEN COALESCE(mp.rating_count,0) ELSE 0 END FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE) AS rating_count, mp.in_carts_count,
        ts_rank(to_tsvector('english', mp.name || ' ' || COALESCE(mp.description, '')),
                plainto_tsquery('english', $1)) as relevance,
        COALESCE(
          json_agg(DISTINCT jsonb_build_object('id', sl.id, 'name', sl.name))
          FILTER (WHERE sl.id IS NOT NULL),
          '[]'::json
        ) as skills
      FROM marketplace_products mp
      LEFT JOIN marketplace_product_skills mps ON mp.id = mps.product_id
      LEFT JOIN skills_lookup sl ON mps.skill_id = sl.id
      WHERE mp.is_active = TRUE
        AND mp.is_available = TRUE AND ${hubProductVisibility()}
        AND to_tsvector('english', mp.name || ' ' || COALESCE(mp.description, ''))
            @@ plainto_tsquery('english', $1)
    `;

    const params = [q];
    let paramCount = 2;

    query = appendPriceScope(query, params, priceScope);
    paramCount = params.length + 1;

    if (skillIdArray.length > 0) {
      query += ` AND mps.skill_id = ANY($${paramCount}::int[])`;
      params.push(skillIdArray);
      paramCount++;
    }

    if (category && category.trim()) {
      query += ` AND mp.category ILIKE $${paramCount}`;
      params.push(`%${category}%`);
      paramCount++;
    }

    let countQuery = `
      SELECT COUNT(DISTINCT mp.id) as total
      FROM marketplace_products mp
      LEFT JOIN marketplace_product_skills mps ON mp.id = mps.product_id
      WHERE mp.is_active = TRUE
        AND mp.is_available = TRUE AND ${hubProductVisibility()}
        AND to_tsvector('english', mp.name || ' ' || COALESCE(mp.description, ''))
            @@ plainto_tsquery('english', $1)
    `;
    const countParams = [q];
    let countParamCount = 2;

    countQuery = appendPriceScope(countQuery, countParams, priceScope);
    countParamCount = countParams.length + 1;

    if (skillIdArray.length > 0) {
      countQuery += ` AND mps.skill_id = ANY($${countParamCount}::int[])`;
      countParams.push(skillIdArray);
      countParamCount++;
    }

    if (category && category.trim()) {
      countQuery += ` AND mp.category ILIKE $${countParamCount}`;
      countParams.push(`%${category}%`);
    }

    const countResult = await pool.query(countQuery, countParams);
    const total = parseInt(countResult.rows[0]?.total || 0);

    let orderBy = 'relevance DESC, mp.name ASC';
    switch (sortBy) {
      case 'price_asc':
        orderBy = `mp.price_cents ASC${priceScope.currency ? ' NULLS LAST' : ''}, relevance DESC, mp.name ASC`;
        break;
      case 'price_desc':
        orderBy = `mp.price_cents DESC${priceScope.currency ? ' NULLS LAST' : ''}, relevance DESC, mp.name ASC`;
        break;
      case 'rating':
        orderBy = 'avg_rating DESC NULLS LAST,rating_count DESC, relevance DESC';
        break;
      case 'in_carts':
        orderBy = 'mp.in_carts_count DESC, relevance DESC';
        break;
      case 'newest':
        orderBy = 'mp.updated_at DESC, relevance DESC';
        break;
      case 'best_match':
      default:
        orderBy = 'relevance DESC, mp.name ASC';
    }

    query += ` GROUP BY mp.id
              ORDER BY ${orderBy}, mp.id ASC
              LIMIT $${paramCount} OFFSET $${paramCount + 1}`;
    params.push(safeLimit, offset);

    const result = await pool.query(query, params);

    logger.info('Products searched', { query: q, skillIds: skillIdArray, resultsCount: result.rows.length });

    sendSuccess(res, {
      data: result.rows,
      pagination: {
        page: pageNumber,
        limit: safeLimit,
        total,
        hasMore: offset + safeLimit < total,
      },
    });
  } catch (err) {
    logger.error('Error searching products', err);
    sendError(res, 500, 'Failed to search products');
  }
};

/**
 * Get related products by skill
 * GET /api/marketplace/products/:productId/related?limit=10
 */
const getRelatedProducts = async (req, res) => {
  try {
    const { productId } = req.params;
    const { limit = 10 } = req.query;
    const safeLimit = Math.min(parseInt(limit), 50);

    // Get skills of the product
    const skillsQuery = `
      SELECT DISTINCT sl.id
      FROM marketplace_product_skills mps
      JOIN skills_lookup sl ON mps.skill_id = sl.id
      WHERE mps.product_id = $1
      LIMIT 5
    `;

    const skillsResult = await pool.query(skillsQuery, [productId]);
    const skillIds = skillsResult.rows.map(r => r.id);

    if (skillIds.length === 0) {
      return sendSuccess(res, { data: [] });
    }

    // Get related products with same skills
    const query = `
      SELECT DISTINCT
        mp.id, mp.name, mp.description, mp.category, mp.price_cents, mp.currency,
        mp.product_image_url, mp.is_available,mp.source,
        COALESCE((SELECT AVG(pr.rating)::numeric(2,1) FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE),CASE WHEN mp.source<>'internal' THEN mp.avg_rating END) AS avg_rating,
        (SELECT CASE WHEN COUNT(*)>0 THEN COUNT(*)::int WHEN mp.source<>'internal' THEN COALESCE(mp.rating_count,0) ELSE 0 END FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE) AS rating_count, mp.in_carts_count,
        COUNT(DISTINCT mps.skill_id) as matching_skills
      FROM marketplace_products mp
      JOIN marketplace_product_skills mps ON mp.id = mps.product_id
      WHERE mp.is_active = TRUE
        AND mp.is_available = TRUE AND ${hubProductVisibility()}
        AND mp.id != $1
        AND mps.skill_id = ANY($2::int[])
      GROUP BY mp.id
      ORDER BY matching_skills DESC, avg_rating DESC NULLS LAST, mp.in_carts_count DESC
      LIMIT $3
    `;

    const result = await pool.query(query, [productId, skillIds, safeLimit]);

    logger.info('Related products fetched', { productId, relatedCount: result.rows.length });

    sendSuccess(res, { data: result.rows });
  } catch (err) {
    logger.error('Error fetching related products', err);
    sendError(res, 500, 'Failed to fetch related products');
  }
};

/**
 * Get frequently bought together products
 * GET /api/marketplace/products/:productId/frequently-bought?limit=10
 */
const getFrequentlyBoughtWith = async (req, res) => {
  try {
    const { productId } = req.params;
    const { limit = 10 } = req.query;
    const safeLimit = Math.min(parseInt(limit), 50);

    const query = `
      SELECT
        mp.id, mp.name, mp.description, mp.category, mp.price_cents, mp.currency,
        mp.product_image_url, mp.is_available,mp.source,
        COALESCE((SELECT AVG(pr.rating)::numeric(2,1) FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE),CASE WHEN mp.source<>'internal' THEN mp.avg_rating END) AS avg_rating,
        (SELECT CASE WHEN COUNT(*)>0 THEN COUNT(*)::int WHEN mp.source<>'internal' THEN COALESCE(mp.rating_count,0) ELSE 0 END FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE) AS rating_count, mp.in_carts_count,
        fbt.frequency, fbt.co_purchase_count
      FROM frequently_bought_together fbt
      JOIN marketplace_products mp ON fbt.related_product_id = mp.id
      WHERE fbt.product_id = $1
        AND mp.is_active = TRUE
        AND mp.is_available = TRUE AND ${hubProductVisibility()}
      ORDER BY fbt.frequency DESC, fbt.co_purchase_count DESC
      LIMIT $2
    `;

    const result = await pool.query(query, [productId, safeLimit]);

    logger.info('Frequently bought products fetched', { productId, count: result.rows.length });

    sendSuccess(res, { data: result.rows });
  } catch (err) {
    logger.error('Error fetching frequently bought products', err);
    sendError(res, 500, 'Failed to fetch frequently bought products');
  }
};

/**
 * Get product reviews with pagination
 * GET /api/marketplace/products/:productId/reviews?page=1&limit=10
 */
const getProductReviews = async (req, res) => {
  try {
    const { productId } = req.params;
    const { page = 1, limit = 10 } = req.query;
    const pagination = productPagination(page, limit, 50);
    if (!pagination) return sendError(res, 400, 'Invalid page or limit', 'validation_failed');
    const { pageNumber, safeLimit, offset } = pagination;

    const query = `
      SELECT
        pr.id, pr.rating, pr.review_text, pr.helpful_count,
        ${verifiedPurchaseSql('pr.product_id','pr.helper_id')} AS is_verified_purchase, pr.created_at,
        u.first_name,u.last_name,u.display_name_preference,pb.business_name AS primary_business_name,
        json_build_object('id', hp.id, 'avg_rating', hp.avg_rating, 'jobs_completed', hp.completed_jobs_count)
          as helper_info
      FROM product_reviews pr
      JOIN users u ON pr.helper_id = u.id
      LEFT JOIN helper_profiles hp ON u.id = hp.user_id
      LEFT JOIN businesses pb ON pb.user_id=u.id AND pb.is_primary=TRUE AND pb.is_active=TRUE
      WHERE pr.product_id = $1 AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE
      ORDER BY pr.helpful_count DESC, pr.created_at DESC, pr.id DESC
      LIMIT $2 OFFSET $3
    `;

    const countQuery = `SELECT COUNT(*) as total FROM product_reviews WHERE product_id = $1 AND is_hidden IS NOT TRUE AND is_removed IS NOT TRUE`;
    const countResult = await pool.query(countQuery, [productId]);
    const total = parseInt(countResult.rows[0]?.total || 0);

    const result = await pool.query(query, [productId, safeLimit, offset]);

    logger.info('Product reviews fetched', { productId, page, limit, total });

    sendSuccess(res, {
      data: result.rows.map(row=>({...row,first_name:resolvePublicDisplayName(row),last_name:null,display_name_preference:undefined,primary_business_name:undefined})),
      pagination: {
        page: pageNumber,
        limit: safeLimit,
        total,
        hasMore: offset + safeLimit < total,
      },
    });
  } catch (err) {
    logger.error('Error fetching product reviews', err);
    sendError(res, 500, 'Failed to fetch reviews');
  }
};

/**
 * Submit product review
 * POST /api/marketplace/products/:productId/reviews
 */
const submitProductReview = async (req, res) => {
  try {
    const { productId } = req.params;
    const { rating, reviewText } = req.body;
    const userId = req.user.id;

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return sendError(res, 400, 'Rating must be between 1 and 5');
    }

    // The route gate establishes the progressive capability marker for an
    // approved customer-role helper; legacy helper roles remain compatible when
    // enforcement is off or shadowing.
    if (!['helper', 'helper_pro', 'broker'].includes(req.user.role)
      && req.accessCapabilities?.['helper.offer_services'] !== true) {
      return sendError(res, 403, 'Only helpers can submit reviews');
    }

    const query = `
      INSERT INTO product_reviews (product_id,helper_id,rating,review_text,is_verified_purchase,verified_purchase)
      SELECT $1,$2,$3,$4,v.verified,v.verified FROM (SELECT ${verifiedPurchaseSql('$1','$2')} AS verified) v
      ON CONFLICT (product_id, helper_id)
      DO UPDATE SET
        rating = EXCLUDED.rating,
        review_text = EXCLUDED.review_text,
        is_verified_purchase=EXCLUDED.is_verified_purchase,verified_purchase=EXCLUDED.verified_purchase,
        updated_at = CURRENT_TIMESTAMP
      RETURNING *
    `;

    const result = await pool.query(query, [productId, userId, rating, reviewText || null]);

    logger.info('Product review submitted', { productId, userId, rating });

    sendSuccess(res, {
      message: 'Review submitted successfully',
      review: result.rows[0],
    });
  } catch (err) {
    logger.error('Error submitting product review', err);
    sendError(res, 500, 'Failed to submit review');
  }
};

/**
 * Get recommended products for logged-in helper's skills
 * GET /api/marketplace/products/recommended?limit=20
 */
const getRecommendedProducts = async (req, res) => {
  try {
    const { limit = 20 } = req.query;
    const safeLimit = Math.min(parseInt(limit), 100);

    if (!req.user) {
      return sendError(res, 401, 'Authentication required');
    }

    const userId = req.user.id;

    const query = `
      WITH user_skill_ids AS (
        SELECT DISTINCT matched.id
        FROM user_skills us
        JOIN LATERAL (
          SELECT sl.id
          FROM skills_lookup sl
          WHERE sl.is_active = TRUE
            AND LOWER(TRIM(sl.name)) = LOWER(TRIM(us.skill_name))
          ORDER BY (sl.name = us.skill_name) DESC, sl.id
          LIMIT 1
        ) matched ON TRUE
        WHERE us.user_id = $1
      )
      SELECT
        mp.id, mp.name, mp.description, mp.category, mp.price_cents, mp.currency,
        mp.product_image_url, mp.is_available,mp.source,
        COALESCE((SELECT AVG(pr.rating)::numeric(2,1) FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE),CASE WHEN mp.source<>'internal' THEN mp.avg_rating END) AS avg_rating,
        (SELECT CASE WHEN COUNT(*)>0 THEN COUNT(*)::int WHEN mp.source<>'internal' THEN COALESCE(mp.rating_count,0) ELSE 0 END FROM product_reviews pr WHERE pr.product_id=mp.id AND pr.is_hidden IS NOT TRUE AND pr.is_removed IS NOT TRUE) AS rating_count, mp.in_carts_count,
        COUNT(DISTINCT mps.skill_id) as matching_skills
      FROM marketplace_products mp
      JOIN marketplace_product_skills mps ON mp.id = mps.product_id
      JOIN user_skill_ids us ON mps.skill_id = us.id
      WHERE mp.is_active = TRUE
        AND mp.is_available = TRUE AND ${hubProductVisibility()}
      GROUP BY mp.id
      ORDER BY matching_skills DESC, avg_rating DESC NULLS LAST, mp.in_carts_count DESC
      LIMIT $2
    `;

    const result = await pool.query(query, [userId, safeLimit]);

    logger.info('Recommended products fetched', { userId, count: result.rows.length });

    sendSuccess(res, {
      data: result.rows,
    });
  } catch (err) {
    logger.error('Error fetching recommended products', err);
    sendError(res, 500, 'Failed to fetch recommended products');
  }
};

/**
 * Sync products from Home Depot (admin/scheduled only)
 * POST /api/marketplace/products/sync-homedepot
 */
const syncFromHomeDepot = async (req, res) => {
  try {
    if (!process.env.HOME_DEPOT_PRODUCT_FEED_URL && !process.env.HOME_DEPOT_API_KEY) {
      return sendError(
        res,
        503,
        'Home Depot sync is not configured. Set HOME_DEPOT_PRODUCT_FEED_URL or HOME_DEPOT_API_KEY before running this import.'
      );
    }

    logger.info('Home Depot product sync requested', {
      requestedBy: req.user?.id,
      feedConfigured: Boolean(process.env.HOME_DEPOT_PRODUCT_FEED_URL),
      apiKeyConfigured: Boolean(process.env.HOME_DEPOT_API_KEY),
    });

    sendSuccess(res, {
      message: 'Home Depot sync configuration found. Connect the product feed worker before enabling scheduled imports.',
      nextStep: 'Implement the Home Depot feed worker for the configured source.',
    });
  } catch (err) {
    logger.error('Error syncing from Home Depot', err);
    sendError(res, 500, 'Failed to sync products');
  }
};

/**
 * POST /api/marketplace-products/match-tools
 * Public. Given a list of tool/material names (e.g. a Learn guide's kit),
 * returns the best in-house product match for each name so Learn Buy buttons
 * can prefer the OxSteed marketplace over external affiliate links.
 * Body: { names: string[] } (1..25). Names with no confident match map to null.
 */
const MATCH_TOOLS_SQL = `
  SELECT mp.id, mp.name, mp.price_cents, mp.product_image_url,
    ts_rank(to_tsvector('english', mp.name || ' ' || COALESCE(mp.description, '')),
            plainto_tsquery('english', $1)) as relevance
  FROM marketplace_products mp
  WHERE mp.is_active = TRUE
    AND mp.is_available = TRUE AND ${hubProductVisibility()}
    AND to_tsvector('english', mp.name || ' ' || COALESCE(mp.description, ''))
        @@ plainto_tsquery('english', $1)
  ORDER BY relevance DESC
  LIMIT 1
`;

// A match only counts when the product name visibly contains the tool's name:
// full-text rank alone can surface description-only mentions of unrelated items.
function isConfidentMatch(toolName, productName) {
  const hay = String(productName || '').toLowerCase();
  const needle = String(toolName || '').toLowerCase().trim();
  if (!needle || !hay) return false;
  const tokens = needle.split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
  if (tokens.length) return tokens.some((t) => hay.includes(t));
  return hay.includes(needle);
}

const matchTools = async (req, res) => {
  try {
    const raw = req.body && req.body.names;
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > 25) {
      return sendError(res, 400, 'Provide 1 to 25 tool names in "names".');
    }
    const names = [...new Set(
      raw.filter((n) => typeof n === 'string').map((n) => n.trim()).filter((n) => n.length >= 2)
    )].slice(0, 25);
    if (!names.length) {
      return sendError(res, 400, 'Provide at least one valid tool name.');
    }

    // Page Visibility (D-1756): the match links to the /products search
    // page; when that page is hidden the link is dropped, not the match.
    const productsHidden = await isPageHidden('/products');

    const results = await Promise.all(
      names.map(async (name) => {
        const { rows } = await pool.query(MATCH_TOOLS_SQL, [name]);
        const top = rows[0];
        if (!top || !isConfidentMatch(name, top.name)) return [name, null];
        return [name, {
          product_id: top.id,
          name: top.name,
          price_cents: top.price_cents,
          product_image_url: top.product_image_url,
          url: productsHidden ? null : `/products?search=${encodeURIComponent(name)}`,
        }];
      })
    );

    return sendSuccess(res, { matches: Object.fromEntries(results) });
  } catch (err) {
    logger.error('Error matching tools to products', err);
    return sendError(res, 500, 'Failed to match tools to products');
  }
};

module.exports = {
  browseProducts,
  getProduct,
  getProductDetail,
  getBySkill,
  getCategories,
  getSearchSuggestions,
  searchProducts,
  getRelatedProducts,
  getFrequentlyBoughtWith,
  getProductReviews,
  submitProductReview,
  getRecommendedProducts,
  syncFromHomeDepot,
  matchTools,
};

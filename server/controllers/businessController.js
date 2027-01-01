// server/controllers/businessController.js
// Business CRUD + analytics, goals, and tax estimates for the Business Hub.

const pool   = require('../db');
const { loadBusinessSetupReadiness } = require('../services/businessSetupReadiness');
const crypto = require('crypto');
const logger = require('../utils/logger');
const { ownedBusiness, canEditProfile, canManageBusinessFinance } = require('../utils/businessOwnership');
const countriesUtil = require('../utils/countries');
const { AppError } = require('../middleware/errorHandler');
const { validateMediaUrl } = require('../utils/mediaUrlValidation');
const { enqueueStorageDeletion } = require('../services/storageCleanupService');
const { deleteFile } = require('../utils/storage');
const { withTransaction } = require('../utils/transaction');
const { invalidateHelperContext } = require('../services/helperContext');
const { resolvePublicDisplayName } = require('../utils/publicDisplayName');
const {
  listBusinessCategories: getBusinessCategoryCatalog,
  listBusinessOperatingModels,
  normalizeBusinessCategory,
  withBusinessCapabilities,
} = require('../services/businessCategories');
const { enrichBusinessesWithRestaurantFields } = require('../utils/businessListRestaurantEnrichment');
const { typedProfilePath } = require('../utils/profileSlug');
const { canonicalPathForProfile } = require('../services/profileSlugResolver');
const {
  normalizeEinInput, einValidationError, encryptEin, stripEinFields,
} = require('../security/businessEin');

// ── IRS quarterly tax due dates (fixed schedule) ─────────────────────────────
const TAX_DUE_DATES = {
  1: (yr) => `${yr}-04-15`,   // Q1: Jan–Mar
  2: (yr) => `${yr}-06-15`,   // Q2: Apr–May
  3: (yr) => `${yr}-09-15`,   // Q3: Jun–Aug
  4: (yr) => `${yr + 1}-01-15`, // Q4: Sep–Dec (due January of next year)
};

// Quarter → income date range within a year
const QUARTER_RANGES = {
  1: { start: '01-01', end: '03-31' },
  2: { start: '04-01', end: '05-31' },
  3: { start: '06-01', end: '08-31' },
  4: { start: '09-01', end: '12-31' },
};

function currentQuarter() {
  const m = new Date().getMonth() + 1; // 1–12
  if (m <= 3)  return 1;
  if (m <= 5)  return 2;
  if (m <= 8)  return 3;
  return 4;
}

function round2(n) { return Math.round((n || 0) * 100) / 100; }

async function ensureDraftFoodRestaurantForBusiness(client, business, ownerUserId) {
  if (!business || business.business_mode !== 'food') return null;

  const { rows: existing } = await client.query(
    `SELECT id FROM food_restaurants WHERE business_id = $1 ORDER BY id ASC LIMIT 1`,
    [business.id]
  );
  if (existing[0]) return existing[0];

  const country = countriesUtil.normalizeCountry(business.address_country, 'US');
  const currencyCode = countriesUtil.getDefaultCurrency(country);
  const cuisineTags = business.business_type ? [business.business_type] : [];
  // F-01: the draft restaurant inherits the business timezone. It used to
  // fall through to the column default 'UTC', so every Business Hub
  // restaurant ran its hours and queue numbers on UTC.
  let timezone = 'UTC';
  try {
    timezone = normalizeTimezone(business.timezone);
  } catch (_) {
    timezone = 'UTC';
  }
  const { rows: [restaurant] } = await client.query(
    `INSERT INTO food_restaurants
       (business_id, owner_user_id, display_name, cuisine_tags, description, phone, website,
        address_street, address_city, address_state, address_zip, address_country,
        currency_code, timezone, fulfillment_modes, accepts_online_orders, accepts_in_store_orders,
        kitchen_display_enabled, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,ARRAY['pickup','dine_in','kiosk']::text[],TRUE,TRUE,TRUE,'draft')
     RETURNING id`,
    [
      business.id,
      ownerUserId,
      business.business_name,
      cuisineTags,
      business.description || null,
      business.phone || null,
      business.website || null,
      business.address_street || null,
      business.address_city || null,
      business.address_state || null,
      business.address_zip || null,
      country,
      currencyCode,
      timezone,
    ]
  );
  // Mint the restaurant entity ID + ownership links (migration 670).
  const { getOrMintEntityId, grantLink } = require('../lib/entityIds');
  const ownerPersonId = await getOrMintEntityId(client, 'person', ownerUserId);
  const restaurantPublicId = await getOrMintEntityId(client, 'restaurant', restaurant.id);
  const businessPublicId = await getOrMintEntityId(client, 'business', business.id);
  await grantLink(client, { subjectId: ownerPersonId, objectId: restaurantPublicId, relation: 'owns' });
  await grantLink(client, { subjectId: restaurantPublicId, objectId: businessPublicId, relation: 'belongs_to' });
  return restaurant;
}

async function ensureDraftServiceProfileForBusiness(client, business) {
  if (!business || business.business_kind !== 'service') return null;
  const { rows: [profile] } = await client.query(
    `INSERT INTO business_service_profiles (business_id, status)
     VALUES ($1, 'draft')
     ON CONFLICT (business_id) DO UPDATE
       SET updated_at = NOW()
     RETURNING *`,
    [business.id]
  );
  return profile;
}

function normalizeTimezone(value) {
  const timezone = String(value || 'UTC').trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format();
  } catch (_) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      timezone: 'Must be a valid IANA timezone',
    });
  }
  return timezone;
}

function normalizeCurrency(value, country) {
  const currency = String(value || countriesUtil.getDefaultCurrency(country) || 'USD').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      currency_code: 'Must be a three-letter ISO currency code',
    });
  }
  return currency;
}

// ── List user's businesses ────────────────────────────────────────────────────
// Core list does NOT JOIN food_restaurants (migration lag / missing columns
// previously 500'd this while GET /businesses/:id still worked). Restaurant
// summary fields are attached best-effort afterward.
async function listBusinesses(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT id, business_name, business_type, industry_category, business_mode,
              business_kind, setup_status, timezone, currency_code, published_at, profile_version,
              description, website, phone,
              address_city, address_state, address_country, is_primary, is_active,
              is_listed, tax_rate, logo_url, created_at, ein_last4,
              ((ein IS NOT NULL AND ein <> '') OR ein_encrypted IS NOT NULL) AS ein_on_file,
              COALESCE(businesses.active_template, 'default') AS active_template
       FROM businesses
       WHERE user_id = $1 AND deleted_at IS NULL
       ORDER BY is_primary DESC, created_at ASC`,
      [req.user.id]
    );
    const enriched = await enrichBusinessesWithRestaurantFields(pool, rows, {
      logLabel: 'listBusinesses',
    });
    return res.json({ businesses: enriched.map(withBusinessCapabilities) });
  } catch (err) {
    logger.error('listBusinesses error', {
      err: err && err.message,
      code: err && err.code,
      detail: err && err.detail,
    });
    next(err);
  }
}

async function listBusinessCategories(_req, res) {
  return res.json({
    categories: getBusinessCategoryCatalog(),
    operatingModels: listBusinessOperatingModels(),
    contract: {
      version: 'business-categories-v2',
      generatedAt: new Date().toISOString(),
      dataSource: 'backend-catalog',
    },
  });
}

// ── Add a business ────────────────────────────────────────────────────────────
async function addBusiness(req, res, next) {
  try {
    const {
      business_name, business_type, ein, description, website, phone,
      address_street, address_city, address_state, address_zip,
      address_country, tax_rate, tca_registered, industry_category, business_mode,
      business_kind, timezone, currency_code,
      creation_idempotency_key,
    } = req.body;

    const fields = {};
    if (!business_name?.trim()) fields.business_name = 'Business name is required';
    const einError = einValidationError(ein);
    if (einError) fields.ein = einError;
    if (tca_registered !== undefined && tca_registered !== null
      && typeof tca_registered !== 'boolean') {
      fields.tca_registered = 'Haiti TCA status must be true, false, or null';
    }
    if (Object.keys(fields).length) {
      throw new AppError('Validation failed', 400, 'validation_failed', fields);
    }

    // Normalize country (ISO-2 upper, fallback US) and uppercase state for
    // fixed-list countries to keep address matching consistent with users.
    const country = countriesUtil.normalizeCountry(address_country) || 'US';
    const normalizedState = (address_state && countriesUtil.hasRegions(country))
      ? String(address_state).toUpperCase().trim()
      : (address_state || null);
    const category = normalizeBusinessCategory({
      businessKind: business_kind,
      industryCategory: industry_category,
      businessMode: business_mode,
      businessType: business_type,
    });
    if (category.error) {
      throw new AppError(category.error, 400, 'unsupported_business_category');
    }

    if (!category.businessKind) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        business_kind: 'Choose Restaurant or Service Business',
      });
    }

    const normalizedTimezone = normalizeTimezone(timezone);
    const normalizedCurrency = normalizeCurrency(currency_code, country);
    const idempotencyKey = String(
      req.get('Idempotency-Key') || creation_idempotency_key || ''
    ).trim() || null;
    if (idempotencyKey && idempotencyKey.length > 100) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        creation_idempotency_key: 'Idempotency key must be 100 characters or less',
      });
    }

    const { biz, reused } = await withTransaction(pool, async (client) => {
      // WP-046: serialize creation per owner so duplicate wizard submits
      // (with or without a key) can never create two primary businesses.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('business_owner_primary:' || $1::text))", [String(req.user.id)]);
      if (idempotencyKey) {
        const { rows: [existingByKey] } = await client.query(
          `SELECT * FROM businesses
            WHERE user_id = $1 AND creation_idempotency_key = $2
            LIMIT 1`,
          [req.user.id, idempotencyKey]
        );
        if (existingByKey) return { biz: existingByKey, reused: true };
      }

      const { rows: existing } = await client.query(
        'SELECT COUNT(*) as count FROM businesses WHERE user_id = $1',
        [req.user.id]
      );
      const isPrimary = parseInt(existing[0].count) === 0;

      const { rows: [createdBusiness] } = await client.query(
        `INSERT INTO businesses
           (user_id, business_name, business_type, description, website, phone,
            address_street, address_city, address_state, address_zip, address_country,
            is_primary, tax_rate, industry_category, business_mode,
            business_kind, setup_status, timezone, currency_code,
            creation_idempotency_key, is_active, is_listed, tca_registered)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'in_progress',$17,$18,$19,TRUE,FALSE,$20)
         RETURNING *`,
        [
          req.user.id, business_name.trim(), category.businessType,
          description || null, website || null, phone || null,
          address_street || null, address_city || null, normalizedState,
          address_zip || null, country, isPrimary,
          tax_rate != null ? parseFloat(tax_rate) : 25.00,
          category.industryCategory,
          category.businessMode,
          category.businessKind,
          normalizedTimezone,
          normalizedCurrency,
          idempotencyKey,
          typeof tca_registered === 'boolean' ? tca_registered : null,
        ]
      );
      // D-2447: tax id stored only encrypted + blind-indexed + last-4.
      // Encrypted after insert because the AAD binds to the business id.
      // Fail closed: if the keyring is unavailable this throws and the
      // whole creation rolls back rather than storing plaintext.
      if (normalizeEinInput(ein)) {
        const einCols = encryptEin(createdBusiness.id, ein);
        const { rows: [withEin] } = await client.query(
          `UPDATE businesses
              SET ein_encrypted = $1, ein_blind_index = $2, ein_last4 = $3, ein = NULL
            WHERE id = $4 RETURNING *`,
          [einCols.ein_encrypted, einCols.ein_blind_index, einCols.ein_last4, createdBusiness.id]
        );
        Object.assign(createdBusiness, withEin);
      }
      await ensureDraftFoodRestaurantForBusiness(client, createdBusiness, req.user.id);
      // Mint universal entity IDs (migration 670) inside the same transaction:
      // the business, its draft restaurant (if any), and the ownership links.
      const { getOrMintEntityId, grantLink } = require('../lib/entityIds');
      const ownerPersonId = await getOrMintEntityId(client, 'person', req.user.id);
      const businessPublicId = await getOrMintEntityId(client, 'business', createdBusiness.id);
      await grantLink(client, { subjectId: ownerPersonId, objectId: businessPublicId, relation: 'owns' });
      await ensureDraftServiceProfileForBusiness(client, createdBusiness);
      await client.query(
        `INSERT INTO business_setup_progress
           (business_id, current_step, completed_steps, draft_data)
         VALUES ($1, 'vertical_setup', ARRAY['kind','category','identity','location']::TEXT[], $2::jsonb)
         ON CONFLICT (business_id) DO UPDATE
           SET current_step = EXCLUDED.current_step,
               completed_steps = EXCLUDED.completed_steps,
               draft_data = business_setup_progress.draft_data || EXCLUDED.draft_data,
               version = business_setup_progress.version + 1,
               updated_at = NOW()`,
        [
          createdBusiness.id,
          JSON.stringify({
            businessKind: category.businessKind,
            industryCategory: category.industryCategory,
            businessType: category.businessType,
          }),
        ]
      );
      await client.query(
        `INSERT INTO business_audit_log
           (business_id, actor_user_id, actor_role, action, target_type, target_id, after_state, metadata, impersonated_by)
         VALUES ($1,$2,'owner','business.created','business',$3,$4::jsonb,$5::jsonb,$6)`,
        [
          createdBusiness.id,
          req.user.id,
          String(createdBusiness.id),
          JSON.stringify(stripEinFields(createdBusiness)),
          JSON.stringify({ source: 'business_setup_v2', idempotencyKey }),
          // Audit fix, finding 35: stamp impersonated_by (NULL direct).
          req.impersonatedBy || null,
        ]
      );
      await require('../growth/emit').emitDomainEvent(client, 'account.role_added', {
        role: category.businessKind === 'restaurant' ? 'restaurant' : 'business',
        ...(/^[A-Z]{2}$/.test(country) ? { country } : {}),
      }, { userId: req.user.id, req });
      return { biz: createdBusiness, reused: false };
    }, 'business_create');

    const payload = withBusinessCapabilities(biz);
    return res.status(reused ? 200 : 201).json({
      business: payload,
      reused: !!reused,
      onboarding: {
        currentStep: payload.business_kind === 'restaurant' ? 'restaurant_setup' : 'service_setup',
        nextRoute: payload.business_kind === 'restaurant'
          ? `/restaurants/merchant?business=${encodeURIComponent(payload.id)}&setup=1`
          : `/business/${payload.id}/workspace/profile`,
      },
    });
  } catch (err) {
    next(err);
  }
}

// ── Update a business ─────────────────────────────────────────────────────────
// GV-4: public section visibility flags (businesses.show_*, migration 730).
const SECTION_VISIBILITY_FLAGS = Object.freeze([
  'show_services', 'show_gallery', 'show_faqs', 'show_policies', 'show_hours',
]);
const DEFAULT_SECTION_VISIBILITY = Object.freeze(
  Object.fromEntries(SECTION_VISIBILITY_FLAGS.map((flag) => [flag, true]))
);

// Returns { flag: boolean } for the flags present in `body`; throws a 400 when a
// provided flag is not a boolean.
function parseSectionVisibilityUpdate(body = {}) {
  const updates = {};
  for (const flag of SECTION_VISIBILITY_FLAGS) {
    if (body[flag] === undefined) continue;
    if (typeof body[flag] !== 'boolean') {
      throw new AppError(`${flag} must be a boolean`, 400, 'validation_failed');
    }
    updates[flag] = body[flag];
  }
  return updates;
}

// Defensive read: an unmigrated database (no show_* columns) reads as all-visible.
async function loadSectionVisibility(businessId, db = pool) {
  try {
    const { rows: [flags] } = await db.query(
      `SELECT ${SECTION_VISIBILITY_FLAGS.join(', ')} FROM businesses WHERE id = $1`,
      [businessId]
    );
    if (!flags) return { ...DEFAULT_SECTION_VISIBILITY };
    return Object.fromEntries(
      SECTION_VISIBILITY_FLAGS.map((flag) => [flag, flags[flag] !== false])
    );
  } catch (err) {
    const missingColumn = err?.code === '42703'
      || /column .* does not exist/i.test(String(err?.message || ''));
    if (missingColumn) {
      logger.warn('business section visibility columns unavailable; defaulting to visible', {
        err: err.message,
        code: err.code,
      });
      return { ...DEFAULT_SECTION_VISIBILITY };
    }
    throw err;
  }
}

async function updateBusiness(req, res, next) {
  try {
    const { id } = req.params;

    // Allow owner OR active manager to update the business profile.
    const access = await canEditProfile(req.user.id, id);
    if (!access) throw new AppError('Business not found', 404, 'not_found');

    const ownerId = access.owner_id;
    const expected = req.body?.expected_profile_version;
    if (expected != null && !/^(0|[1-9]\d*)$/.test(String(expected))) throw new AppError('Invalid profile version',400,'validation_failed');

    const {
      business_name, business_type, ein, description, website, phone,
      address_street, address_city, address_state, address_zip,
      address_country,
      industry_category, business_mode, business_kind,
      timezone, currency_code,
      is_active, is_listed, tax_rate, tca_registered,
      // Public-profile fields
      logo_url, cover_photo_url,
      clear_logo_url, clear_cover_photo_url,
      // Helper-profile fields that surface on the public business page (belong to owner)
      profile_headline, service_radius_miles,
    } = req.body;
    // GV-4: owners and managers may toggle which sections the public page shows.
    const sectionVisibilityUpdate = parseSectionVisibilityUpdate(req.body);

    // Country normalization. We resolve the effective country first because
    // state casing depends on it. If the request includes a new country use
    // that, otherwise fall back to whatever the row already has.
    const { rows: [existingBusiness] } = await pool.query(
      `SELECT address_country, business_kind, industry_category, business_mode,
              business_type, setup_status, published_at, is_listed, logo_url, cover_photo_url, profile_version
         FROM businesses WHERE id = $1`,
      [id]
    );
    if (expected != null && String(existingBusiness?.profile_version)!==String(expected)) throw new AppError('Profile changed; reload before saving',409,'profile_version_changed');
    let effectiveCountry = countriesUtil.normalizeCountry(address_country);
    if (!effectiveCountry) effectiveCountry = existingBusiness?.address_country || 'US';
    const normalizedState = (address_state && countriesUtil.hasRegions(effectiveCountry))
      ? String(address_state).toUpperCase().trim()
      : (address_state ?? undefined);
    const category = normalizeBusinessCategory({
      businessKind: business_kind || existingBusiness?.business_kind,
      industryCategory: industry_category || existingBusiness?.industry_category,
      businessMode: business_mode || existingBusiness?.business_mode,
      businessType: business_type || existingBusiness?.business_type,
    });
    if (category.error) {
      throw new AppError(category.error, 400, 'unsupported_business_category');
    }

    if (existingBusiness?.business_kind && category.businessKind !== existingBusiness.business_kind) {
      if (!['draft', 'in_progress'].includes(existingBusiness.setup_status)) {
        throw new AppError(
          'A published business cannot change operating models. Create a separate business instead.',
          409,
          'business_kind_locked'
        );
      }
      const { rows: [usage] } = await pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM food_orders WHERE business_id = $1) AS food_orders,
           (SELECT COUNT(*)::int FROM business_appointments WHERE business_id = $1) AS appointments,
           (SELECT COUNT(*)::int FROM business_invoices WHERE business_id = $1) AS invoices`,
        [id]
      );
      if (Number(usage?.food_orders || 0) + Number(usage?.appointments || 0) + Number(usage?.invoices || 0) > 0) {
        throw new AppError(
          'This business already has operational history and cannot change operating models.',
          409,
          'business_kind_locked'
        );
      }
    }

    const isOwner = req.user.id === ownerId;
    const logoExplicitNull = clear_logo_url === true;
    const coverExplicitNull = clear_cover_photo_url === true;
    // PS-5: validate user-supplied media URLs (reject non-http(s) and private hosts).
    const validLogoUrl = validateMediaUrl(logo_url, 'logo_url');
    const validCoverUrl = validateMediaUrl(cover_photo_url, 'cover_photo_url');
    // Managers may edit marketing/contact/address only - not tax identity or lifecycle flags.
    const einError = isOwner ? einValidationError(ein) : null;
    if (einError) throw new AppError('Validation failed', 400, 'validation_failed', { ein: einError });
    // D-2447: blank/absent tax id keeps the stored value (the settings
    // form always sends ein:'', which previously wiped it); a provided
    // value replaces it encrypted. Managers never touch tax identity.
    const sensitiveEin = isOwner ? normalizeEinInput(ein) : null;
    const einCols = sensitiveEin ? encryptEin(id, sensitiveEin) : null;
    const sensitiveTax = isOwner ? tax_rate : undefined;
    // Owner-only Haiti TCA declaration (true charges 10%, false is
    // franchise, null unknown). Managers never touch tax identity.
    if (isOwner && tca_registered !== undefined && tca_registered !== null
      && typeof tca_registered !== 'boolean') {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        tca_registered: 'Haiti TCA status must be true, false, or null',
      });
    }
    const tcaUpdate = isOwner && tca_registered !== undefined;
    const sensitiveActive = isOwner && is_active != null ? is_active : null;
    const listingVisibility = isOwner && typeof is_listed === 'boolean' ? is_listed : null;
    const requestsPublication = sensitiveActive === true || listingVisibility === true;
    const enforcementOn = require('../services/access/flags').businessEnforcement() === 'enforce';
    if (
      requestsPublication
      && !existingBusiness?.published_at
      && (existingBusiness?.setup_status !== 'active' || (enforcementOn && !existingBusiness?.is_listed))
    ) {
      throw new AppError(
        'Complete business setup before publishing this business.',
        409,
        'business_setup_incomplete'
      );
    }

    const editorExtra = [];
    const editorValues = [];
    if (expected != null) {
      const field = (name,value)=>{editorValues.push(value);editorExtra.push(`${name}=$${31+editorValues.length}`);};
      if (profile_headline !== undefined) field('profile_headline',profile_headline||null);
      if (service_radius_miles !== undefined) field('service_radius_miles',service_radius_miles!=null?parseFloat(service_radius_miles):null);
      for (const [name,value] of Object.entries(sectionVisibilityUpdate)) field(name,value);
    }
    const { rows: [biz] } = await pool.query(
      `UPDATE businesses
       SET business_name   = COALESCE($1,  business_name),
           business_type   = COALESCE($2,  business_type),
           ein             = CASE WHEN $25::boolean THEN NULL ELSE ein END,
           ein_encrypted   = CASE WHEN $25::boolean THEN $26 ELSE ein_encrypted END,
           ein_blind_index = CASE WHEN $25::boolean THEN $27 ELSE ein_blind_index END,
           ein_last4       = CASE WHEN $25::boolean THEN $28 ELSE ein_last4 END,
           description     = COALESCE($3,  description),
           website         = COALESCE($4,  website),
           phone           = COALESCE($5,  phone),
           address_street  = COALESCE($6,  address_street),
           address_city    = COALESCE($7,  address_city),
           address_state   = COALESCE($8,  address_state),
           address_zip     = COALESCE($9, address_zip),
           address_country = COALESCE($18, address_country),
           is_active       = CASE WHEN $15::boolean THEN COALESCE($10, is_active) ELSE is_active END,
           tax_rate        = CASE WHEN $15::boolean THEN COALESCE($11, tax_rate) ELSE tax_rate END,
           logo_url        = CASE WHEN $16::boolean THEN NULL ELSE COALESCE($12, logo_url) END,
           cover_photo_url = CASE WHEN $17::boolean THEN NULL ELSE COALESCE($13, cover_photo_url) END,
           industry_category = COALESCE($19, industry_category),
           business_mode     = COALESCE($20, business_mode),
           is_listed         = COALESCE($21, is_listed),
           business_kind     = COALESCE($22, business_kind),
           timezone          = COALESCE($23, timezone),
           currency_code     = COALESCE($24, currency_code),
           setup_status      = CASE
                                 WHEN $10::boolean = FALSE THEN 'paused'
                                 WHEN $10::boolean = TRUE AND COALESCE($21, is_listed) = TRUE THEN 'active'
                                 ELSE setup_status
                               END,
           published_at      = CASE
                                 WHEN $10::boolean = TRUE AND COALESCE($21, is_listed) = TRUE
                                   THEN COALESCE(published_at, NOW())
                                 ELSE published_at
                               END,
           tca_registered    = CASE WHEN $29::boolean THEN $30 ELSE tca_registered END,
           profile_version   = profile_version + 1,
           updated_at      = NOW() ${editorExtra.length?', '+editorExtra.join(', '):''}
       WHERE id = $14 ${expected!=null?'AND profile_version=$31':''}
       RETURNING *`,
      [
        business_name, category.businessType,
        description, website, phone,
        address_street, address_city,
        normalizedState !== undefined ? normalizedState : null,
        address_zip,
        sensitiveActive,
        sensitiveTax != null ? parseFloat(sensitiveTax) : null,
        validLogoUrl,
        validCoverUrl,
        id,
        isOwner,
        logoExplicitNull,
        coverExplicitNull,
        // $18 - only update country when the client sent a normalized value
        countriesUtil.normalizeCountry(address_country) || null,
        category.industryCategory,
        category.businessMode,
        listingVisibility,
        category.businessKind,
        timezone !== undefined ? normalizeTimezone(timezone) : null,
        currency_code !== undefined ? normalizeCurrency(currency_code, effectiveCountry) : null,
        Boolean(einCols),
        einCols ? einCols.ein_encrypted : null,
        einCols ? einCols.ein_blind_index : null,
        einCols ? einCols.ein_last4 : null,
        tcaUpdate,
        typeof tca_registered === 'boolean' ? tca_registered : null,
        ...(expected!=null?[expected,...editorValues]:[]),
      ]
    );

    if (!biz) throw new AppError(expected != null ? 'Profile changed; reload before saving':'Business not found', expected != null ?409:404,expected != null?'profile_version_changed':'not_found');

    // Review P3-6-F03: queue replaced or cleared logo/cover objects for
    // deletion instead of orphaning them in storage.
    if (existingBusiness) {
      const oldLogo = existingBusiness.logo_url;
      const oldCover = existingBusiness.cover_photo_url;
      if ((validLogoUrl && validLogoUrl !== oldLogo) || (logoExplicitNull && oldLogo)) {
        await enqueueStorageDeletion(oldLogo, logoExplicitNull ? 'business_logo_cleared' : 'business_logo_replaced');
      }
      if ((validCoverUrl && validCoverUrl !== oldCover) || (coverExplicitNull && oldCover)) {
        await enqueueStorageDeletion(oldCover, coverExplicitNull ? 'business_cover_cleared' : 'business_cover_replaced');
      }
    }

    if (biz.business_mode === 'food') {
      await ensureDraftFoodRestaurantForBusiness(pool, biz, ownerId);
    } else if (biz.business_kind === 'service') {
      await ensureDraftServiceProfileForBusiness(pool, biz);
    }

    if (req.body.ai_knowledge !== undefined) {
      const raw = req.body.ai_knowledge;
      const s = raw == null ? '' : String(raw);
      if (s.length > 8000) {
        throw new AppError('ai_knowledge must be 8000 characters or less', 400, 'validation_failed');
      }
      await pool.query(
        `UPDATE businesses SET ai_knowledge = $1, updated_at = NOW() WHERE id = $2`,
        [s.trim() || null, id]
      );
      invalidateHelperContext(ownerId, Number(id)).catch(() => {});
    }

    // Update profile_headline / service_radius_miles on the OWNER's helper_profiles
    // row (keyed by ownerId, not the requester - a manager editing profile must not
    // overwrite their own helper_profiles row).
// profile_headline and service_radius_miles are stored on businesses, not helper_profiles.
        const bizCols = [];
        const bizVals = [];
        if (profile_headline !== undefined) {
          bizVals.push(profile_headline || null);
          bizCols.push(`profile_headline = $${bizVals.length}`);
        }
        if (service_radius_miles !== undefined) {
          bizVals.push(service_radius_miles != null ? parseFloat(service_radius_miles) : null);
          bizCols.push(`service_radius_miles = $${bizVals.length}`);
        }
        for (const [flag, value] of Object.entries(sectionVisibilityUpdate)) {
          bizVals.push(value);
          bizCols.push(`${flag} = $${bizVals.length}`);
        }
        if (bizCols.length > 0 && expected == null) {
          bizVals.push(id);
          await pool.query(
            `UPDATE businesses SET ${bizCols.join(', ')}, updated_at = NOW() WHERE id = $${bizVals.length}`,
            bizVals
          );
          invalidateHelperContext(ownerId, Number(id)).catch(() => {});
          Object.assign(biz, sectionVisibilityUpdate);
        }

    // Audit fix (P2-3-F13): profile edits can break publish readiness
    // (blanked name/description/category/city). Re-check and auto-unpublish
    // instead of leaving a published-but-incomplete business discoverable.
    const { unpublished: unpublishedByProfileEdit, missing: readinessMissing } =
      await maybeUnpublishBusinessIfIncomplete(pool, id, { actorUserId: req.user.id, actorRole: 'owner' });

    const response = { business: withBusinessCapabilities(biz) };
    if (unpublishedByProfileEdit) {
      response.businessUnpublished = true;
      response.unpublishMissing = readinessMissing;
    }
    return res.json(response);
  } catch (err) {
    next(err);
  }
}


/**
 * Audit fix (P2-3-F13): publish readiness goes stale. Publishing 409s when
 * incomplete, but later mutations (deactivating all services, deleting menu
 * items, blanking the description, ...) could leave a business published with
 * nothing to sell. After any readiness-affecting mutation, call this: when a
 * currently-published business (setup_status = 'active') no longer passes
 * readiness, it is auto-unpublished (setup_status -> 'paused',
 * is_listed -> FALSE) and the event is audit-logged. The owner republishes
 * from the hub once the missing pieces are fixed.
 *
 * Returns { unpublished: boolean, missing: string[] }.
 */
async function unpublishBusinessIfIncomplete(db, businessId, { actorUserId = null, actorRole = 'owner', impersonatedBy = null } = {}) {
  const { rows: [biz] } = await db.query(
    'SELECT id, setup_status, user_id FROM businesses WHERE id = $1',
    [businessId]
  );
  if (!biz || biz.setup_status !== 'active') return { unpublished: false, missing: [] };

  const readiness = await loadBusinessSetupReadiness(db, businessId);
  if (readiness?.readyToPublish) return { unpublished: false, missing: [] };

  const missing = (readiness?.checks || []).filter((c) => !c.complete).map((c) => c.id);
  const { rows: [updated] } = await db.query(
    `UPDATE businesses
        SET setup_status = 'paused', is_listed = FALSE, updated_at = NOW()
      WHERE id = $1 AND setup_status = 'active'
      RETURNING id, setup_status, is_listed`,
    [businessId]
  );
  if (!updated) return { unpublished: false, missing };

  logger.warn('business auto-unpublished: readiness incomplete', { businessId, missing });
  try {
    await db.query(
      `INSERT INTO business_audit_log
         (business_id, actor_user_id, actor_role, action, target_type, target_id, after_state, impersonated_by)
       VALUES ($1, $2, $3, 'business.auto_unpublished', 'business', $4, $5::jsonb, $6)`,
      [businessId, actorUserId, actorRole, String(businessId), JSON.stringify({ setup_status: updated.setup_status, is_listed: updated.is_listed, missing }), impersonatedBy]
    );
  } catch (auditErr) {
    logger.error('business auto-unpublish audit failed', { businessId, error: auditErr.message });
  }
  return { unpublished: true, missing };
}

/**
 * Best-effort wrapper for mutation hooks: the readiness guard must never
 * turn a successful mutation into a 500 when its own queries fail. Logs and
 * reports "not unpublished" instead.
 */
async function maybeUnpublishBusinessIfIncomplete(db, businessId, opts = {}) {
  try {
    return await unpublishBusinessIfIncomplete(db, businessId, opts);
  } catch (err) {
    logger.error('publish-readiness guard failed', { businessId, error: err.message });
    return { unpublished: false, missing: [] };
  }
}

// GET /api/businesses/:id/onboarding
async function getBusinessOnboarding(req, res, next) {
  try {
    const access = await canEditProfile(req.user.id, req.params.id);
    if (!access) throw new AppError('Business not found', 404, 'not_found');
    const readiness = await loadBusinessSetupReadiness(pool, access.id);
    const { rows: [progress] } = await pool.query(
      `SELECT current_step, completed_steps, draft_data, version, updated_at
         FROM business_setup_progress
        WHERE business_id = $1`,
      [access.id]
    );
    return res.json({
      ...readiness,
      permissions: { canEdit: true, canPublish: String(req.user.id) === String(access.owner_id) },
      progress: progress || {
        current_step: 'identity',
        completed_steps: [],
        draft_data: {},
        version: 1,
      },
    });
  } catch (err) {
    next(err);
  }
}

// PUT /api/businesses/:id/onboarding
async function updateBusinessOnboarding(req, res, next) {
  try {
    const access = await canEditProfile(req.user.id, req.params.id);
    if (!access) throw new AppError('Business not found', 404, 'not_found');
    const currentStep = String(req.body.currentStep || req.body.current_step || 'identity').trim().slice(0, 60);
    const completedStepsInput = req.body.completedSteps || req.body.completed_steps || [];
    const completedSteps = Array.isArray(completedStepsInput)
      ? [...new Set(completedStepsInput.map((step) => String(step).trim().slice(0, 60)).filter(Boolean))].slice(0, 30)
      : [];
    const draftData = req.body.draftData || req.body.draft_data || {};
    if (!draftData || Array.isArray(draftData) || typeof draftData !== 'object') {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        draft_data: 'Must be an object',
      });
    }
    if (JSON.stringify(draftData).length > 20000) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        draft_data: 'Saved setup data is too large',
      });
    }

    const { rows: [progress] } = await pool.query(
      `INSERT INTO business_setup_progress
         (business_id, current_step, completed_steps, draft_data)
       VALUES ($1,$2,$3,$4::jsonb)
       ON CONFLICT (business_id) DO UPDATE
         SET current_step = EXCLUDED.current_step,
             completed_steps = EXCLUDED.completed_steps,
             draft_data = business_setup_progress.draft_data || EXCLUDED.draft_data,
             version = business_setup_progress.version + 1,
             updated_at = NOW()
       RETURNING current_step, completed_steps, draft_data, version, updated_at`,
      [access.id, currentStep, completedSteps, JSON.stringify(draftData)]
    );
    await pool.query(
      `UPDATE businesses
          SET setup_status = CASE WHEN setup_status = 'draft' THEN 'in_progress' ELSE setup_status END,
              updated_at = NOW()
        WHERE id = $1`,
      [access.id]
    );
    return res.json({ progress });
  } catch (err) {
    next(err);
  }
}

// POST /api/businesses/:id/onboarding/complete
async function completeBusinessOnboarding(req, res, next) {
  try {
    const access = await canEditProfile(req.user.id, req.params.id);
    if (!access) throw new AppError('Business not found', 404, 'not_found');
    if (req.user.id !== access.owner_id) {
      throw new AppError('Only the business owner can publish this business', 403, 'forbidden');
    }
    const { business, readiness, denied } = await withTransaction(pool, async (client) => {
      if (require('../services/access/flags').businessEnforcement() !== 'off') {
        const { rows: [draft] } = await client.query(
          `SELECT id, business_kind, business_name, published_at,
                  address_country, address_state, address_city, address_zip
             FROM businesses
            WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
            FOR UPDATE`,
          [access.id, req.user.id],
        );
        if (!draft) throw new AppError('Business not found', 404, 'not_found');
        const gate = await require('../services/access/businessGate').checkPublish(client, {
          userId: req.user.id,
          businessId: access.id,
          kind: draft.business_kind,
          proposalDraft: req.impersonatedBy ? null : draft,
        });
        if (!gate.allowed) return { denied: gate };
      }

      const readiness = await loadBusinessSetupReadiness(client, access.id);
      if (!readiness?.readyToPublish) {
        throw new AppError('Complete the required setup before publishing', 409, 'business_setup_incomplete', {
          missing: readiness?.checks.filter((check) => !check.complete).map((check) => check.id) || [],
        });
      }
      const { rows: [published] } = await client.query(
        `UPDATE businesses
            SET setup_status = 'active', is_active = TRUE, is_listed = TRUE,
                published_at = COALESCE(published_at, NOW()),
                profile_version = profile_version + 1,
                updated_at = NOW()
          WHERE id = $1
          RETURNING *`,
        [access.id]
      );
      if (published.business_kind === 'restaurant') {
        try {
          await client.query(
            `UPDATE food_restaurants
                SET status = 'active', discovery_status = 'visible', updated_at = NOW()
              WHERE business_id = $1`,
            [access.id]
          );
        } catch (frErr) {
          // discovery_status arrives in migration 351; publish must still succeed
          // on lagged DBs so workspace linking remains usable.
          const missingCol = frErr && (
            frErr.code === '42703'
            || /column .* does not exist/i.test(String(frErr.message || ''))
          );
          if (!missingCol) throw frErr;
          logger.warn('completeBusinessOnboarding: discovery_status missing; activating restaurant without it', {
            businessId: access.id,
            err: frErr.message,
            code: frErr.code,
          });
          await client.query(
            `UPDATE food_restaurants
                SET status = 'active', updated_at = NOW()
              WHERE business_id = $1`,
            [access.id]
          );
        }
      } else {
        await client.query(
          `UPDATE business_service_profiles
              SET status = 'active', updated_at = NOW()
            WHERE business_id = $1`,
          [access.id]
        );
      }
      await client.query(
        `INSERT INTO business_setup_progress
           (business_id, current_step, completed_steps, draft_data)
         VALUES ($1,'complete',ARRAY['kind','category','identity','location','vertical_setup','publish']::TEXT[],'{}'::jsonb)
         ON CONFLICT (business_id) DO UPDATE
           SET current_step = 'complete',
               completed_steps = ARRAY['kind','category','identity','location','vertical_setup','publish']::TEXT[],
               version = business_setup_progress.version + 1,
               updated_at = NOW()`,
        [access.id]
      );
      await client.query(
        `INSERT INTO business_audit_log
           (business_id, actor_user_id, actor_role, action, target_type, target_id, after_state, impersonated_by)
         VALUES ($1,$2,'owner','business.published','business',$3,$4::jsonb,$5)`,
        [access.id, req.user.id, String(access.id), JSON.stringify(stripEinFields(published)), req.impersonatedBy || null]
      );
      return { business: published, readiness };
    }, 'business_publish');

    if (denied) {
      const businessGate = require('../services/access/businessGate');
      const needsIdentity = denied.code === 'identity_verification_required';
      return res.status(403).json({
        error: businessGate.gateMessage(denied),
        code: denied.code || 'access_required',
        capability: denied.capability,
        next: needsIdentity
          ? '/verify-identity'
          : `/settings/applications?apply=${encodeURIComponent(denied.capability)}`,
      });
    }
    return res.json({ business: withBusinessCapabilities(business), readiness });
  } catch (err) {
    next(err);
  }
}

// ── Upload business photos (logo + cover) ─────────────────────────────────────
// PUT /api/businesses/:id/photos  multipart/form-data
// fields: logo (optional), cover (optional)
// Access: owner OR active manager
function mediaPublicUrl(req, assetId) {
  const configuredBase = String(process.env.PUBLIC_APP_URL || process.env.APP_URL || '').replace(/\/$/, '');
  const requestBase = `${req.protocol}://${req.get('host')}`;
  const usableConfiguredBase = /^https?:\/\/(?!localhost(?::|\/|$)|127\.0\.0\.1(?::|\/|$))/i.test(configuredBase)
    ? configuredBase
    : '';
  return `${usableConfiguredBase || requestBase}/api/businesses/media/${assetId}`;
}

async function persistBusinessMediaFallback(req, businessId, kind, file) {
  const assetId = crypto.randomUUID();
  const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const { rows: [asset] } = await pool.query(
    `INSERT INTO business_media_assets
       (id, business_id, kind, content_type, content, size_bytes, sha256)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (business_id, kind) DO UPDATE
       SET id = EXCLUDED.id,
           content_type = EXCLUDED.content_type,
           content = EXCLUDED.content,
           size_bytes = EXCLUDED.size_bytes,
           sha256 = EXCLUDED.sha256,
           updated_at = NOW()
     RETURNING id`,
    [assetId, businessId, kind, file.mimetype, file.buffer, file.size, sha256]
  );
  return mediaPublicUrl(req, asset.id);
}

async function storeBusinessPhoto(req, businessId, kind, file) {
  const { uploadFile, getPublicUrl, deleteFile } = require('../utils/storage');
  try {
    const key = await uploadFile(
      file.buffer,
      kind === 'logo' ? 'business-logos' : 'business-covers',
      file.originalname,
      file.mimetype
    );
    if (key) {
      try {
        return { key, url: getPublicUrl(key) };
      } catch (urlError) {
        await deleteFile(key).catch((cleanupError) => {
          logger.warn('Business photo cleanup failed after URL generation error', {
            businessId,
            kind,
            key,
            error: cleanupError.message,
          });
        });
        throw urlError;
      }
    }
  } catch (storageError) {
    logger.error('Object storage upload failed; using database media fallback', {
      businessId,
      kind,
      error: storageError.message,
    });
  }
  return { key: null, url: await persistBusinessMediaFallback(req, businessId, kind, file) };
}

async function uploadBusinessPhotos(req, res, next) {
  const uploadedKeys = [];
  try {
    const { id } = req.params;

    // Allow owner OR active manager to upload photos.
    const access = await canEditProfile(req.user.id, id);
    if (!access) throw new AppError('Business not found', 404, 'not_found');

    const expected=req.body?.expected_profile_version;
    if(expected!=null&&!/^(0|[1-9]\d*)$/.test(String(expected))) throw new AppError('Invalid profile version',400,'validation_failed');
    if(expected!=null){
      const {rows:[current]}=await pool.query('SELECT profile_version FROM businesses WHERE id=$1 AND deleted_at IS NULL',[id]);
      if(String(current?.profile_version)!==String(expected))throw new AppError('Profile changed; reload before saving',409,'profile_version_changed');
    }
    const updates = {};
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

    if (req.files?.logo?.[0]) {
      const file = req.files.logo[0];
      if (!allowed.includes(file.mimetype))
        throw new AppError('Logo must be a JPG, PNG, WebP, or GIF', 400, 'invalid_format');
      const stored = await storeBusinessPhoto(req, id, 'logo', file);
      updates.logo_url = stored.url;
      if (stored.key) uploadedKeys.push(stored.key);
    }

    if (req.files?.cover?.[0]) {
      const file = req.files.cover[0];
      if (!allowed.includes(file.mimetype))
        throw new AppError('Cover photo must be a JPG, PNG, WebP, or GIF', 400, 'invalid_format');
      const stored = await storeBusinessPhoto(req, id, 'cover', file);
      updates.cover_photo_url = stored.url;
      if (stored.key) uploadedKeys.push(stored.key);
    }

    if (Object.keys(updates).length === 0)
      throw new AppError('No files uploaded', 400, 'validation_failed');

    // Review P3-6-F03: read the current logo/cover before replacing so the
    // old objects can be queued for deletion instead of orphaned.
    let existingMedia = null;
    try {
      const { rows } = await pool.query(
        'SELECT logo_url, cover_photo_url FROM businesses WHERE id = $1',
        [id]
      );
      existingMedia = rows[0] || null;
    } catch (readErr) {
      logger.warn('uploadBusinessPhotos could not read existing media URLs', { err: readErr.message, businessId: id });
    }

    // Access already verified above - update by id only (no user_id guard needed here).
    const setClauses = Object.keys(updates).map((k, i) => `${k} = $${i + 1}`).join(', ');
    const values = [...Object.values(updates), id];
    const idParam=values.length;
    if(expected!=null)values.push(expected);
    const { rows: [updated] } = await pool.query(
      `UPDATE businesses SET ${setClauses}, profile_version = profile_version + 1, updated_at = NOW()
       WHERE id = $${idParam} ${expected!=null?`AND profile_version=$${values.length}`:''}
       RETURNING id, logo_url, cover_photo_url, profile_version`,
      values
    );

    if(!updated)throw new AppError('Profile changed; reload before saving',409,'profile_version_changed');

    // The business row now owns the newly uploaded objects. Old-object
    // cleanup below is best effort and must never cause this request to delete
    // the new live media.
    uploadedKeys.length = 0;

    if (existingMedia) {
      if (updates.logo_url && existingMedia.logo_url && existingMedia.logo_url !== updates.logo_url) {
        try {
          await enqueueStorageDeletion(existingMedia.logo_url, 'business_logo_replaced');
        } catch (queueError) {
          logger.warn('Business logo replacement cleanup enqueue failed', { businessId: id, error: queueError.message });
        }
      }
      if (updates.cover_photo_url && existingMedia.cover_photo_url && existingMedia.cover_photo_url !== updates.cover_photo_url) {
        try {
          await enqueueStorageDeletion(existingMedia.cover_photo_url, 'business_cover_replaced');
        } catch (queueError) {
          logger.warn('Business cover replacement cleanup enqueue failed', { businessId: id, error: queueError.message });
        }
      }
    }

    return res.json({ business: updated, ...updates });
  } catch (err) {
    await Promise.allSettled(uploadedKeys.map((key) => deleteFile(key)));
    next(err);
  }
}

// GET /api/businesses/media/:assetId - public profile image bytes.
async function getBusinessMediaAsset(req, res, next) {
  try {
    const { assetId } = req.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(assetId)) {
      throw new AppError('Media not found', 404, 'not_found');
    }
    const { rows: [asset] } = await pool.query(
      `SELECT a.content_type, a.content, a.size_bytes, a.sha256, a.updated_at
         FROM business_media_assets a
         JOIN businesses b ON b.id = a.business_id
         JOIN users u ON u.id = b.user_id
        WHERE a.id = $1
          AND b.deleted_at IS NULL
          AND b.is_active = TRUE
          AND b.is_listed = TRUE
          AND COALESCE(b.is_hidden_by_admin, FALSE) = FALSE
          AND b.setup_status = 'active'
          AND u.deleted_at IS NULL
          AND u.is_active = TRUE
          AND u.email_verified = TRUE
          AND u.onboarding_completed = TRUE`,
      [assetId]
    );
    if (!asset) throw new AppError('Media not found', 404, 'not_found');

    const etag = `"${asset.sha256}"`;
    if (req.get('if-none-match') === etag) return res.status(304).end();
    res.set({
      'Content-Type': asset.content_type,
      'Content-Length': String(asset.size_bytes),
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
      ETag: etag,
      'X-Content-Type-Options': 'nosniff',
    });
    return res.send(asset.content);
  } catch (err) {
    next(err);
  }
}

// ── Set primary business ──────────────────────────────────────────────────────
async function setPrimary(req, res, next) {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    // WP-046: one transaction under the same per-owner lock as creation, and
    // the target is checked first, so a foreign/unknown id never clears the
    // caller's current primary.
    const biz = await withTransaction(pool, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('business_owner_primary:' || $1::text))", [String(userId)]);
      const { rows: [target] } = await client.query(
        'SELECT id FROM businesses WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, userId]);
      if (!target) return null;
      await client.query('UPDATE businesses SET is_primary = FALSE WHERE user_id = $1 AND id <> $2 AND is_primary = TRUE', [userId, id]);
      const { rows: [updated] } = await client.query(
        'UPDATE businesses SET is_primary = TRUE WHERE id = $1 AND user_id = $2 RETURNING *', [id, userId]);
      return updated;
    }, 'business_set_primary');

    if (!biz) throw new AppError('Business not found', 404, 'not_found');
    return res.json({ business: withBusinessCapabilities(biz) });
  } catch (err) {
    next(err);
  }
}

// ── Delete a business ─────────────────────────────────────────────────────────
async function deleteBusiness(req, res, next) {
  try {
    const { id } = req.params;
    // Tombstone the workspace so private drafts/paused stores can remain
    // manageable without being confused with a deleted business.
    const result = await pool.query(
      `UPDATE businesses
          SET is_active = FALSE, is_listed = FALSE, deleted_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
        RETURNING id`,
      [id, req.user.id]
    );
    if (!result.rows.length) {
      throw new AppError('Business not found or already deleted', 404, 'not_found');
    }
    // Ledger-safe tombstone completion: suspend the business's restaurants
    // so managed/direct paths keyed on restaurant_id stop treating them as
    // usable. Public reads already hide tombstoned businesses; suspension is
    // defense-in-depth and never touches ledger rows. Best-effort: the
    // business tombstone above is the primary guarantee.
    let suspendedRestaurants = [];
    try {
      const { suspendRestaurantsForBusiness } = require('../services/restaurantTombstoneService');
      suspendedRestaurants = await suspendRestaurantsForBusiness(pool, id);
    } catch (suspendErr) {
      logger.error('deleteBusiness restaurant suspension failed', { businessId: id, error: suspendErr.message });
    }
    return res.json({ ok: true, suspendedRestaurants: suspendedRestaurants.length });
  } catch (err) {
    next(err);
  }
}

// ── Analytics: P&L, trends, job stats ────────────────────────────────────────
// GET /api/businesses/:id/analytics?period=6m
async function getBusinessAnalytics(req, res, next) {
  try {
    const access = await canManageBusinessFinance(req.user.id, req.params.id);
    if (!access) throw new AppError('Business not found', 404, 'not_found');

    if (req.query.view === 'invoice-revenue') {
      const { businessInvoiceAnalytics } = require('../analytics/businessInvoiceAnalytics');
      return res.json(await businessInvoiceAnalytics(pool,access.id,{
        period:req.query.period,currencyCode:req.query.currencyCode,offset:req.query.offset,
      }));
    }

    // Default overview: delegated to the metrics-layer module so the tab's
    // numbers always come from the registered canonical definitions
    // (server/analytics/businessOverviewAnalytics.js, contract
    // 'business-overview-v1'). Each source fails independently inside the
    // module, so a fresh business with no data yet still gets zeroed KPIs.
    const { businessOverviewAnalytics } = require('../analytics/businessOverviewAnalytics');
    return res.json(await businessOverviewAnalytics(pool, {
      businessId: access.id,
      ownerId: access.owner_id,
      isPrimary: access.is_primary,
      currencyCode: req.query.currencyCode,
    }));
  } catch (err) {
    next(err);
  }
}

// ── Tax estimates ─────────────────────────────────────────────────────────────
// GET /api/businesses/:id/tax  - returns current + future estimates
// POST /api/businesses/:id/tax/refresh - recalculate based on latest data
async function getBusinessTax(req, res) {
  try {
    const access = await canManageBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const { rows } = await pool.query(
      `SELECT * FROM business_tax_estimates
       WHERE user_id = $1 AND (business_id = $2 OR business_id IS NULL)
       ORDER BY tax_year ASC, quarter ASC`,
      [access.owner_id, access.id]
    );

    return res.json({ estimates: rows, tax_rate: access.tax_rate });
  } catch (err) {
    logger.error('getBusinessTax error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load tax estimates' });
  }
}

async function refreshTaxEstimates(req, res) {
  try {
    const access = await canManageBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const userId   = access.owner_id;
    const bizId    = access.id;
    const taxRate  = parseFloat(access.tax_rate) / 100;
    const year     = new Date().getFullYear();
    const cq       = currentQuarter();

    // Build estimates for current quarter + remaining quarters of this year
    const upserted = [];

    for (let q = cq; q <= 4; q++) {
      const range = QUARTER_RANGES[q];
      const qStart = `${year}-${range.start}`;
      const qEnd   = `${year}-${range.end}`;
      const dueDate = q < 4 ? TAX_DUE_DATES[q](year) : TAX_DUE_DATES[4](year);

      // Quarterly net income = OxSteed income (primary) + invoice income - biz expenses
      const [oxRes, invRes, expRes] = await Promise.all([
        access.is_primary
          ? pool.query(`
              SELECT COALESCE(SUM(helper_payout), 0) AS total
              FROM payments
              WHERE payee_id = $1
                AND status = 'captured'
                AND COALESCE(captured_at, released_at) BETWEEN $2::date AND $3::date + INTERVAL '1 day'
            `, [userId, qStart, qEnd])
          : Promise.resolve({ rows: [{ total: 0 }] }),

        pool.query(`
          SELECT COALESCE(SUM(total), 0) AS total
          FROM business_invoices
          WHERE business_id = $1 AND status = 'paid'
            AND paid_at BETWEEN $2::date AND $3::date + INTERVAL '1 day'
        `, [bizId, qStart, qEnd]),

        pool.query(`
          SELECT COALESCE(SUM(amount), 0) AS total
          FROM expenses
          WHERE business_id = $1 AND type = 'expense'
            AND occurred_at BETWEEN $2 AND $3
        `, [bizId, qStart, qEnd]),
      ]);

      const gross   = parseFloat(oxRes.rows[0].total) + parseFloat(invRes.rows[0].total);
      const deduct  = parseFloat(expRes.rows[0].total);
      const net     = Math.max(0, gross - deduct);
      const estTax  = round2(net * taxRate);

      const { rows: [est] } = await pool.query(`
        INSERT INTO business_tax_estimates
          (user_id, business_id, tax_year, quarter, estimated_net_income,
           tax_rate_used, estimated_tax, due_date, last_refreshed_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
        ON CONFLICT (user_id, business_id, tax_year, quarter)
        DO UPDATE SET
          estimated_net_income = EXCLUDED.estimated_net_income,
          tax_rate_used        = EXCLUDED.tax_rate_used,
          estimated_tax        = EXCLUDED.estimated_tax,
          last_refreshed_at    = NOW(),
          updated_at           = NOW()
        RETURNING *
      `, [userId, bizId, year, q, round2(net), parseFloat(access.tax_rate), estTax, dueDate]);

      upserted.push(est);
    }

    return res.json({ estimates: upserted, tax_rate: access.tax_rate });
  } catch (err) {
    logger.error('refreshTaxEstimates error', { err: err.message });
    return res.status(500).json({ error: 'Failed to refresh tax estimates' });
  }
}

async function markTaxPaid(req, res) {
  try {
    const access = await canManageBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const { amount } = req.body;
    const paidAmt = parseFloat(amount || 0);
    if (paidAmt <= 0) return res.status(400).json({ error: 'Amount must be positive' });

    const { rows: [est] } = await pool.query(`
      UPDATE business_tax_estimates
      SET status       = 'paid',
          paid_amount  = $1,
          paid_at      = NOW(),
          updated_at   = NOW()
      WHERE id = $2 AND user_id = $3
      RETURNING *
    `, [paidAmt, req.params.estimateId, access.owner_id]);

    if (!est) return res.status(404).json({ error: 'Estimate not found' });
    return res.json({ estimate: est });
  } catch (err) {
    logger.error('markTaxPaid error', { err: err.message });
    return res.status(500).json({ error: 'Failed to mark tax paid' });
  }
}

// ── Business goals ────────────────────────────────────────────────────────────
async function listGoals(req, res) {
  try {
    const access = await canManageBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const { rows } = await pool.query(
      `SELECT * FROM business_goals WHERE business_id = $1 ORDER BY created_at DESC`,
      [access.id]
    );
    return res.json({ goals: rows });
  } catch (err) {
    logger.error('listGoals error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load goals' });
  }
}

async function createGoal(req, res) {
  try {
    const access = await canManageBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const { title, goal_type, period, target_value, period_start, period_end } = req.body;
    if (!title?.trim()) return res.status(400).json({ error: 'Title is required' });
    if (!target_value || parseFloat(target_value) <= 0) return res.status(400).json({ error: 'Target value must be positive' });

    const { rows: [goal] } = await pool.query(`
      INSERT INTO business_goals
        (user_id, business_id, title, goal_type, period, target_value, period_start, period_end)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      RETURNING *
    `, [
      access.owner_id, access.id, title.trim(), goal_type || 'revenue',
      period || 'monthly', parseFloat(target_value),
      period_start || null, period_end || null,
    ]);

    return res.status(201).json({ goal });
  } catch (err) {
    logger.error('createGoal error', { err: err.message });
    return res.status(500).json({ error: 'Failed to create goal' });
  }
}

async function updateGoal(req, res) {
  try {
    const access = await canManageBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const { title, target_value, current_value, is_completed } = req.body;
    const { rows: [goal] } = await pool.query(`
      UPDATE business_goals
      SET title         = COALESCE($1, title),
          target_value  = COALESCE($2, target_value),
          current_value = COALESCE($3, current_value),
          is_completed  = COALESCE($4, is_completed),
          updated_at    = NOW()
      WHERE id = $5 AND business_id = $6 AND user_id = $7
      RETURNING *
    `, [
      title, target_value ? parseFloat(target_value) : null,
      current_value != null ? parseFloat(current_value) : null,
      is_completed != null ? is_completed : null,
      req.params.goalId, access.id, access.owner_id,
    ]);

    if (!goal) return res.status(404).json({ error: 'Goal not found' });
    return res.json({ goal });
  } catch (err) {
    logger.error('updateGoal error', { err: err.message });
    return res.status(500).json({ error: 'Failed to update goal' });
  }
}

async function deleteGoal(req, res) {
  try {
    const access = await canManageBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const result = await pool.query(
      'DELETE FROM business_goals WHERE id = $1 AND business_id = $2 AND user_id = $3 RETURNING id',
      [req.params.goalId, access.id, access.owner_id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Goal not found' });
    return res.json({ ok: true });
  } catch (err) {
    logger.error('deleteGoal error', { userId: req.user?.id, businessId: access?.id, goalId: req.params?.goalId, err: err.message });
    return res.status(500).json({ error: 'Failed to delete goal' });
  }
}

// ── Public business profile ───────────────────────────────────────────────────
// GET /api/businesses/:id/public - no auth required.
// Returns everything a customer needs to see the business profile page.
function getBusinessPublicProfile(req, res) {
  return respondBusinessProfile(req, res, false);
}

// This entry point is private to the guarded admin content-preview route.
const getAdminProfilePreview = (req, res) => respondBusinessProfile(req, res, true);

async function respondBusinessProfile(req, res, adminPreview) {
  try {
    // :id accepts either the numeric business id or its vanity profile_slug.
    let bizId = req.params.id;
    if (!/^\d+$/.test(String(bizId))) {
      const slugRow = await pool.query(
        'SELECT id FROM businesses WHERE profile_slug = $1',
        [String(bizId).toLowerCase()]
      );
      if (slugRow.rows[0]) {
        bizId = slugRow.rows[0].id;
      } else {
        // Root slug checkpoint: old business slugs resolve forever via
        // slug history, like helpers (D-2361).
        const hist = await pool.query(
          `SELECT profile_key FROM profile_slug_history WHERE profile_type='business' AND slug=$1`,
          [String(bizId).toLowerCase()]
        ).catch(() => ({ rows: [] }));
        if (!hist.rows[0]) return res.status(404).json({ error: 'Business not found' });
        bizId = hist.rows[0].profile_key;
      }
    }

    // Core business record + owner info
    // Per migration 214, businesses are FULLY independent from the owner's helper_profile:
    //   * Service area, ratings, headline, photos, and visibility are read from `businesses` columns.
    //   * The owner is referenced only for chat initiation (owner_name / owner_id).
    //   * The helper_profile join is retained ONLY to support the legacy
    //     allow_guest_contact and active_template fallbacks during the migration window.
    const bizRes = await pool.query(
      `SELECT
         b.id, b.business_name, b.business_type, b.industry_category,
         b.business_mode, b.business_kind, b.setup_status, b.description,
         b.website, b.phone, b.logo_url, b.cover_photo_url,
         b.address_city, b.address_state, b.address_country,
         b.is_primary, b.is_active, b.is_listed, b.created_at,
         u.id           AS owner_id,
         u.first_name   AS owner_first_name,
         u.last_name    AS owner_last_name,
         u.display_name_preference,
         pb_prim.business_name AS primary_business_name,
         b.profile_headline,
         b.service_city, b.service_state, b.service_radius_miles,
         b.service_lat, b.service_lng,
         b.avg_rating, b.total_reviews, b.completed_jobs_count,
         b.is_business_verified,
         b.profile_slug,
         b.stripe_charges_enabled, b.stripe_account_status,
         COALESCE(hp.allow_guest_contact, TRUE) AS owner_allow_guest_contact,
         COALESCE(b.active_template, 'default') AS active_template
       FROM businesses b
       JOIN users u          ON u.id  = b.user_id
       LEFT JOIN helper_profiles hp ON hp.user_id = b.user_id
       LEFT JOIN businesses pb_prim ON pb_prim.user_id = u.id AND pb_prim.is_primary = TRUE AND pb_prim.is_active = TRUE
       WHERE b.id        = $1
         AND b.deleted_at IS NULL
         AND u.deleted_at IS NULL
         ${adminPreview ? '' : `AND b.is_active = TRUE
         AND b.is_listed = TRUE
         AND COALESCE(b.is_hidden_by_admin, FALSE) = FALSE
         AND b.setup_status = 'active'
         AND b.business_kind = 'service'
         AND u.is_active = TRUE
         AND u.email_verified = TRUE
         AND u.onboarding_completed = TRUE`}`,
      [bizId]
    );

    const biz = bizRes.rows[0];
    if (!biz) return res.status(404).json({ error: 'Business not found' });

    const ownerId = biz.owner_id;

    // GV-4: section visibility flags (migration 730), read defensively.
    const sectionVisibility = await loadSectionVisibility(bizId);

    // Parallel: services, reviews, gallery, FAQs, policies, hours, active team members
    // Query from business_* tables (Phase 3 content) instead of helper_* tables
    const [svcRes, reviewRes, galRes, faqRes, polRes, hoursRes, teamRes] = await Promise.all([
      pool.query(
        `SELECT id, name, description, price, price_unit, duration, popular, category, sort_order
         FROM business_services
         WHERE business_id = $1 AND is_active = TRUE
         ORDER BY sort_order, id`,
        [bizId]
      ),
      // Business reviews are now sourced from the business_reviews table keyed
      // on business_id - not the owner's personal review pool. See migration 214.
      pool.query(
        `SELECT br.id, br.rating, br.testimonial AS comment, br.created_at,
                br.response, br.updated_at AS response_at,
                u.first_name, u.last_name,
                helper.first_name AS helper_first_name, helper.last_name AS helper_last_name
         FROM business_reviews br
         JOIN users u ON u.id = br.customer_id
         LEFT JOIN users helper ON helper.id = br.helper_id
         WHERE br.business_id = $1
           AND br.is_hidden = FALSE
         ORDER BY br.created_at DESC
         LIMIT 20`,
        [bizId]
      ),
      pool.query(
        `SELECT id, url, caption, alt FROM business_gallery WHERE business_id = $1 ORDER BY sort_order, id`,
        [bizId]
      ),
      pool.query(
        `SELECT id, question, answer FROM business_faqs WHERE business_id = $1 ORDER BY sort_order, id`,
        [bizId]
      ),
      pool.query(
        `SELECT id, title, content, icon FROM business_policies WHERE business_id = $1 ORDER BY sort_order, id`,
        [bizId]
      ),
      pool.query(
        `SELECT day_of_week, start_time, end_time, is_closed FROM business_hours
         WHERE business_id = $1 ORDER BY day_of_week`,
        [bizId]
      ),
      // Active team members (name + role only - no email exposed publicly)
      pool.query(
        `SELECT bm.role, u.first_name, u.last_name
         FROM business_members bm
         JOIN users u ON u.id = bm.member_id
         WHERE bm.business_id = $1 AND bm.status = 'active'
         ORDER BY bm.accepted_at`,
        [bizId]
      ),
    ]);

    const sectionShown = (flag) => adminPreview || sectionVisibility[flag] !== false;
    const canonicalPath = adminPreview
      ? typedProfilePath('business', biz.profile_slug, biz.id)
      : await canonicalPathForProfile('business', biz.profile_slug, biz.id);

    return res.json({
      business: withBusinessCapabilities({
        id:             biz.id,
        profile_slug:   biz.profile_slug || null,
        profileUrl:     canonicalPath,
        canonicalPath,
        business_name:  biz.business_name,
        business_type:  biz.business_type,
        description:    biz.description,
        // GV-5: website and phone are withheld from the public response
        // (kept only in the admin content-preview payload).
        website:        adminPreview ? biz.website : undefined,
        phone:          adminPreview ? biz.phone : undefined,
        logo_url:       biz.logo_url,
        cover_photo_url: biz.cover_photo_url || null,
        address_city:    biz.address_city    || biz.service_city,
        address_state:   biz.address_state   || biz.service_state,
        address_country: biz.address_country || 'US',
        service_radius_miles: biz.service_radius_miles,
        service_lat: biz.service_lat != null ? parseFloat(biz.service_lat) : null,
        service_lng: biz.service_lng != null ? parseFloat(biz.service_lng) : null,
        is_primary:     biz.is_primary,
        member_since:   biz.created_at,
        // Business verification badge
          is_business_verified:    biz.is_business_verified,
        avg_rating:              biz.avg_rating,
        total_reviews:           biz.total_reviews,
        completed_jobs_count:    biz.completed_jobs_count,
        // Owner context - needed for chat initiation.
        // GV-5: the raw owner_id is withheld from the public response
        // (kept only in the admin content-preview payload).
        owner_id:        adminPreview ? ownerId : undefined,
        owner_name:      resolvePublicDisplayName({
          display_name_preference: biz.display_name_preference,
          first_name: biz.owner_first_name,
          last_name: biz.owner_last_name,
          primary_business_name: biz.primary_business_name,
        }),
        // Business avatar shown to customers is the business's own logo; we
        // intentionally no longer fall back to the owner's helper profile photo.
        owner_photo:      biz.logo_url,
        profile_headline: biz.profile_headline,
        bio_short:        biz.description,
        // Payment readiness signal so the booking page can decide whether to
        // collect payment up-front or fall back to invoicing.
        accepts_payments: !!biz.stripe_charges_enabled,
        /** Same gate as `/helpers/:id` guest chat - owner's helper_profiles.allow_guest_contact */
        allow_guest_contact: biz.owner_allow_guest_contact !== false,
        /** Active profile template slug */
        active_template: biz.active_template || 'default',
        business_kind: biz.business_kind,
        business_mode: biz.business_mode,
        industry_category: biz.industry_category,
        setup_status: biz.setup_status,
        // GV-4: section visibility flags (businesses.show_*, migration 730)
        // so the client hides the section entirely, not just its rows.
        show_services: sectionVisibility.show_services,
        show_faqs: sectionVisibility.show_faqs,
        show_policies: sectionVisibility.show_policies,
        show_gallery: sectionVisibility.show_gallery,
        show_hours: sectionVisibility.show_hours,
      }),
      // GV-4: sections the business hid are omitted from the public payload
      // (the admin content preview still sees everything).
      services:  sectionShown('show_services') ? svcRes.rows : [],
      reviews:   reviewRes.rows,
      gallery:   sectionShown('show_gallery') ? galRes.rows : [],
      faqs:      sectionShown('show_faqs') ? faqRes.rows : [],
      policies:  sectionShown('show_policies') ? polRes.rows : [],
      hours:     sectionShown('show_hours') ? hoursRes.rows : [],
      // GV-5: public viewers see team roles only; member names stay in the
      // admin content-preview payload.
      team:      adminPreview ? teamRes.rows : teamRes.rows.map(({ role }) => ({ role })),
    });
  } catch (err) {
    logger.error('getBusinessPublicProfile error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load business profile' });
  }
}

async function loadBusinessEditorRow(id) {
  const { rows: [row] } = await pool.query(
    `SELECT
       b.id,
       b.user_id,
       b.business_name,
       b.business_type,
       b.industry_category,
       b.business_mode,
       b.business_kind,
       b.setup_status,
       b.timezone,
       b.currency_code,
       b.published_at,
       b.profile_version,
       b.description,
       b.website,
       b.phone,
       b.address_street,
       b.address_city,
       b.address_state,
       b.address_zip,
       b.address_country,
       b.logo_url,
       b.cover_photo_url,
       b.is_primary,
       b.is_active,
       b.is_listed,
       b.tax_rate,
       b.profile_slug,
       b.profile_slug_updated_at,
       COALESCE(b.active_template, 'default') AS active_template,
       COALESCE(b.profile_headline, hp.profile_headline) AS profile_headline,
       b.service_radius_miles,
       hp.bio_short,
       b.ai_knowledge,
       b.ein_last4,
       ((b.ein IS NOT NULL AND b.ein <> '') OR b.ein_encrypted IS NOT NULL) AS ein_on_file
     FROM businesses b
     LEFT JOIN LATERAL (
       SELECT profile_headline, bio_short
         FROM helper_profiles
        WHERE user_id = b.user_id
        LIMIT 1
     ) hp ON TRUE
     WHERE b.id = $1
       AND b.deleted_at IS NULL`,
    [id]
  );
  return row ? withBusinessCapabilities(row) : null;
}

async function sendBusinessEditorPayload(req, res, logName) {
  try {
    const { id } = req.params;
    const access = await canEditProfile(req.user.id, id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const business = await loadBusinessEditorRow(id);
    if (!business) return res.status(404).json({ error: 'Business not found' });
    Object.assign(business, await loadSectionVisibility(id));
    return res.json({ business });
  } catch (err) {
    logger.error(`${logName} error`, { err: err.message, businessId: req.params?.id });
    return res.status(500).json({ error: 'Failed to load business profile' });
  }
}

// GET /api/businesses/:id - owner or active manager; unpublished drafts included.
async function getBusiness(req, res) {
  return sendBusinessEditorPayload(req, res, 'getBusiness');
}

// ── Authenticated profile editor payload ──────────────────────────────────────
// GET /api/businesses/:id/profile-edit - owner or active manager; includes full address.
async function getBusinessProfileForEditor(req, res) {
  return sendBusinessEditorPayload(req, res, 'getBusinessProfileForEditor');
}

module.exports = {
  listBusinesses, listBusinessCategories, addBusiness, updateBusiness, setPrimary, deleteBusiness,
  getBusiness, getBusinessOnboarding, updateBusinessOnboarding, completeBusinessOnboarding,
  uploadBusinessPhotos, getBusinessMediaAsset,
  getBusinessPublicProfile,
  getAdminProfilePreview,
  getBusinessProfileForEditor,
  getBusinessAnalytics,
  getBusinessTax, refreshTaxEstimates, markTaxPaid,
  listGoals, createGoal, updateGoal, deleteGoal,
  loadBusinessSetupReadiness,
  unpublishBusinessIfIncomplete,
  maybeUnpublishBusinessIfIncomplete,
  loadSectionVisibility,
};

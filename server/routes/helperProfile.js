// server/routes/helperProfile.js
// Authenticated helper self-service profile editing.
// All routes require the caller to be the owner of the profile.

const router     = require('express').Router();
const multer     = require('multer');
const pool       = require('../db');
const { authenticate } = require('../middleware/auth');
const requireRole      = require('../middleware/requireRole');
const { requireHelperCapability } = require('../middleware/requireAccess');
const { requireListingEligible } = require('../middleware/helperOnboardingMiddleware');
const { generalLimiter } = require('../middleware/rateLimiter');
const validateFileUpload = require('../middleware/validateFileUpload');
const imageFileFilter = require('../middleware/imageFileFilter');
const logger     = require('../utils/logger');
const { invalidateHelperContext } = require('../services/helperContext');
const availabilityService = require('../services/helperAvailabilityService');
const helperProfileImageController = require('../controllers/helperProfileImageController');
const { validateMediaUrl } = require('../utils/mediaUrlValidation');
const { enqueueStorageDeletion } = require('../services/storageCleanupService');
const { mergeHelperCore, validateServiceInput } = require('../utils/helperProfileCore');
const { GALLERY_MAX_PHOTOS, validateGalleryInput } = require('../utils/helperLegsCore');
const geoProvider = require('../services/geoProviderService');
const { uploadFile, getPublicUrl } = require('../utils/storage');

const helperOnly = [authenticate, requireHelperCapability, requireRole('helper', 'helper_pro', 'broker')];
const BUFFER_MINUTES_MIN = 0;
const BUFFER_MINUTES_MAX = 240;

function parseBufferMinutes(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < BUFFER_MINUTES_MIN || parsed > BUFFER_MINUTES_MAX) {
    return null;
  }
  return parsed;
}

// Item 159: license_details / insurance_details are TEXT columns holding a
// JSON array (read back by helpersController.parseJsonList). Parse leniently:
// anything unparseable reads as an empty list.
function parseJsonList(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// Item 159: validate a license/insurance detail list. Returns undefined when
// the field was not sent (preserve), null when invalid, or the JSON string
// to store. Each entry needs a name (max 100 chars); number, issuer,
// expires_at and state are optional strings (max 200 chars). Max 20 entries.
function safeDetailList(value) {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > 20) return null;
  const cleaned = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    if (typeof item.name !== 'string' || !item.name.trim() || item.name.trim().length > 100) return null;
    for (const key of ['number', 'issuer', 'expires_at', 'state']) {
      if (item[key] !== undefined && (typeof item[key] !== 'string' || item[key].length > 200)) return null;
    }
    cleaned.push({
      name: item.name.trim(),
      ...(item.number ? { number: String(item.number).slice(0, 200) } : {}),
      ...(item.issuer ? { issuer: String(item.issuer).slice(0, 200) } : {}),
      ...(item.expires_at ? { expires_at: String(item.expires_at).slice(0, 200) } : {}),
      ...(item.state ? { state: String(item.state).slice(0, 200) } : {}),
    });
  }
  return JSON.stringify(cleaned);
}

const coverUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    fieldNameSize: 100,
    fieldSize: 64 * 1024,
    fields: 10,
    files: 1,
    parts: 12,
    headerPairs: 200,
  },
  fileFilter: imageFileFilter,
});

// ── GET /api/helper-profile/me ────────────────────────────────────────────────
// Returns the helper's own full profile (for the dashboard editor).
router.get('/me', helperOnly, async (req, res) => {
  try {
    const uid = req.user.id;
    const { rows: [hp] } = await pool.query(
      `SELECT profile_headline, bio_short, bio_long, profile_photo_url,
              COALESCE(cover_image_url, cover_photo_url) AS cover_photo_url,
              cover_image_url,
              service_city, service_state, service_zip, service_radius_miles,
              hourly_rate_min, hourly_rate_max, rate_preference,
              booking_buffer_minutes, is_listed,
              flat_rate_available, contact_for_pricing,
              is_available_now, response_rate,
              is_licensed, is_insured, license_details, insurance_details,
              is_identity_verified,
              (is_background_checked OR COALESCE((SELECT background_check_passed FROM users WHERE id = helper_profiles.user_id), FALSE)) AS is_background_checked,
              show_services, show_faqs, show_policies, show_gallery, show_hours, show_reviews,
              currency_code, service_country, service_lat, service_lng,
              ai_knowledge,
              profile_slug, profile_slug_updated_at,
              EXISTS (SELECT 1 FROM helper_availability ha
                       WHERE ha.helper_id = helper_profiles.user_id AND ha.is_active = TRUE)
                AS has_availability_template
       FROM helper_profiles WHERE user_id = $1`,
      [uid],
    );
    if (!hp) return res.status(404).json({ error: 'Helper profile not found' });
    // Item 159: the editor works with arrays, not the stored JSON strings.
    hp.license_details = parseJsonList(hp.license_details);
    hp.insurance_details = parseJsonList(hp.insurance_details);

    const [svcRes, faqRes, polRes, galRes] = await Promise.all([
      pool.query('SELECT * FROM helper_services WHERE user_id=$1 AND is_active=true ORDER BY sort_order,id', [uid]),
      pool.query('SELECT * FROM helper_faqs WHERE user_id=$1 ORDER BY sort_order,id', [uid]),
      pool.query('SELECT * FROM helper_policies WHERE user_id=$1 ORDER BY sort_order,id', [uid]),
      pool.query('SELECT * FROM helper_gallery WHERE user_id=$1 ORDER BY sort_order,id', [uid]),
    ]);

    res.json({
      ...hp,
      services: svcRes.rows,
      faqs:     faqRes.rows,
      policies: polRes.rows,
      gallery:  galRes.rows,
    });
  } catch (err) {
    logger.error('[helperProfile] GET /me error', { err: err.message });
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

// ── PUT /api/helper-profile/slug ──────────────────────────────────────────────
// Claim or change the helper's vanity profile slug (e.g. /h/mike-plumber).
router.put('/slug', helperOnly, generalLimiter, require('../controllers/profileSlugController').setHelperSlug);

// ── PUT /api/helper-profile/core ──────────────────────────────────────────────
// Presence semantics (item 17): present fields set/clear, absent preserve.
// Validation + currency/country in utils/helperProfileCore.
router.put('/core', helperOnly, generalLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const body = req.body || {};
    const { rows: [existing] } = await pool.query(
      `SELECT profile_headline, bio_long, bio_short, hourly_rate_min, hourly_rate_max,
              rate_preference, flat_rate_available, contact_for_pricing,
              service_city, service_state, service_zip, service_radius_miles,
              service_country, currency_code, service_lat, service_lng,
              is_available_now, is_available_now_updated_at, ai_knowledge,
              booking_buffer_minutes, is_licensed, is_insured,
              license_details, insurance_details
         FROM helper_profiles WHERE user_id = $1`, [uid]);
    const { value: v, errors } = mergeHelperCore(existing || {}, body);
    if (errors.length) return res.status(400).json({ error: errors[0], errors });

    let safeAiKnowledge = existing?.ai_knowledge ?? null;
    if (Object.prototype.hasOwnProperty.call(body, 'ai_knowledge')) {
      const str = body.ai_knowledge == null ? '' : String(body.ai_knowledge);
      if (str.length > 8000) return res.status(400).json({ error: 'ai_knowledge must be 8000 characters or less' });
      safeAiKnowledge = str.trim() || null;
    }
    const safeBufferMinutes = parseBufferMinutes(body.booking_buffer_minutes);
    if (safeBufferMinutes === null) {
      return res.status(400).json({ error: 'booking_buffer_minutes must be an integer between 0 and 240' });
    }
    const safeLicenseDetails = safeDetailList(body.license_details);
    const safeInsuranceDetails = safeDetailList(body.insurance_details);
    if (safeLicenseDetails === null || safeInsuranceDetails === null) {
      return res.status(400).json({ error: 'license_details and insurance_details must be arrays of at most 20 entries with a name (max 100 chars)' });
    }
    const licenseDetails = safeLicenseDetails === undefined ? (existing?.license_details ?? null) : safeLicenseDetails;
    const insuranceDetails = safeInsuranceDetails === undefined ? (existing?.insurance_details ?? null) : safeInsuranceDetails;

    // Item 5: geocode the service area on save (best-effort, never blocks).
    // Coordinates only from the geo provider; no invented pin/radius.
    let lat = existing?.service_lat ?? null;
    let lng = existing?.service_lng ?? null;
    const placeChanged = ['service_city','service_state','service_zip','service_country']
      .some((k) => Object.prototype.hasOwnProperty.call(body, k));
    if (v.service_city && (placeChanged || lat == null)) {
      try {
        const q = [v.service_city, v.service_state, v.service_zip, v.service_country].filter(Boolean).join(', ');
        const places = await geoProvider.suggest(q);
        const hit = Array.isArray(places) ? places.find((pl) => pl.lat != null && pl.lng != null) : null;
        if (hit) { lat = hit.lat; lng = hit.lng; }
        else if (placeChanged) { lat = null; lng = null; }
      } catch { /* keep prior coords on provider failure */ }
    }
    if (!v.service_city) { lat = null; lng = null; }

    const availChanged = !!v.is_available_now !== !!existing?.is_available_now;
    await pool.query(
      `INSERT INTO helper_profiles (user_id, profile_headline, bio_long, bio_short,
          hourly_rate_min, hourly_rate_max, rate_preference, flat_rate_available, contact_for_pricing,
          service_city, service_state, service_zip, service_radius_miles, service_country, currency_code,
          service_lat, service_lng, is_available_now, is_available_now_updated_at,
          ai_knowledge, booking_buffer_minutes, is_licensed, is_insured, license_details, insurance_details)
       VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,FALSE),COALESCE($9,FALSE),$10,$11,$12,$13,$14,$15,$16,$17,COALESCE($18,FALSE),NOW(),$19,COALESCE($20,0),COALESCE($21,FALSE),COALESCE($22,FALSE),$23,$24)
       ON CONFLICT (user_id) DO UPDATE SET
         profile_headline=$2, bio_long=$3, bio_short=$4, hourly_rate_min=$5, hourly_rate_max=$6,
         rate_preference=$7, flat_rate_available=COALESCE($8,FALSE), contact_for_pricing=COALESCE($9,FALSE),
         service_city=$10, service_state=$11, service_zip=$12, service_radius_miles=$13,
         service_country=$14, currency_code=$15, service_lat=$16, service_lng=$17,
         is_available_now=COALESCE($18,FALSE),
         is_available_now_updated_at=CASE WHEN $25::boolean THEN NOW() ELSE helper_profiles.is_available_now_updated_at END,
         ai_knowledge=$19, booking_buffer_minutes=COALESCE($20,0),
         is_licensed=COALESCE($21,FALSE), is_insured=COALESCE($22,FALSE),
         license_details=$23, insurance_details=$24, updated_at=NOW()`,
      [uid, v.profile_headline ?? null, v.bio_long ?? null, v.bio_short ?? null,
       v.hourly_rate_min ?? null, v.hourly_rate_max ?? null, v.rate_preference ?? null,
       v.flat_rate_available ?? null, v.contact_for_pricing ?? null,
       v.service_city ?? null, v.service_state ?? null, v.service_zip ?? null,
       v.service_radius_miles ?? null, v.service_country ?? null, v.currency_code ?? null,
       lat, lng, v.is_available_now ?? null, safeAiKnowledge,
       safeBufferMinutes === undefined ? (existing?.booking_buffer_minutes ?? null) : safeBufferMinutes,
       v.is_licensed ?? null, v.is_insured ?? null, licenseDetails, insuranceDetails, availChanged],
    );

    pool.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_primary = TRUE AND is_active = TRUE LIMIT 1`,
      [uid]
    ).then(r => invalidateHelperContext(uid, r.rows[0]?.id))
     .catch(() => invalidateHelperContext(uid));

    if (body.availability_json) {
      try {
        const windows = availabilityService.templateWindowsFromJson(body.availability_json);
        if (windows.length > 0) await availabilityService.replaceTemplate(uid, windows);
      } catch (e) {
        logger.warn('[helperProfile] availability_json bridge sync failed', { err: e.message });
      }
    }
    res.json({ ok: true, currency_code: v.currency_code ?? null, service_country: v.service_country ?? null, geocoded: lat != null });
  } catch (err) {
    logger.error('[helperProfile] PUT /core error', { err: err.message });
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// ── PUT /api/helper-profile/visibility ────────────────────────────────────────
// Update section visibility toggles: show_services, show_faqs, show_policies, show_gallery, show_hours.
router.put('/visibility', helperOnly, generalLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { show_services, show_faqs, show_policies, show_gallery, show_hours, show_reviews } = req.body;

    await pool.query(
      // Audit fix: show_* columns are BOOLEAN NOT NULL DEFAULT true (migration 077).
      // Omitted toggles pass null so COALESCE preserves the existing value on
      // UPDATE, while the VALUES clause falls back to TRUE on INSERT (same bug
      // class as the /core boolean fix).
      `INSERT INTO helper_profiles (user_id, show_services, show_faqs, show_policies, show_gallery, show_hours, show_reviews)
       VALUES ($1, COALESCE($2, TRUE), COALESCE($3, TRUE), COALESCE($4, TRUE), COALESCE($5, TRUE), COALESCE($6, TRUE), COALESCE($7, TRUE))
       ON CONFLICT (user_id) DO UPDATE SET
         show_services = COALESCE($2, helper_profiles.show_services),
         show_faqs     = COALESCE($3, helper_profiles.show_faqs),
         show_policies = COALESCE($4, helper_profiles.show_policies),
         show_gallery  = COALESCE($5, helper_profiles.show_gallery),
         show_hours    = COALESCE($6, helper_profiles.show_hours),
         show_reviews  = COALESCE($7, helper_profiles.show_reviews),
         updated_at    = NOW()`,
      [
        uid,
        show_services != null ? !!show_services : null,
        show_faqs != null ? !!show_faqs : null,
        show_policies != null ? !!show_policies : null,
        show_gallery != null ? !!show_gallery : null,
        show_hours != null ? !!show_hours : null,
        show_reviews != null ? !!show_reviews : null,
      ],
    );

    // Invalidate cache on visibility change
    pool.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_primary = TRUE AND is_active = TRUE LIMIT 1`,
      [uid]
    ).then(r => invalidateHelperContext(uid, r.rows[0]?.id))
     .catch(() => invalidateHelperContext(uid));

    res.json({ ok: true });
  } catch (err) {
    logger.error('[helperProfile] PUT /visibility error', { err: err.message });
    res.status(500).json({ error: 'Failed to update visibility settings' });
  }
});

// ── PATCH /api/helper-profile/listing ─────────────────────────────────────────
// Toggle the caller's own directory listing (draft/publish). Body: { is_listed: boolean }.
// Review P1-209: one listing toggle. This route is kept for existing clients
// but delegates to the same implementation as PUT /api/helpers/me/listing
// (which also fans out saved-search alerts when a profile goes live).
router.patch('/listing', helperOnly, generalLimiter, requireListingEligible, (req, res, next) => {
  const { toggleListing } = require('../controllers/helpersController');
  const json = res.json.bind(res);
  res.json = (body) => json({ ok: body?.success === true, ...body });
  return toggleListing(req, res, next);
});

// ── PUT /api/helper-profile/photo ─────────────────────────────────────────────
// Update avatar or cover photo URL (storage handled client-side via existing upload flow).
router.put('/photo', helperOnly, generalLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { profile_photo_url, cover_photo_url } = req.body;

    if (!profile_photo_url && !cover_photo_url) {
      return res.status(400).json({ error: 'profile_photo_url or cover_photo_url required' });
    }

    // PS-5: https + storage/CDN host allowlist (utils/mediaUrlValidation),
    // shared with the business logo/cover/gallery endpoints.
    const validProfileUrl = validateMediaUrl(profile_photo_url, 'profile_photo_url');
    const validCoverUrl = validateMediaUrl(cover_photo_url, 'cover_photo_url');

    // Review P3-6-F03: read the current photo URLs before the upsert so any
    // replaced object can be queued for deletion instead of orphaned.
    let existingPhotos = null;
    try {
      const { rows } = await pool.query(
        `SELECT profile_photo_url, cover_photo_url, cover_image_url
           FROM helper_profiles WHERE user_id = $1`,
        [uid]
      );
      existingPhotos = rows[0] || null;
    } catch (readErr) {
      logger.warn('[helperProfile] PUT /photo could not read existing photo URLs', { err: readErr.message });
    }

    await pool.query(
      `INSERT INTO helper_profiles (user_id, profile_photo_url, cover_photo_url, cover_image_url)
       VALUES ($1, $2, $3, $3)
       ON CONFLICT (user_id) DO UPDATE SET
         profile_photo_url = COALESCE($2, helper_profiles.profile_photo_url),
         cover_photo_url   = COALESCE($3, helper_profiles.cover_photo_url),
         cover_image_url   = COALESCE($3, helper_profiles.cover_image_url),
         updated_at        = NOW()`,
      [uid, validProfileUrl, validCoverUrl],
    );

    // Keep users table in sync for avatar
    if (validProfileUrl) {
      await pool.query(
        'UPDATE users SET profile_photo_url = $1 WHERE id = $2',
        [validProfileUrl, uid],
      );
    }

    // Queue any replaced photo objects for deletion (grace period + a
    // still-referenced check run by the storage cleanup worker).
    if (existingPhotos) {
      if (validProfileUrl && existingPhotos.profile_photo_url && existingPhotos.profile_photo_url !== validProfileUrl) {
        await enqueueStorageDeletion(existingPhotos.profile_photo_url, 'helper_photo_replaced');
      }
      if (validCoverUrl) {
        for (const oldUrl of [existingPhotos.cover_photo_url, existingPhotos.cover_image_url]) {
          if (oldUrl && oldUrl !== validCoverUrl) {
            await enqueueStorageDeletion(oldUrl, 'helper_cover_replaced');
          }
        }
      }
    }

    // Invalidate cache on photo change
    pool.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_primary = TRUE AND is_active = TRUE LIMIT 1`,
      [uid]
    ).then(r => invalidateHelperContext(uid, r.rows[0]?.id))
     .catch(() => invalidateHelperContext(uid));

    res.json({ ok: true });
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    logger.error('[helperProfile] PUT /photo error', { err: err.message });
    res.status(500).json({ error: 'Failed to update photo' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// SERVICES
// ─────────────────────────────────────────────────────────────────────────────

router.get('/services', helperOnly, async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT * FROM helper_services WHERE user_id=$1 ORDER BY sort_order,id', [req.user.id]
    );
    res.json(rows);
  } catch (err) {
    logger.error('[helperProfile] GET /services', { err: err.message });
    res.status(500).json({ error: 'Failed to fetch services' });
  }
});

router.post('/services', helperOnly, generalLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { name, description, price, price_unit, duration, popular, category, sort_order } = req.body;
    const svcErrors = validateServiceInput(req.body || {});
    if (svcErrors.length) return res.status(400).json({ error: svcErrors[0], errors: svcErrors });

    const VALID_UNITS = ['flat','hour','starting_at','quote'];
    const unit = VALID_UNITS.includes(price_unit) ? price_unit : 'flat';

    const { rows: [svc] } = await pool.query(
      `INSERT INTO helper_services (user_id, name, description, price, price_unit, duration, popular, category, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [uid, String(name).trim(), description?.trim()||null, price==null||price==='' ? null : Number(price), unit, duration||null, !!popular, category?.trim()||null, sort_order||0],
    );

    // Invalidate cache on service creation
    pool.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_primary = TRUE AND is_active = TRUE LIMIT 1`,
      [uid]
    ).then(r => invalidateHelperContext(uid, r.rows[0]?.id))
     .catch(() => invalidateHelperContext(uid));

    res.status(201).json(svc);
  } catch (err) {
    logger.error('[helperProfile] POST /services', { err: err.message });
    res.status(500).json({ error: 'Failed to add service' });
  }
});

router.put('/services/:id', helperOnly, generalLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { id } = req.params;
    const body = req.body || {};
    const svcErrors = validateServiceInput(body, { partial: true });
    if (svcErrors.length) return res.status(400).json({ error: svcErrors[0], errors: svcErrors });
    const { rows: [existing] } = await pool.query('SELECT * FROM helper_services WHERE id=$1 AND user_id=$2', [id, uid]);
    if (!existing) return res.status(404).json({ error: 'Service not found' });
    const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
    const VALID_UNITS = ['flat','hour','starting_at','quote'];
    const v = {
      name: has('name') ? String(body.name).trim() : existing.name,
      description: has('description') ? (body.description?.trim() || null) : existing.description,
      price: has('price') ? (body.price == null || body.price === '' ? null : Number(body.price)) : existing.price,
      price_unit: has('price_unit') && VALID_UNITS.includes(body.price_unit) ? body.price_unit : existing.price_unit,
      duration: has('duration') ? (body.duration || null) : existing.duration,
      popular: has('popular') ? !!body.popular : existing.popular,
      category: has('category') ? (body.category?.trim() || null) : existing.category,
      sort_order: has('sort_order') ? (parseInt(body.sort_order) || 0) : existing.sort_order,
      is_active: has('is_active') ? !!body.is_active : existing.is_active,
    };
    const { rows: [svc] } = await pool.query(
      `UPDATE helper_services SET name=$1, description=$2, price=$3, price_unit=$4,
         duration=$5, popular=$6, category=$7, sort_order=$8, is_active=$9, updated_at=NOW()
       WHERE id=$10 AND user_id=$11 RETURNING *`,
      [v.name, v.description, v.price, v.price_unit, v.duration, v.popular, v.category, v.sort_order, v.is_active, id, uid],
    );
    pool.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_primary = TRUE AND is_active = TRUE LIMIT 1`,
      [uid]
    ).then(r => invalidateHelperContext(uid, r.rows[0]?.id))
     .catch(() => invalidateHelperContext(uid));
    res.json(svc);
  } catch (err) {
    logger.error('[helperProfile] PUT /services/:id', { err: err.message });
    res.status(500).json({ error: 'Failed to update service' });
  }
});

router.delete('/services/:id', helperOnly, async (req, res) => {
  try {
    const uid = req.user.id;
    const { rows: [r] } = await pool.query(
      'DELETE FROM helper_services WHERE id=$1 AND user_id=$2 RETURNING id', [req.params.id, uid]
    );
    if (!r) return res.status(404).json({ error: 'Not found' });

    // Invalidate cache on service deletion
    pool.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_primary = TRUE AND is_active = TRUE LIMIT 1`,
      [uid]
    ).then(res => invalidateHelperContext(uid, res.rows[0]?.id))
     .catch(() => invalidateHelperContext(uid));

    res.json({ ok: true });
  } catch (err) {
    logger.error('[helperProfile] DELETE /services/:id', { err: err.message });
    res.status(500).json({ error: 'Failed to delete service' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Skills (item 156)
// The helper_skills table existed with no server write path outside
// migrations/tests: discovery matched on skills the helper could never set.
// These routes give the helper a builder: pick an active category, name the
// skill, optionally record years of experience. The public profile already
// renders helper_skills rows (helpersController), so a saved skill is
// visible there without further work.
// ─────────────────────────────────────────────────────────────────────────────

router.get('/skills/categories', helperOnly, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, slug FROM categories WHERE is_active = TRUE ORDER BY sort_order, name`
    );
    res.json(rows);
  } catch (err) {
    logger.error('[helperProfile] GET /skills/categories', { err: err.message });
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});

router.get('/skills', helperOnly, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT hs.id, hs.category_id, c.name AS category_name, c.slug AS category_slug,
              hs.skill_name, hs.years_exp, hs.created_at
         FROM helper_skills hs
         JOIN categories c ON c.id = hs.category_id
        WHERE hs.user_id = $1
        ORDER BY c.sort_order, c.name, hs.skill_name`,
      [req.user.id]
    );
    res.json(rows);
  } catch (err) {
    logger.error('[helperProfile] GET /skills', { err: err.message });
    res.status(500).json({ error: 'Failed to fetch skills' });
  }
});

router.post('/skills', helperOnly, generalLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { category_id, skill_name, years_exp } = req.body;
    const categoryId = parseInt(category_id, 10);
    const name = typeof skill_name === 'string' ? skill_name.trim() : '';
    if (!Number.isInteger(categoryId) || !name || name.length > 100) {
      return res.status(400).json({ error: 'category_id and skill_name (max 100 chars) are required' });
    }
    const years = years_exp == null || years_exp === '' ? null : parseInt(years_exp, 10);
    if (years !== null && (!Number.isInteger(years) || years < 0 || years > 60)) {
      return res.status(400).json({ error: 'years_exp must be an integer between 0 and 60' });
    }
    const { rows: [cat] } = await pool.query(
      'SELECT id FROM categories WHERE id = $1 AND is_active = TRUE', [categoryId]
    );
    if (!cat) return res.status(400).json({ error: 'Unknown category' });
    try {
      const { rows: [skill] } = await pool.query(
        `INSERT INTO helper_skills (user_id, category_id, skill_name, years_exp)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [uid, categoryId, name, years]
      );
      res.status(201).json(skill);
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'Skill already added', code: 'skill_duplicate' });
      }
      throw err;
    }
  } catch (err) {
    logger.error('[helperProfile] POST /skills', { err: err.message });
    res.status(500).json({ error: 'Failed to add skill' });
  }
});

router.delete('/skills/:id', helperOnly, async (req, res) => {
  try {
    const { rows: [r] } = await pool.query(
      'DELETE FROM helper_skills WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.user.id]
    );
    if (!r) return res.status(404).json({ error: 'Skill not found' });
    res.json({ ok: true });
  } catch (err) {
    logger.error('[helperProfile] DELETE /skills/:id', { err: err.message });
    res.status(500).json({ error: 'Failed to delete skill' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// FAQs
// ─────────────────────────────────────────────────────────────────────────────

router.get('/faqs', helperOnly, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM helper_faqs WHERE user_id=$1 ORDER BY sort_order,id', [req.user.id]);
    res.json(rows);
  } catch (err) {
    logger.error('[helperProfile] GET /faqs', { err: err.message });
    res.status(500).json({ error: 'Failed to fetch FAQs' });
  }
});

router.post('/faqs', helperOnly, generalLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { question, answer, sort_order } = req.body;
    if (!question || !answer) return res.status(400).json({ error: 'question and answer required' });
    const { rows: [faq] } = await pool.query(
      'INSERT INTO helper_faqs (user_id, question, answer, sort_order) VALUES ($1,$2,$3,$4) RETURNING *',
      [uid, question, answer, sort_order||0],
    );

    // Invalidate cache on FAQ creation
    pool.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_primary = TRUE AND is_active = TRUE LIMIT 1`,
      [uid]
    ).then(r => invalidateHelperContext(uid, r.rows[0]?.id))
     .catch(() => invalidateHelperContext(uid));

    res.status(201).json(faq);
  } catch (err) {
    logger.error('[helperProfile] POST /faqs', { err: err.message });
    res.status(500).json({ error: 'Failed to add FAQ' });
  }
});

router.put('/faqs/:id', helperOnly, generalLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { question, answer, sort_order } = req.body;
    const { rows: [f] } = await pool.query(
      `UPDATE helper_faqs SET
         question   = COALESCE($1, question),
         answer     = COALESCE($2, answer),
         sort_order = COALESCE($3, sort_order),
         updated_at = NOW()
       WHERE id=$4 AND user_id=$5 RETURNING *`,
      [question||null, answer||null, sort_order!=null?parseInt(sort_order):null, req.params.id, uid],
    );
    if (!f) return res.status(404).json({ error: 'Not found' });

    // Invalidate cache on FAQ update
    pool.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_primary = TRUE AND is_active = TRUE LIMIT 1`,
      [uid]
    ).then(r => invalidateHelperContext(uid, r.rows[0]?.id))
     .catch(() => invalidateHelperContext(uid));

    res.json(f);
  } catch (err) {
    logger.error('[helperProfile] PUT /faqs/:id', { err: err.message });
    res.status(500).json({ error: 'Failed to update FAQ' });
  }
});

router.delete('/faqs/:id', helperOnly, async (req, res) => {
  try {
    const uid = req.user.id;
    const { rows: [r] } = await pool.query('DELETE FROM helper_faqs WHERE id=$1 AND user_id=$2 RETURNING id', [req.params.id, uid]);
    if (!r) return res.status(404).json({ error: 'Not found' });

    // Invalidate cache on FAQ deletion
    pool.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_primary = TRUE AND is_active = TRUE LIMIT 1`,
      [uid]
    ).then(r => invalidateHelperContext(uid, r.rows[0]?.id))
     .catch(() => invalidateHelperContext(uid));

    res.json({ ok: true });
  } catch (err) {
    logger.error('[helperProfile] DELETE /faqs/:id', { err: err.message });
    res.status(500).json({ error: 'Failed to delete FAQ' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POLICIES
// ─────────────────────────────────────────────────────────────────────────────

router.get('/policies', helperOnly, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM helper_policies WHERE user_id=$1 ORDER BY sort_order,id', [req.user.id]);
    res.json(rows);
  } catch (err) {
    logger.error('[helperProfile] GET /policies', { err: err.message });
    res.status(500).json({ error: 'Failed to fetch policies' });
  }
});

router.post('/policies', helperOnly, generalLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { title, content, icon, sort_order } = req.body;
    if (!title || !content) return res.status(400).json({ error: 'title and content required' });
    const { rows: [pol] } = await pool.query(
      'INSERT INTO helper_policies (user_id, title, content, icon, sort_order) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [uid, title, content, icon||'file-text', sort_order||0],
    );

    // Invalidate cache on policy creation
    pool.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_primary = TRUE AND is_active = TRUE LIMIT 1`,
      [uid]
    ).then(r => invalidateHelperContext(uid, r.rows[0]?.id))
     .catch(() => invalidateHelperContext(uid));

    res.status(201).json(pol);
  } catch (err) {
    logger.error('[helperProfile] POST /policies', { err: err.message });
    res.status(500).json({ error: 'Failed to add policy' });
  }
});

router.put('/policies/:id', helperOnly, generalLimiter, async (req, res) => {
  try {
    const uid = req.user.id;
    const { title, content, icon, sort_order } = req.body;
    const { rows: [p] } = await pool.query(
      `UPDATE helper_policies SET
         title      = COALESCE($1, title),
         content    = COALESCE($2, content),
         icon       = COALESCE($3, icon),
         sort_order = COALESCE($4, sort_order),
         updated_at = NOW()
       WHERE id=$5 AND user_id=$6 RETURNING *`,
      [title||null, content||null, icon||null, sort_order!=null?parseInt(sort_order):null, req.params.id, uid],
    );
    if (!p) return res.status(404).json({ error: 'Not found' });

    // Invalidate cache on policy update
    pool.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_primary = TRUE AND is_active = TRUE LIMIT 1`,
      [uid]
    ).then(r => invalidateHelperContext(uid, r.rows[0]?.id))
     .catch(() => invalidateHelperContext(uid));

    res.json(p);
  } catch (err) {
    logger.error('[helperProfile] PUT /policies/:id', { err: err.message });
    res.status(500).json({ error: 'Failed to update policy' });
  }
});

router.delete('/policies/:id', helperOnly, async (req, res) => {
  try {
    const uid = req.user.id;
    const { rows: [r] } = await pool.query('DELETE FROM helper_policies WHERE id=$1 AND user_id=$2 RETURNING id', [req.params.id, uid]);
    if (!r) return res.status(404).json({ error: 'Not found' });

    // Invalidate cache on policy deletion
    pool.query(
      `SELECT id FROM businesses WHERE user_id = $1 AND is_primary = TRUE AND is_active = TRUE LIMIT 1`,
      [uid]
    ).then(r => invalidateHelperContext(uid, r.rows[0]?.id))
     .catch(() => invalidateHelperContext(uid));

    res.json({ ok: true });
  } catch (err) {
    logger.error('[helperProfile] DELETE /policies/:id', { err: err.message });
    res.status(500).json({ error: 'Failed to delete policy' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GALLERY
// ─────────────────────────────────────────────────────────────────────────────

router.get('/gallery', helperOnly, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM helper_gallery WHERE user_id=$1 ORDER BY sort_order,id', [req.user.id]);
    res.json(rows);
  } catch (err) {
    logger.error('[helperProfile] GET /gallery', { err: err.message });
    res.status(500).json({ error: 'Failed to fetch gallery' });
  }
});

router.post('/gallery', helperOnly, generalLimiter, async (req, res) => {
  try {
    const { url } = req.body || {};
    if (!url) return res.status(400).json({ error: 'url required' });
    const gallery = validateGalleryInput(req.body || {});
    if (Object.keys(gallery.errors).length) {
      return res.status(400).json({ error: 'Validation failed', code: 'validation_failed', fields: gallery.errors });
    }
    // P3-6-F11: same https + storage/CDN host allowlist as profile/cover
    // photos; never store an arbitrary unverified URL.
    const validUrl = validateMediaUrl(url, 'gallery image URL');
    // Cap is enforced inside the insert so concurrent adds cannot race
    // past it (D-2366).
    const { rows: [img] } = await pool.query(
      `INSERT INTO helper_gallery (user_id, url, caption, sort_order)
       SELECT $1,$2,$3,$4
        WHERE (SELECT COUNT(*) FROM helper_gallery WHERE user_id=$1) < $5
       RETURNING *`,
      [req.user.id, validUrl, gallery.value.caption, gallery.value.sort_order, GALLERY_MAX_PHOTOS],
    );
    if (!img) return res.status(409).json({ error: `Gallery is full (max ${GALLERY_MAX_PHOTOS} photos)`, code: 'gallery_full' });
    res.status(201).json(img);
  } catch (err) {
    if (err.statusCode && err.statusCode < 500) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    logger.error('[helperProfile] POST /gallery', { err: err.message });
    res.status(500).json({ error: 'Failed to add image' });
  }
});

// Item 3: real gallery upload reusing the cover storage pipeline.
router.post('/gallery/upload', helperOnly, generalLimiter, coverUpload.single('image'), validateFileUpload, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No image file provided' });
    if (!['image/jpeg','image/png','image/webp'].includes(req.file.mimetype)) {
      return res.status(400).json({ error: 'Only JPEG, PNG, and WebP images are allowed' });
    }
    const gallery = validateGalleryInput(req.body || {});
    if (Object.keys(gallery.errors).length) {
      return res.status(400).json({ error: 'Validation failed', code: 'validation_failed', fields: gallery.errors });
    }
    const { rows: [countRow] } = await pool.query(
      'SELECT COUNT(*)::int AS count FROM helper_gallery WHERE user_id=$1', [req.user.id]);
    if (countRow.count >= GALLERY_MAX_PHOTOS) {
      return res.status(409).json({ error: `Gallery is full (max ${GALLERY_MAX_PHOTOS} photos)`, code: 'gallery_full' });
    }
    const key = await uploadFile(req.file.buffer, 'helper-gallery', req.file.originalname, req.file.mimetype);
    const url = key ? getPublicUrl(key) : null;
    if (!url) return res.status(503).json({ error: 'Image storage is unavailable. Please try again later.' });
    const { rows: [img] } = await pool.query(
      `INSERT INTO helper_gallery (user_id, url, caption, sort_order)
       SELECT $1,$2,$3,$4
        WHERE (SELECT COUNT(*) FROM helper_gallery WHERE user_id=$1) < $5
       RETURNING *`,
      [req.user.id, url, gallery.value.caption, gallery.value.sort_order, GALLERY_MAX_PHOTOS],
    );
    if (!img) {
      await enqueueStorageDeletion(url, 'helper_gallery_full').catch(() => {});
      return res.status(409).json({ error: `Gallery is full (max ${GALLERY_MAX_PHOTOS} photos)`, code: 'gallery_full' });
    }
    res.status(201).json(img);
  } catch (err) {
    logger.error('[helperProfile] POST /gallery/upload', { err: err.message });
    res.status(500).json({ error: 'Failed to upload image' });
  }
});

router.delete('/gallery/:id', helperOnly, async (req, res) => {
  try {
    const { rows: [r] } = await pool.query('DELETE FROM helper_gallery WHERE id=$1 AND user_id=$2 RETURNING id', [req.params.id, req.user.id]);
    if (!r) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) {
    logger.error('[helperProfile] DELETE /gallery/:id', { err: err.message });
    res.status(500).json({ error: 'Failed to delete image' });
  }
});

// ── Cover image (multipart upload to storage; keeps cover_image_url + cover_photo_url in sync)
router.put('/cover-image', helperOnly, coverUpload.single('image'), validateFileUpload, helperProfileImageController.uploadCoverImage);
router.delete('/cover-image', helperOnly, helperProfileImageController.deleteCoverImage);

// ─────────────────────────────────────────────────────────────────────────────
// WEEKLY AVAILABILITY TEMPLATE (migration 168)
// ─────────────────────────────────────────────────────────────────────────────
const helperAvailabilityCtrl = require('../controllers/helperAvailabilityController');

router.get('/availability/template',
  helperOnly, helperAvailabilityCtrl.getTemplate);

router.put('/availability/template',
  helperOnly, generalLimiter, helperAvailabilityCtrl.setTemplate);

router.get('/availability/overrides',
  helperOnly, helperAvailabilityCtrl.getOverrides);

router.post('/availability/overrides',
  helperOnly, generalLimiter, helperAvailabilityCtrl.createOverride);

router.delete('/availability/overrides/:id',
  helperOnly, generalLimiter, helperAvailabilityCtrl.deleteOverride);

// ── QR Code (public — no auth required) ──────────────────────────────────────
// GET /api/helper-profile/:helperId/qr-code?size=small&format=dataurl
router.get('/:helperId/qr-code', helperProfileImageController.generateQRCode);
// GET /api/helper-profile/:helperId/qr-code/multi-size
router.get('/:helperId/qr-code/multi-size', helperProfileImageController.generateMultiSizeQRCode);

module.exports = router;

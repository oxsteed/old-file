'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
const FLAG_CONTACTS = [{ alias: 'u', prefix: 'flagger', fields: { email: 'flagged_by_email' }, deleted: 'null' }, { alias: 'd', prefix: 'decider', fields: { email: 'decided_by_email' }, deleted: 'null' }];


/**
 * controllers/restaurantMediaController.js
 *
 * Restaurant Media tab — a TikTok-style community video feed per restaurant.
 *
 * Mirrors the Learn guide-video precedent: link-only YouTube/Vimeo videos
 * (no file uploads), user flags with one open flag per user per video, and
 * admin review behind the moderate_content grant. Machine error codes
 * throughout; no locale strings (the client maps codes to copy).
 *
 * Routes (server/routes/restaurants.js, mounted at /api/restaurants):
 *   GET    /:restaurantId/media                  public, paginated
 *   POST   /:restaurantId/media                  auth, 10/day per user
 *   POST   /:restaurantId/media/:mediaId/like    auth, toggles
 *   DELETE /:restaurantId/media/:mediaId         poster | owner | admin
 *   POST   /:restaurantId/media/:mediaId/flags   auth, rate-limited
 *
 * Admin routes (server/routes/adminRestaurantMedia.js, /api/admin/restaurant-media):
 *   GET  /flags                   ?status=open|resolved|dismissed
 *   POST /flags/:flagId/review    { action: 'dismiss' | 'remove' }
 */

const rateLimit = require('express-rate-limit');
const pool = require('../db');
const AppError = require('../utils/appError');
const multer = require('multer');
const sharp = require('sharp');
const { fileTypeFromBuffer } = require('file-type');
const fileScanService = require('../services/fileScanService');
const { getSignedDownloadUrl } = require('../utils/storage');
const mediaUploadIntent=require('../services/restaurantMediaUploadIntent');
const { stripExif } = require('../utils/stripExif');
// Canonical grant predicate (audit item 7): direct grants PLUS delegation
// grants with grantor-standing verification.
const { hasGlobalGrant } = require('../middleware/adminAuth');
// Dec 2 audit batch (A8): restaurant video links need the same fresh
// Didit identity as Media video uploads.
const { checkDidit } = require('./mediaAssetController');

const MAX_IMAGE_PIXELS = 40_000_000;

// ── Rate limiters ────────────────────────────────────────────────────────────
// Route-local Redis store option, mirroring server/routes/learn.js. Falls back
// to in-memory when Redis is unavailable. Exported so routes/*.js can use them
// and so tests can exercise the real bucket configuration.

// eslint-disable-next-line import/no-extraneous-dependencies
const redisClient = require('../utils/redis');
let RedisStore = null;
if (redisClient) {
  try {
    RedisStore = require('rate-limit-redis').default;
  } catch { /* in-memory fallback */ }
}
function createMediaStoreOption(prefix) {
  if (redisClient && RedisStore) {
    return { store: new RedisStore({ sendCommand: (...args) => redisClient.call(...args), prefix }) };
  }
  return {};
}

// POST /:restaurantId/media — 10 posts per 24h per account.
const mediaSubmitLimiter = rateLimit({
  ...createMediaStoreOption('rl:restaurant_media_submit:'),
  windowMs: 24 * 60 * 60 * 1000, // 24 hours
  max: 10,
  keyGenerator: (req) => (req.user ? `u:${req.user.id}` : req.ip),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many media posts. Please try again tomorrow.', code: 'media_rate_limited' },
});

// POST /:restaurantId/media/:mediaId/flags — mirrors Learn's videoFlagLimiter.
const mediaFlagLimiter = rateLimit({
  ...createMediaStoreOption('rl:restaurant_media_flag:'),
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 30,
  keyGenerator: (req) => (req.user ? `u:${req.user.id}` : req.ip),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many flags. Please try again later.', code: 'media_flag_rate_limited' },
});

// ── URL validation ───────────────────────────────────────────────────────────
// Accept exactly the shapes the client renders via toEmbedUrl
// (client/src/pages/LearnModePage.jsx): YouTube watch/shorts/embed/live +
// youtu.be, and Vimeo numeric ids. Anything else → media_invalid_url.

const MEDIA_URL_MAX_LEN = 500;
const MEDIA_HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be',
  'vimeo.com', 'www.vimeo.com', 'player.vimeo.com',
]);

const YOUTUBE_ID_RE = /(?:youtube\.com\/(?:watch\?[^#\s]*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;
const VIMEO_ID_RE = /vimeo\.com\/(?:video\/)?(\d+)/;

function parseMediaVideoUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, MEDIA_URL_MAX_LEN);
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (!MEDIA_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  const yt = trimmed.match(YOUTUBE_ID_RE);
  if (yt) {
    parsed.protocol = 'https:';
    return { url: parsed.toString(), provider: 'youtube', externalVideoId: yt[1] };
  }
  const vi = trimmed.match(VIMEO_ID_RE);
  if (vi) {
    parsed.protocol = 'https:';
    return { url: parsed.toString(), provider: 'vimeo', externalVideoId: vi[1] };
  }
  return null;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const { isRestaurantOwner } = require('../services/scopeModel');

function parsePositiveInt(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// Whether the viewer may moderate this restaurant's media (remove videos).
// Mirrors the DELETE permission logic: restaurant owner, super-admin, or an
// admin holding the moderate_content grant.
async function viewerCanModerateRestaurant(userId, restaurantId, req) {
  if (!userId) return false;
  // Shared owner predicate (scope model): businesses.user_id or owner_user_id.
  if (await isRestaurantOwner(userId, restaurantId)) return true;
  if (req.isSuperAdmin) return true;
  if (req.isAdmin) return userCanModerateContent(userId);
  return false;
}

// Public visibility predicate, mirroring foodController.getRestaurant: the
// feed is only readable on restaurants the public page can render.
async function getPublicRestaurant(restaurantId) {
  const { rows } = await pool.query(
    `SELECT fr.id, fr.business_id, fr.owner_user_id, b.business_name
       FROM food_restaurants fr
       JOIN businesses b ON b.id = fr.business_id
       JOIN users owner ON owner.id = b.user_id
      WHERE fr.id = $1
        AND fr.status IN ('active', 'paused')
        AND fr.discovery_status = 'visible'
        AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
        AND b.is_active = TRUE
        AND b.is_listed = TRUE
        AND COALESCE(b.setup_status, 'active') IN ('active', 'paused')
        AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
        AND b.deleted_at IS NULL
        AND owner.deleted_at IS NULL
        AND owner.is_active = TRUE
        AND owner.email_verified = TRUE
        AND owner.onboarding_completed = TRUE`,
    [restaurantId]
  );
  return rows[0] || null;
}

// Inline moderate_content grant check for routes that run under the regular
// customer `authenticate` middleware (so requirePermission is not available).
// Super-admins always pass (callers check req.isSuperAdmin first).
// Delegates to the canonical hasGlobalGrant: the former local query omitted
// grantor standing, so a demoted grantor's delegation still authorized
// moderation. The shared predicate verifies grantor is_active, deleted_at,
// and admin/super_admin role.
async function userCanModerateContent(userId) {
  return hasGlobalGrant(userId, 'moderate_content');
}

// ── GET /api/restaurants/:restaurantId/media ──────────────────────────────────

exports.listRestaurantMedia = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }
    const restaurant = await getPublicRestaurant(restaurantId);
    if (!restaurant) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }

    const page = Math.max(1, parsePositiveInt(req.query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, parsePositiveInt(req.query.pageSize) || 10));
    const offset = (page - 1) * pageSize;
    const viewerId = req.user?.id || null;

    const [{ rows: mediaRows }, { rows: countRows }] = await Promise.all([
      pool.query(
        `SELECT m.id, m.media_type, m.video_url, m.provider, m.external_video_id, m.caption,
                m.created_at, m.storage_key, m.thumbnail_key, m.processing_status, m.renditions,
                m.user_id, u.first_name, u.last_name,
                (SELECT COUNT(*)::int FROM restaurant_media_likes l WHERE l.media_id = m.id) AS like_count,
                EXISTS (SELECT 1 FROM restaurant_media_likes l2
                         WHERE l2.media_id = m.id AND l2.user_id = $2) AS liked_by_me,
                EXISTS (SELECT 1 FROM food_orders fo
                         WHERE fo.restaurant_id = m.restaurant_id
                           AND fo.customer_id = m.user_id
                           AND fo.status = 'completed') AS verified_order,
                -- Dec 2 audit batch (D-1102, A9): whether the owner has
                -- published this submission to OxSteed Media.
                EXISTS (SELECT 1 FROM media_posts p
                         WHERE p.source_restaurant_media_id = m.id
                           AND p.visibility <> 'removed') AS published_to_media
           FROM restaurant_media m
           LEFT JOIN users u ON u.id = m.user_id
          WHERE m.restaurant_id = $1
            AND m.status = 'visible'
            AND m.processing_status = 'ready'
            -- Dec 2 audit batch (B9): fail-closed CSAM predicate, the
            -- restaurant_media mirror of publicPostSql. Videos must carry
            -- a vendor pass ('pass'); photos/links carry the honest
            -- 'not_required'. A 'pending' (unscreened) or 'flagged' row
            -- never lists, even if processing_status somehow reads 'ready'
            -- (worker bug, misordered update, manual edit).
            AND m.csam_status IN ('pass', 'not_required')
          ORDER BY m.created_at DESC
          LIMIT $3 OFFSET $4`,
        [restaurantId, viewerId, pageSize, offset]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS total FROM restaurant_media
          WHERE restaurant_id = $1 AND status = 'visible' AND processing_status = 'ready'
            AND csam_status IN ('pass', 'not_required')`,
        [restaurantId]
      ),
    ]);

    // Tagged dishes: resolve against the live menu. A live, available dish
    // returns live name/price; anything else (unpublished or removed) falls
    // back to the post-time snapshot with available=false. Never crashes.
    let dishesByMedia = new Map();
    const mediaIds = mediaRows.map((m) => m.id);
    if (mediaIds.length) {
      const { rows: dishRows } = await pool.query(
        `SELECT t.media_id, t.menu_item_id, t.item_name_snapshot,
                t.item_price_snapshot_cents, t.currency_code,
                fmi.name AS live_name, fmi.price_cents AS live_price_cents,
                fmi.currency_code AS live_currency_code, fmi.is_available AS live_is_available
           FROM restaurant_media_items t
           LEFT JOIN food_menu_items fmi
             ON fmi.id = t.menu_item_id AND fmi.restaurant_id = $2
          WHERE t.media_id = ANY($1)`,
        [mediaIds, restaurantId]
      );
      for (const d of dishRows) {
        const liveAvailable = d.live_name != null && d.live_is_available === true;
        const entry = {
          menu_item_id: d.menu_item_id,
          name: liveAvailable ? d.live_name : d.item_name_snapshot,
          price_cents: liveAvailable ? d.live_price_cents : d.item_price_snapshot_cents,
          currency_code: liveAvailable ? d.live_currency_code : d.currency_code,
          available: liveAvailable,
        };
        if (!dishesByMedia.has(d.media_id)) dishesByMedia.set(d.media_id, []);
        dishesByMedia.get(d.media_id).push(entry);
      }
    }

    const items = await Promise.all(mediaRows.map(async (m) => {
      const item = {
        id: m.id,
        media_type: m.media_type,
        video_url: m.video_url,
        provider: m.provider,
        external_video_id: m.external_video_id,
        caption: m.caption,
        poster: {
          id: m.user_id,
          name: `${m.first_name || ''} ${m.last_name || ''}`.trim() || null,
        },
        verified_order: !!m.verified_order,
        published_to_media: !!m.published_to_media,
        like_count: m.like_count,
        liked_by_me: !!m.liked_by_me,
        created_at: m.created_at,
        dishes: dishesByMedia.get(m.id) || [],
      };
      // Upload rows are served only via re-signed URLs; the raw storage keys
      // never leave the server.
      if (m.media_type !== 'video_link') {
        item.processing_status = m.processing_status;
        item.url = m.storage_key ? await getSignedDownloadUrl(m.storage_key) : null;
        item.thumbnail_url = m.thumbnail_key ? await getSignedDownloadUrl(m.thumbnail_key) : null;
        const renditions = Array.isArray(m.renditions) ? m.renditions : [];
        item.renditions = await Promise.all(renditions.map(async (r) => ({
          url: await getSignedDownloadUrl(r.storage_key),
          width: r.width,
          height: r.height,
        })));
      }
      return item;
    }));

    const viewer_can_moderate = await viewerCanModerateRestaurant(viewerId, restaurantId, req);
    const viewer_is_owner = viewerId ? await isRestaurantOwner(viewerId, restaurantId) : false;

    res.json({
      success: true,
      items,
      page,
      pageSize,
      total: countRows[0]?.total ?? 0,
      viewer_can_moderate,
      viewer_is_owner,
    });
  } catch (err) {
    next(err);
  }
};

// ── GET /api/restaurants/:restaurantId/media/mine ────────────────────────────
// The signed-in user's own uploads at this restaurant, INCLUDING non-ready
// ones (quarantine / processing / failed), so the poster can see where their
// video stands. Mounted after router.use(authenticate); never public.
exports.listMyRestaurantMedia = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }
    const restaurant = await getPublicRestaurant(restaurantId);
    if (!restaurant) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }
    const userId = req.user?.id;
    if (!userId) {
      return next(new AppError('Sign in required', 401, 'auth_required'));
    }

    const { rows } = await pool.query(
      `SELECT id, media_type, caption, created_at, storage_key, thumbnail_key,
              processing_status, processing_error, csam_status, renditions
         FROM restaurant_media
        WHERE restaurant_id = $1 AND user_id = $2 AND (status='visible' OR csam_status='flagged')
          AND media_type IN ('photo_upload', 'video_upload')
        ORDER BY created_at DESC
        LIMIT 50`,
      [restaurantId, userId]
    );

    const items = await Promise.all(rows.map(async (m) => {
      const ready=m.processing_status==='ready'&&(m.media_type==='photo_upload'||m.csam_status==='pass')&&m.csam_status!=='flagged';
      const item = {
        id: m.id,
        media_type: m.media_type,
        caption: m.caption,
        created_at: m.created_at,
        processing_status: m.processing_status,
        csam_status: m.csam_status,
        // processing_error is sanitized at write time (no paths); surfaced so
        // the poster gets an honest failure reason with a retry affordance.
        processing_error: m.processing_error,
        url: ready&&m.storage_key ? await Promise.resolve().then(()=>getSignedDownloadUrl(m.storage_key)).catch(()=>null) : null,
        thumbnail_url: ready&&m.thumbnail_key ? await Promise.resolve().then(()=>getSignedDownloadUrl(m.thumbnail_key)).catch(()=>null) : null,
      };
      const renditions = ready&&Array.isArray(m.renditions) ? m.renditions : [];
      item.renditions = await Promise.all(renditions.map(async (r) => ({
        url: await Promise.resolve().then(()=>getSignedDownloadUrl(r.storage_key)).catch(()=>null),
        width: r.width,
        height: r.height,
      })));
      return item;
    }));

    res.json({ success: true, items });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/restaurants/:restaurantId/media ─────────────────────────────────

exports.postRestaurantMedia = async (req, res, next) => {
  try {
    // Validate the payload before touching the database (fail fast on
    // malformed input, mirroring the Learn video submission flow).
    const parsed = parseMediaVideoUrl(req.body?.video_url);
    if (!parsed) {
      return next(new AppError(
        'Please provide a valid YouTube or Vimeo link (https).', 400, 'media_invalid_url'
      ));
    }

    let caption;
    let dishIds;
    try {
      caption = parseMediaCaption(req.body);
      dishIds = parseMediaDishIds(req.body?.dish_ids);
    } catch (err) {
      return next(err);
    }

    // Dec 2 audit batch (A8): a fresh Didit record is required before a
    // restaurant video link is accepted — an external link is still video,
    // and the platform never screens the third-party content. Checked
    // after input validation, before any restaurant row is loaded.
    if (!await checkDidit(req.user.id)) {
      return next(new AppError('Identity verification required to upload video.', 403, 'media_video_didit_required'));
    }

    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }
    const restaurant = await getPublicRestaurant(restaurantId);
    if (!restaurant) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }

    // Every tagged dish must belong to this restaurant. Snapshot name/price.
    const dishRows = await resolveMediaDishRows(restaurantId, dishIds);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [media] } = await client.query(
        `INSERT INTO restaurant_media
           (restaurant_id, user_id, video_url, provider, external_video_id, caption)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, video_url, provider, external_video_id, caption, created_at`,
        [restaurantId, req.user.id, parsed.url, parsed.provider, parsed.externalVideoId, caption]
      );
      await insertMediaDishSnapshots(client, media.id, dishRows);
      // Dec 2 audit batch (D-1102, A9): no dual-write at submit time. The
      // submission stays on the restaurant tab until the owner publishes
      // it (see publishRestaurantMedia); only then does it federate to
      // OxSteed Media as the restaurant.
      await client.query('COMMIT');
      return res.status(201).json({ success: true, media });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
};

// ── Shared caption / dish validation (link posts + photo uploads) ────────────

function parseMediaCaption(body) {
  if (body?.caption === undefined || body?.caption === null) return null;
  if (typeof body.caption !== 'string') {
    throw new AppError('Caption must be a string.', 400, 'media_invalid_caption');
  }
  const caption = body.caption.trim();
  if (caption.length > 280) {
    throw new AppError(
      'Caption is too long (max 280 characters).', 400, 'media_caption_too_long'
    );
  }
  return caption || null;
}

// Multipart photo posts carry dish_ids as a JSON string; JSON link posts carry
// a real array. allowJsonString gates the string form so the link endpoint
// keeps its exact historic behavior.
function parseMediaDishIds(raw, { allowJsonString = false } = {}) {
  let dishIds = raw ?? [];
  if (typeof dishIds === 'string') {
    if (!allowJsonString) {
      throw new AppError('dish_ids must be an array.', 400, 'media_invalid_dish_ids');
    }
    if (!dishIds.trim()) return [];
    try {
      dishIds = JSON.parse(dishIds);
    } catch {
      throw new AppError('dish_ids must be an array.', 400, 'media_invalid_dish_ids');
    }
  }
  if (!Array.isArray(dishIds)) {
    throw new AppError('dish_ids must be an array.', 400, 'media_invalid_dish_ids');
  }
  dishIds = [...new Set(dishIds.map(parsePositiveInt).filter(Boolean))];
  if (dishIds.length > 10) {
    throw new AppError(
      'Too many tagged dishes (max 10).', 400, 'media_too_many_dishes'
    );
  }
  return dishIds;
}

// Every tagged dish must belong to this restaurant. Returns the rows with the
// name/price snapshot columns; throws media_dish_not_found otherwise.
async function resolveMediaDishRows(restaurantId, dishIds) {
  if (!dishIds.length) return [];
  const { rows } = await pool.query(
    `SELECT id, name, price_cents, currency_code
       FROM food_menu_items
      WHERE restaurant_id = $1 AND id = ANY($2)`,
    [restaurantId, dishIds]
  );
  if (rows.length !== dishIds.length) {
    throw new AppError(
      'One or more dishes do not belong to this restaurant.', 400, 'media_dish_not_found'
    );
  }
  return rows;
}

async function insertMediaDishSnapshots(client, mediaId, dishRows) {
  for (const d of dishRows) {
    await client.query(
      `INSERT INTO restaurant_media_items
         (media_id, menu_item_id, item_name_snapshot, item_price_snapshot_cents, currency_code)
       VALUES ($1, $2, $3, $4, $5)`,
      [mediaId, d.id, d.name, d.price_cents, d.currency_code]
    );
  }
}

// Dual-write restaurant media into OxSteed Media (Emile locked #17).
// Creates a media_post with actor_type=restaurant and mirrors dish items
// into media_post_links. Fail-open: if Media tables don't exist yet, skip.
// Dec 2 audit batch (D-1102, A9): this runs ONLY from the owner-publish
// endpoint now, never at submit time — a customer submission stays on the
// restaurant tab until the owner publishes it.
async function dualWriteToMedia(client, {
  restaurantId, userId, ownerUserId, caption, dishRows, restaurantName,
  sourceRestaurantMediaId, asset,
}) {
  try {
    if (sourceRestaurantMediaId) {
      const { rows: existingPost } = await client.query(
        `SELECT id FROM media_posts WHERE source_restaurant_media_id = $1`,
        [sourceRestaurantMediaId]
      );
      if (existingPost[0]) return existingPost[0].id;
    }
    // Dec 2 audit batch (A9, P3-20): the actor badge must reflect the
    // restaurant's real verification — 'restaurant' only when
    // food_restaurants.is_verified is true, 'none' otherwise. Public reads
    // already hide unverified actors; the stored badge must not lie either.
    let restaurantVerified = false;
    try {
      const { rows: [r] } = await client.query(
        `SELECT is_verified FROM food_restaurants WHERE id = $1`,
        [restaurantId]
      );
      restaurantVerified = r?.is_verified === true;
    } catch { /* fail-open: badge stays 'none' */ }
    const verifiedKind = restaurantVerified ? 'restaurant' : 'none';
    // Dec 2 audit batch (A9, P3-18): a federated file video is public only
    // once its source row is ready with CSAM passed. Publishing after the
    // source finished must not leave the post unlisted forever, and
    // publishing while it is still quarantined keeps it unlisted until the
    // transcode worker promotes it (see videoTranscodeWorker).
    const isVideoUpload = asset?.assetType === 'video';
    let videoReady = false;
    if (isVideoUpload && sourceRestaurantMediaId) {
      try {
        const { rows: [src] } = await client.query(
          `SELECT processing_status, csam_status FROM restaurant_media WHERE id = $1`,
          [sourceRestaurantMediaId]
        );
        videoReady = src?.processing_status === 'ready' && src?.csam_status === 'pass';
      } catch { /* fail-open: treat as not ready */ }
    }
    // Get or create the restaurant actor.
    const { rows: existing } = await client.query(
      `SELECT id, owner_user_id, verified_kind FROM media_actors
        WHERE actor_type = 'restaurant' AND restaurant_id = $1`,
      [restaurantId]
    );
    let actorId = existing[0]?.id;
    if (!actorId) {
      const { rows: created } = await client.query(
        `INSERT INTO media_actors
           (actor_type, owner_user_id, restaurant_id, handle, display_name, verified_kind)
         VALUES ('restaurant', $1, $2, $3, $4, $5)
         ON CONFLICT (handle) DO UPDATE SET display_name = EXCLUDED.display_name
         RETURNING id`,
        [ownerUserId || userId, restaurantId, `restaurant-${restaurantId}`, restaurantName || `Restaurant ${restaurantId}`, verifiedKind]
      );
      actorId = created[0].id;
    } else {
      if (ownerUserId && String(existing[0].owner_user_id) !== String(ownerUserId)) {
        // Federated actor ownership follows the restaurant, not the customer or
        // staff member who happened to submit the source post.
        await client.query(
          `UPDATE media_actors SET owner_user_id = $1 WHERE id = $2`,
          [ownerUserId, actorId]
        );
      }
      if (existing[0].verified_kind !== verifiedKind) {
        // Repair a badge that no longer matches the restaurant's verification.
        await client.query(
          `UPDATE media_actors SET verified_kind = $1 WHERE id = $2`,
          [verifiedKind, actorId]
        );
      }
    }

    const { rows: post } = await client.query(
      `INSERT INTO media_posts
         (actor_id, body, visibility, processing_status, csam_status, source_restaurant_media_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING RETURNING id`,
      [
        actorId,
        caption || '',
        isVideoUpload ? (videoReady ? 'public' : 'unlisted') : 'public',
        isVideoUpload ? (videoReady ? 'ready' : 'quarantine') : 'ready',
        // Dec 2 audit batch (A8): an unscanned external link is never
        // stamped 'passed' — 'not_required' is the honest verdict for
        // third-party content the platform never screened.
        isVideoUpload ? (videoReady ? 'passed' : 'pending') : 'not_required',
        sourceRestaurantMediaId || null,
      ]
    );
    if (!post[0] && sourceRestaurantMediaId) {
      const { rows: existingPost } = await client.query(
        `SELECT id FROM media_posts WHERE source_restaurant_media_id = $1`,
        [sourceRestaurantMediaId]
      );
      return existingPost[0]?.id || null;
    }
    if (asset) {
      await client.query(
        `INSERT INTO media_post_assets
           (post_id, asset_type, provider, storage_key, thumbnail_key, renditions,
            external_url, external_video_id, processing_status, csam_status)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)`,
        [
          post[0].id,
          asset.assetType,
          asset.provider || 'upload',
          asset.storageKey || null,
          asset.thumbnailKey || null,
          JSON.stringify(asset.renditions || {}),
          asset.externalUrl || null,
          asset.externalVideoId || null,
          isVideoUpload ? (videoReady ? 'ready' : 'quarantine') : 'ready',
          isVideoUpload ? (videoReady ? 'passed' : 'pending') : 'not_required',
        ]
      );
    }
    // A video whose source already passed CSAM and transcoded needs no
    // second Media-side screening pass; only a still-quarantined source
    // enqueues one.
    if (isVideoUpload && !videoReady) {
      const { rows: [assetRow] } = await client.query(
        `SELECT id FROM media_post_assets WHERE post_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [post[0].id]
      );
      await client.query(
        `INSERT INTO media_processing_jobs (post_id, asset_id, job_type)
         VALUES ($1, $2, 'csam_check'), ($1, $2, 'transcode')`,
        [post[0].id, assetRow.id]
      );
    }
    // Keep the restaurant card actionable while preserving its snapshot if the
    // target is removed later.
    await client.query(
      `INSERT INTO media_post_links
         (post_id, link_type, target_id, name_snapshot, sort_order)
       VALUES ($1, 'restaurant', $2, $3, 0)
       ON CONFLICT (post_id, link_type, target_id) DO NOTHING`,
      [post[0].id, String(restaurantId), restaurantName || `Restaurant ${restaurantId}`]
    );

    for (let i = 0; i < dishRows.length; i++) {
      const d = dishRows[i];
      await client.query(
        `INSERT INTO media_post_links
           (post_id, link_type, target_id, name_snapshot, price_snapshot_cents, currency_code, sort_order)
         VALUES ($1, 'food_item', $2, $3, $4, $5, $6)
         ON CONFLICT (post_id, link_type, target_id) DO NOTHING`,
        [post[0].id, `${restaurantId}:${d.id}`, d.name, d.price_cents, d.currency_code, i + 1]
      );
    }
    return post[0].id;
  } catch (err) {
    // Fail-open: restaurant media must not break if Media tables are missing.
    return null;
  }
}

// ── POST /api/restaurants/:restaurantId/media/photo-uploads ──────────────────
// Device photo upload. Shares the 10/day mediaSubmitLimiter budget with link
// posts. Fail-closed pipeline: multer (10MB memory) -> magic bytes
// (jpeg/png/webp only) -> malware scan (must be clean AND from a real
// scanner; skipped/unavailable/EICAR results all reject) -> EXIF strip ->
// 480px thumbnail -> object storage -> one DB transaction. Nothing is stored
// unless every gate passes.

const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const PHOTO_ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const PHOTO_MIME_TO_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const PHOTO_STORAGE_FOLDER = 'restaurant-media/photos';
const PHOTO_THUMBNAIL_WIDTH = 480;
const PHOTO_THUMBNAIL_QUALITY = 82;

const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PHOTO_MAX_BYTES, files: 1 },
}).single('file');

function thumbnailPipeline(cleanBuffer, mime) {
  const pipeline = sharp(cleanBuffer, { limitInputPixels: MAX_IMAGE_PIXELS })
    .resize({ width: PHOTO_THUMBNAIL_WIDTH, withoutEnlargement: true });
  if (mime === 'image/png') return pipeline.png();
  if (mime === 'image/webp') return pipeline.webp({ quality: PHOTO_THUMBNAIL_QUALITY });
  return pipeline.jpeg({ quality: PHOTO_THUMBNAIL_QUALITY });
}

exports.postRestaurantMediaPhoto = async (req, res, next) => {
  try {
    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      return next(new AppError('A photo file is required.', 400, 'media_photo_required'));
    }

    let caption;
    let dishIds;
    try {
      caption = parseMediaCaption(req.body);
      dishIds = parseMediaDishIds(req.body?.dish_ids, { allowJsonString: true });
    } catch (err) {
      return next(err);
    }

    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }
    const restaurant = await getPublicRestaurant(restaurantId);
    if (!restaurant) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }
    const dishRows = await resolveMediaDishRows(restaurantId, dishIds);

    // Magic-bytes gate: the client-declared Content-Type is untrusted.
    const detected = await fileTypeFromBuffer(file.buffer);
    const mime = detected && PHOTO_ALLOWED_MIMES.has(detected.mime) ? detected.mime : null;
    if (!mime) {
      return next(new AppError(
        'Only JPEG, PNG, or WebP photos are accepted.', 400, 'media_photo_invalid_type'
      ));
    }
    if (file.mimetype && file.mimetype !== detected.mime) {
      return next(new AppError(
        'The photo content does not match its reported type.', 400, 'media_photo_mime_mismatch'
      ));
    }

    // Malware gate, fail closed: a clean verdict from a REAL scanner is
    // required. A skipped/static result or an unreachable scanner rejects the
    // upload, and nothing is stored.
    let scan;
    try {
      scan = await fileScanService.scanBuffer(file.buffer);
    } catch {
      return next(new AppError(
        'Photo security scanning is temporarily unavailable. Please try again later.',
        503,
        'media_scan_unavailable'
      ));
    }
    if (!scan || scan.clean !== true) {
      return next(new AppError(
        'The photo was rejected by the security scan.', 400, 'media_scan_rejected'
      ));
    }
    if (scan.skipped || scan.provider === 'static') {
      return next(new AppError(
        'Photo security scanning is temporarily unavailable. Please try again later.',
        503,
        'media_scan_unavailable'
      ));
    }

    // Strip metadata (GPS especially), then build the thumbnail.
    const cleanBuffer = await stripExif(file.buffer);
    const { data: thumbBuffer, info: thumbInfo } = await thumbnailPipeline(cleanBuffer, mime)
      .toBuffer({ resolveWithObject: true });

    // Store original + thumbnail, then insert the row in one transaction. On
    // any failure after the first write, best-effort delete the orphans.
    const ext = PHOTO_MIME_TO_EXT[mime];
    const operation=mediaUploadIntent.intent(req,restaurantId,'photo',file.buffer,caption,dishIds);
    const storageKey=await mediaUploadIntent.reserve(PHOTO_STORAGE_FOLDER,`photo.${ext}`,cleanBuffer);
    const thumbnailKey=await mediaUploadIntent.reserve(PHOTO_STORAGE_FOLDER,`thumb.${ext}`,thumbBuffer);
    let media;
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      media=await mediaUploadIntent.lookup(client,restaurantId,req.user.id,operation);
      if(!media){
        await mediaUploadIntent.put(client,storageKey,cleanBuffer,mime,`photo.${ext}`);
        await mediaUploadIntent.put(client,thumbnailKey,thumbBuffer,mime,`thumb.${ext}`);
        const renditions=JSON.stringify([{storage_key:thumbnailKey,width:thumbInfo.width,height:thumbInfo.height,size_bytes:thumbInfo.size}]);
        const {rows:[row]}=await client.query(`INSERT INTO restaurant_media
          (restaurant_id,user_id,media_type,provider,video_url,external_video_id,caption,storage_key,thumbnail_key,processing_status,csam_status,renditions,upload_operation_digest,upload_payload_digest)
          VALUES($1,$2,'photo_upload','upload',NULL,'',$3,$4,$5,'ready','not_required',$6,$7,$8)
          RETURNING id,media_type,provider,caption,storage_key,thumbnail_key,processing_status,created_at`,
          [restaurantId,req.user.id,caption,storageKey,thumbnailKey,renditions,operation.operationId,operation.fingerprint]);
        await insertMediaDishSnapshots(client,row.id,dishRows);
        media=row;
      }
      await client.query('COMMIT');
    }catch(err){await client.query('ROLLBACK').catch(()=>{});throw err;}
    finally{client.release();}
    // Staged reservation remains for the fenced cleanup worker, including
    // after a lost acknowledgement. Never directly delete these keys.

    let url;
    let thumbnailUrl;
    try {
      [url, thumbnailUrl] = await Promise.all([
        getSignedDownloadUrl(media.storage_key),
        getSignedDownloadUrl(media.thumbnail_key),
      ]);
    } catch {
      throw new AppError('Photo download is temporarily unavailable', 503, 'media_storage_unavailable');
    }
    if (!url || !thumbnailUrl) {
      throw new AppError('Photo download is temporarily unavailable', 503, 'media_storage_unavailable');
    }
    return res.status(201).json({
      success: true,
      media: {
        id: media.id,
        media_type: media.media_type,
        provider: media.provider,
        caption: media.caption,
        url,
        thumbnail_url: thumbnailUrl,
        processing_status: media.processing_status,
        created_at: media.created_at,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/restaurants/:restaurantId/media/:mediaId/publish ───────────────
// Dec 2 audit batch (D-1102, A9): the owner-publish gate. A customer
// submission lives only on the restaurant tab until the restaurant owner
// publishes it; only then does it federate to OxSteed Media as the
// restaurant (dualWriteToMedia). Idempotent: re-publishing returns the
// existing federated post id. A video that failed processing cannot be
// published (its federated post could never become public); a video still
// in quarantine publishes as unlisted and the transcode worker promotes
// the federated post when the source finishes.
exports.publishRestaurantMedia = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }
    const restaurant = await getPublicRestaurant(restaurantId);
    if (!restaurant) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }
    if (String(restaurant.owner_user_id) !== String(req.user?.id)) {
      return next(new AppError(
        'Only the restaurant owner can publish to OxSteed Media.', 403, 'media_publish_forbidden'
      ));
    }
    const { rows: [media] } = await pool.query(
      `SELECT id, media_type, provider, video_url, external_video_id, caption,
              storage_key, thumbnail_key, renditions, processing_status, csam_status
         FROM restaurant_media
        WHERE id = $1 AND restaurant_id = $2 AND status = 'visible'`,
      [req.params.mediaId, restaurantId]
    );
    if (!media) {
      return next(new AppError('Restaurant media not found', 404, 'media_not_found'));
    }
    if (media.processing_status === 'failed') {
      return next(new AppError(
        'This video failed processing and cannot be published.', 400, 'media_processing_failed'
      ));
    }
    const { rows: dishRows } = await pool.query(
      `SELECT menu_item_id AS id, item_name_snapshot AS name,
              item_price_snapshot_cents AS price_cents, currency_code
         FROM restaurant_media_items WHERE media_id = $1 ORDER BY menu_item_id`,
      [media.id]
    );
    const asset = media.media_type === 'video_upload'
      ? { assetType: 'video', provider: 'upload', storageKey: media.storage_key, thumbnailKey: media.thumbnail_key, renditions: media.renditions }
      : media.media_type === 'video_link'
        ? { assetType: 'video_link', provider: media.provider, externalUrl: media.video_url, externalVideoId: media.external_video_id }
        : { assetType: 'image', provider: 'upload', storageKey: media.storage_key, thumbnailKey: media.thumbnail_key, renditions: media.renditions };
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const postId = await dualWriteToMedia(client, {
        restaurantId, userId: req.user.id, ownerUserId: restaurant.owner_user_id,
        caption: media.caption, dishRows, restaurantName: restaurant.business_name,
        sourceRestaurantMediaId: media.id, asset,
      });
      await client.query('COMMIT');
      return res.json({ success: true, postId, federated: postId != null });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
};

// ── POST /api/restaurants/:restaurantId/media/:mediaId/like ────────────────────

exports.toggleMediaLike = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }
    const mediaId = String(req.params.mediaId || '');
    const { rows: [media] } = await pool.query(
      `SELECT id FROM restaurant_media
        WHERE id = $1 AND restaurant_id = $2 AND status = 'visible'`,
      [mediaId, restaurantId]
    );
    if (!media) {
      return next(new AppError('Media not found', 404, 'media_not_found'));
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: existing } = await client.query(
        `SELECT 1 FROM restaurant_media_likes WHERE media_id = $1 AND user_id = $2`,
        [media.id, req.user.id]
      );
      let liked;
      if (existing.length) {
        await client.query(
          `DELETE FROM restaurant_media_likes WHERE media_id = $1 AND user_id = $2`,
          [media.id, req.user.id]
        );
        liked = false;
      } else {
        await client.query(
          `INSERT INTO restaurant_media_likes (media_id, user_id) VALUES ($1, $2)`,
          [media.id, req.user.id]
        );
        liked = true;
      }
      const { rows: [countRow] } = await client.query(
        `SELECT COUNT(*)::int AS like_count FROM restaurant_media_likes WHERE media_id = $1`,
        [media.id]
      );
      await client.query('COMMIT');
      return res.json({ liked, like_count: countRow.like_count });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
};

// ── DELETE /api/restaurants/:restaurantId/media/:mediaId ──────────────────────
// Allowed for: the poster, the restaurant owner, or an admin with the
// moderate_content grant. Soft-delete (status='hidden') — the row stays for audit.

exports.deleteRestaurantMedia = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }
    const mediaId = String(req.params.mediaId || '');
    const { rows: [media] } = await pool.query(
      `SELECT id, user_id FROM restaurant_media
        WHERE id = $1 AND restaurant_id = $2`,
      [mediaId, restaurantId]
    );
    if (!media) {
      return next(new AppError('Media not found', 404, 'media_not_found'));
    }

    const userId = req.user.id;
    let allowed = String(media.user_id) === String(userId);
    if (!allowed) {
      const { rows: ownerRows } = await pool.query(
        `SELECT 1
           FROM food_restaurants fr
           JOIN businesses b ON b.id = fr.business_id
          WHERE fr.id = $1 AND (fr.owner_user_id = $2 OR b.user_id = $2)`,
        [restaurantId, userId]
      );
      allowed = ownerRows.length > 0;
    }
    if (!allowed) {
      if (req.isSuperAdmin) {
        allowed = true;
      } else if (req.isAdmin) {
        allowed = await userCanModerateContent(userId);
      }
    }
    if (!allowed) {
      return next(new AppError(
        'You do not have permission to delete this media.', 403, 'media_forbidden'
      ));
    }

    // Hide the restaurant source and its federated Media post together. A
    // source must never remain public while its copied post is still visible.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [locked] } = await client.query(
        `SELECT id FROM restaurant_media WHERE id = $1 FOR UPDATE`,
        [media.id]
      );
      if (!locked) {
        await client.query('ROLLBACK');
        return next(new AppError('Media not found', 404, 'media_not_found'));
      }
      await client.query(
        `UPDATE restaurant_media SET status = 'hidden' WHERE id = $1`,
        [media.id]
      );
      await client.query(
        `UPDATE media_posts SET visibility = 'removed', deleted_at = COALESCE(deleted_at, NOW())
          WHERE source_restaurant_media_id = $1`, [media.id]
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    return res.json({ success: true });
  } catch (err) {
    next(err);
  }
};

// ── POST /api/restaurants/:restaurantId/media/:mediaId/flags ──────────────────

const MEDIA_FLAG_REASONS = new Set(['unrelated', 'spam', 'broken', 'inappropriate']);

exports.flagMedia = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    if (!restaurantId) {
      return next(new AppError('Restaurant not found', 404, 'restaurant_not_found'));
    }
    const mediaId = String(req.params.mediaId || '');
    const reason = String(req.body?.reason || '');
    if (!MEDIA_FLAG_REASONS.has(reason)) {
      return next(new AppError('Invalid flag reason.', 400, 'invalid_flag_reason'));
    }
    const note = typeof req.body?.note === 'string'
      ? req.body.note.trim().slice(0, 500) || null
      : null;
    const { rows: mrows } = await pool.query(
      `SELECT id FROM restaurant_media
        WHERE id = $1 AND restaurant_id = $2 AND status = 'visible'`,
      [mediaId, restaurantId]
    );
    if (!mrows.length) {
      return next(new AppError('Media not found', 404, 'media_not_found'));
    }
    try {
      await pool.query(
        `INSERT INTO restaurant_media_flags (media_id, user_id, reason, note)
         VALUES ($1, $2, $3, $4)`,
        [mediaId, req.user.id, reason, note]
      );
    } catch (err) {
      if (err.code === '23505') {
        return next(new AppError(
          'You have already flagged this media.', 409, 'media_flag_exists'
        ));
      }
      throw err;
    }
    return res.status(201).json({ success: true });
  } catch (err) {
    next(err);
  }
};

// ── Admin flag review (/api/admin/restaurant-media) ───────────────────────────
// Grant gate (requireAdmin + requirePermission('moderate_content')) lives on
// the route, mirroring the Learn admin video-flag review.

/** GET /api/admin/restaurant-media/flags?status=open */
exports.adminListMediaFlags = async (req, res, next) => {
  try {
    const status = String(req.query.status || 'open');
    if (!['open', 'resolved', 'dismissed'].includes(status)) {
      return next(new AppError('Invalid status filter.', 400, 'bad_status'));
    }
    // Track D (finding 21): paginate with a total and filter by restaurant
    // instead of capping silently at the newest 200.
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 200);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const params = [status];
    const conds = ['f.status = $1'];
    const restaurantId = Number.parseInt(req.query.restaurantId || req.query.restaurant_id, 10);
    if (Number.isInteger(restaurantId) && restaurantId > 0) {
      params.push(restaurantId);
      conds.push(`m.restaurant_id = $${params.length}`);
    }
    const where = `WHERE ${conds.join(' AND ')}`;
    const [{ rows: countRows }, { rows }] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS total
           FROM restaurant_media_flags f
           JOIN restaurant_media m ON m.id = f.media_id
          ${where}`,
        params
      ),
      pool.query(
        `SELECT f.id, f.media_id, f.reason, f.note, f.status, f.created_at, f.decided_at,
                m.video_url, m.provider, m.caption, m.restaurant_id, m.status AS media_status,
                fr.display_name AS restaurant_name,
                (SELECT COUNT(*)::int FROM restaurant_media_flags
                  WHERE media_id = f.media_id AND status = 'open') AS open_flags,
                ${contactRead.projectJoined(FLAG_CONTACTS)}
           FROM restaurant_media_flags f
           JOIN restaurant_media m ON m.id = f.media_id
           LEFT JOIN food_restaurants fr ON fr.id = m.restaurant_id
           LEFT JOIN users u ON u.id = f.user_id
           LEFT JOIN users d ON d.id = f.decided_by
          ${where}
          ORDER BY f.created_at DESC
          LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
    ]);
    return res.json({ success: true, flags: rows.map(row => contactRead.hydrateJoined(row, FLAG_CONTACTS)), total: countRows[0]?.total || 0, limit, offset });
  } catch (err) {
    next(err);
  }
};

/** POST /api/admin/restaurant-media/flags/:flagId/review { action: 'dismiss' | 'remove' } */
exports.adminReviewMediaFlag = async (req, res, next) => {
  try {
    const action = String(req.body?.action || '');
    if (!['dismiss', 'remove'].includes(action)) {
      return next(new AppError('Invalid review action.', 400, 'media_flag_invalid_action'));
    }
    const reviewNote = typeof req.body?.note === 'string' ? req.body.note.slice(0, 1000) : null;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `SELECT id, media_id, status FROM restaurant_media_flags WHERE id = $1 FOR UPDATE`,
        [req.params.flagId]
      );
      const flag = rows[0];
      if (!flag) {
        await client.query('ROLLBACK');
        return next(new AppError('Flag not found.', 404, 'media_flag_not_found'));
      }
      if (flag.status !== 'open') {
        await client.query('ROLLBACK');
        return next(new AppError('Flag was already decided.', 409, 'media_flag_already_decided'));
      }
      if (action === 'dismiss') {
        await client.query(
          `UPDATE restaurant_media_flags
              SET status = 'dismissed', decided_at = NOW(), decided_by = $1
            WHERE id = $2`,
          [req.user.id, flag.id]
        );
      } else {
        // 'remove': hide the video and resolve every open flag on it.
        await client.query(
          `UPDATE restaurant_media SET status = 'hidden' WHERE id = $1`,
          [flag.media_id]
        );
        await client.query(
          `UPDATE media_posts SET visibility = 'removed', deleted_at = COALESCE(deleted_at, NOW())
            WHERE source_restaurant_media_id = $1`, [flag.media_id]
        );
        await client.query(
          `UPDATE restaurant_media_flags
              SET status = 'resolved', decided_at = NOW(), decided_by = $1
            WHERE media_id = $2 AND status = 'open'`,
          [req.user.id, flag.media_id]
        );
      }
      // Track D (finding 21): review decisions write an admin audit row,
      // fail-closed inside the same transaction, like fraud-case mutations.
      // The audit writer accepts the transaction client, so a failed audit
      // rolls the decision back instead of leaving an unaudited removal.
      const { logAdminAction } = require('../services/auditService');
      await logAdminAction({
        adminId: req.user.id,
        action: action === 'remove' ? 'restaurant_media_flag_removed' : 'restaurant_media_flag_dismissed',
        targetType: 'restaurant_media_flag',
        targetId: flag.id,
        description: reviewNote,
        before: { status: 'open', media_id: flag.media_id },
        after: { status: action === 'remove' ? 'resolved' : 'dismissed', media_id: flag.media_id, note: reviewNote },
        req,
        client,
        throwOnError: true,
      });
      await client.query('COMMIT');
      return res.json({ success: true });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    next(err);
  }
};

// Track D (finding 21): unhide/restore a removed restaurant video. This
// restores the restaurant_media row to 'visible'; a mirrored general-feed
// post that was set to 'removed' stays removed until it is restored from
// the general Media flags surface, which owns that post's lifecycle.
exports.adminRestoreMedia = async (req, res, next) => {
  try {
    const mediaId = req.params.mediaId;
    const { rows } = await pool.query(
      `UPDATE restaurant_media SET status = 'visible' WHERE id = $1 AND status = 'hidden' RETURNING *`,
      [mediaId]
    );
    if (!rows[0]) {
      return next(new AppError('Hidden restaurant media not found.', 404, 'media_not_hidden'));
    }
    const { logAdminAction } = require('../services/auditService');
    await logAdminAction({
      adminId: req.user.id,
      action: 'restaurant_media_restored',
      targetType: 'restaurant_media',
      targetId: mediaId,
      before: { status: 'hidden' },
      after: { status: 'visible' },
      req,
      throwOnError: true,
    });
    return res.json({ success: true, media: rows[0] });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  parseMediaVideoUrl,
  mediaSubmitLimiter,
  mediaFlagLimiter,
  photoUpload,
  listRestaurantMedia: exports.listRestaurantMedia,
  listMyRestaurantMedia: exports.listMyRestaurantMedia,
  postRestaurantMedia: exports.postRestaurantMedia,
  postRestaurantMediaPhoto: exports.postRestaurantMediaPhoto,
  publishRestaurantMedia: exports.publishRestaurantMedia,
  toggleMediaLike: exports.toggleMediaLike,
  deleteRestaurantMedia: exports.deleteRestaurantMedia,
  flagMedia: exports.flagMedia,
  adminListMediaFlags: exports.adminListMediaFlags,
  adminReviewMediaFlag: exports.adminReviewMediaFlag,
  adminRestoreMedia: exports.adminRestoreMedia,
  dualWriteToMedia,
};

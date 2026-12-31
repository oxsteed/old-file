const pool = require('../db');
const { attributePromotionJobHire } = require('../analytics/promotionAttribution');
const { scoreAndMatch } = require('../services/matchService');
const { uploadFile, getPublicUrl, deleteFile } = require('../utils/storage');
const logger = require('../utils/logger');
const { fuzzCoords, confirmAttendance, confirmAttendanceByCustomer } = require('../models/jobModel');
const { withTransaction, withJobTransaction } = require('../utils/transaction');
const { captureAuthorizedPaymentWithClient, reconcileJobAuthorizationFromStripe } = require('../services/paymentCaptureService');
const { assertNoPendingAdjustment } = require('../services/jobPaymentReauthorizationService');
const { AppError } = require('../middleware/errorHandler');
const { envFlagEnabled } = require('../middleware/featureFlags');
const { cancelJobTransaction, finalizeJobCancellation } = require('../services/jobCancellationService');
const { sendNotification, sendBulkNotification } = require('../services/notificationService');
const { applyJobEdit, listJobRevisions, lockJob } = require('../services/jobEditService');
const { serializeJob, serializeJobs, jobEtag, parseIfMatch, viewerRole } = require('../services/jobSerializer');
const { serializeBid } = require('../services/bidSerializer');
const { canCrewMessageJob } = require('../services/jobCrewMessaging');
const jobStatusPolicy = require('../services/jobStatusPolicy');
const jobSchema = require('../validation/jobSchema');
const { enqueueJobEvent, EVENT_TYPES } = require('../services/jobEventOutbox');
const { getClientRequestId } = require('../utils/idempotency');
const paymentRails = require('../services/paymentRails');
const paymentFlags = require('../services/paymentLayerFlags');
const { normalizeCountryCode, isValidTimeZone, defaultCurrencyFor } = require('../validation/countries');
const { currencyExponent } = require('../validation/money');
const { normalizeCreateBudget, resolveCurrency } = require('../services/jobCreateBudget');
const jobCreateReplay = require('../services/jobCreateReplay');
const {
  translateRecordForRequest,
  translateRecordsForRequest,
} = require('../modules/translation/userContentTranslationService');
const { validateMediaUrl } = require('../utils/mediaUrlValidation');
const { likeContains } = require('../utils/likeEscape');

/**
 * Tier-3 escrow detection, deterministic edition.
 *
 * The tier is an explicit enum on the job row (jobs.transaction_mode, CHECK
 * ('direct', 'guided_protected')), set when the tier-3 protected payment
 * intent is created (paymentController.createPaymentIntent). Never infer the
 * tier from free-text labels: substring matching on job_type/job_type_label
 * misfires on user-entered text ("escrow" in a title, "tier3" in a note)
 * and silently misses real escrows whose labels were never tagged.
 */
const HELPER_COMPLETION_CONFIRM_HOURS = (() => {
  const n = Number.parseInt(process.env.HELPER_COMPLETION_CONFIRM_HOURS || '72', 10);
  return Number.isFinite(n) && n >= 24 && n <= 120 ? n : 72;
})();
// Integer-validated above; safe to inline into SQL.
const HELPER_COMPLETION_CONFIRM_HOURS_SQL = String(HELPER_COMPLETION_CONFIRM_HOURS);

function isTier3EscrowJob(jobRow) {
  return String(jobRow?.transaction_mode || 'direct') === 'guided_protected';
}

function platformJobPaymentsEnabled() {
  return envFlagEnabled('FEATURE_PAYMENTS_ENABLED', false);
}

// Create a new job (wizard publish)
exports.createJob = async (req, res, next) => {
  const uploadedMediaKeys = [];
  let creationRequest = null;
  let ledgerInsertAttempted = false;
  try {
    creationRequest = jobCreateReplay.getCreationRequest(req);
    const prepareInsert = async () => {
      const {
        title, description,
        category_id, category_name, category,
        budget_type, budget, budget_min, budget_max, budget_min_cents, budget_max_cents, currency_code,
        urgency, site_access, job_type_label, notes,
        location_address, location_city, location_state, location_zip, location_country,
        location_lat, location_lng,
        requirements, media_urls,
        // Legacy fields kept for backward compat
        job_type, priority, scheduled_date,
              // New fields from Planned Needs merge
        scheduled_time, recurrence,
        preferred_helper_id, preferred_helper_name,
        private_notes,
        // Phase 7: Business Skills
        required_skills,
      } = req.body;

      // Multipart (FormData) sends JSON fields as strings
      let parsedRequiredSkills = required_skills;
      if (typeof parsedRequiredSkills === 'string' && parsedRequiredSkills.trim()) {
        try {
          parsedRequiredSkills = JSON.parse(parsedRequiredSkills);
        } catch {
          parsedRequiredSkills = [];
        }
      }
      let parsedRequirements = requirements;
      if (typeof parsedRequirements === 'string' && parsedRequirements.trim()) {
        try {
          parsedRequirements = JSON.parse(parsedRequirements);
        } catch {
          parsedRequirements = [];
        }
      }

      // ── Validate with the shared job schema (validation/jobSchema.js) ───────────
      // Resolve the denomination before interpreting any major-unit input.
      // Country fallback and launch flags retain their existing behavior.
      const locationCountryCode = normalizeCountryCode(String(req.body.location_country_code || location_country || ''));
      const fallbackCurrency = paymentFlags.isEnabled('PAYMENT_RAILS') && locationCountryCode
        ? defaultCurrencyFor(locationCountryCode) : 'USD';
      const currencyResolution = resolveCurrency(currency_code, fallbackCurrency);
      const resolvedCurrencyCode = currencyResolution.currency;
      const budgetInput = normalizeCreateBudget(
        { budget_type, budget, budget_min, budget_max, budget_min_cents, budget_max_cents },
        currencyResolution
      );
      const { patch: canonicalInput } = jobSchema.normalizeJobInput({
        title, description, category_name: category_name || category,
        ...budgetInput,
        urgency: urgency || undefined, site_access: site_access || undefined,
        recurrence: recurrence || undefined, notes, private_notes,
        location_address, location_city, location_state, location_zip, location_country,
        location_lat, location_lng, scheduled_date, scheduled_time,
        requirements: parsedRequirements, required_skills: parsedRequiredSkills,
      }, { mode: 'legacy' });
      for (const key of ['title', 'description', 'location_city', 'location_country']) {
        if (!Object.prototype.hasOwnProperty.call(canonicalInput, key)) canonicalInput[key] = null;
      }
      const errs = jobSchema.validateJobFields(canonicalInput, { mode: 'create' });
      if (Object.keys(errs).length) {
        // `location` mirrors location_city for clients built before the shared schema.
        if (errs.location_city) errs.location = errs.location_city;
        throw new AppError('Validation failed', 422, 'validation_failed', errs);
      }

      // ── Resolve category ──────────────────────────────────────────────────────────────────────────
      const finalCategoryId   = category_id   || null;
      const finalCategoryName = category_name || category || null;

      // ── Resolve media - upload files to S3 ─────────────────────────────────────────────────────
      let mediaArr = [];
      if (req.files && req.files.length > 0) {
        const uploads = await Promise.allSettled(
          req.files.map(f => uploadFile(f.buffer, 'jobs', f.originalname, f.mimetype))
        );
        const storedKeys = uploads
          .filter(r => r.status === 'fulfilled' && r.value)
          .map(r => r.value);
        uploadedMediaKeys.push(...storedKeys);
        const failed = uploads.length - storedKeys.length;
        if (failed > 0) {
          // Do not publish a job with a partial media set. Remove any objects
          // that did upload before returning a retryable, explicit error.
          await Promise.allSettled(storedKeys.map((key) => deleteFile(key)));
          uploadedMediaKeys.length = 0;
          throw new AppError(
            'One or more job media files could not be uploaded. Please retry.',
            502,
            'job_media_upload_failed',
            { failedFiles: String(failed), totalFiles: String(req.files.length) }
          );
        }
        mediaArr = storedKeys.map((key) => getPublicUrl(key));
        if (mediaArr.some((url) => !url)) {
          throw new AppError(
            'One or more job media files could not be made available. Please retry.',
            503,
            'job_media_url_unavailable'
          );
        }
      } else if (media_urls) {
        try {
          mediaArr = typeof media_urls === 'string'
            ? JSON.parse(media_urls)
            : (Array.isArray(media_urls) ? media_urls : []);
        } catch {
          mediaArr = [];
        }
      }
      if (mediaArr.length > 12) {
        throw new AppError('A job can include at most 12 media items', 400, 'validation_failed');
      }
      mediaArr = mediaArr.map((url) => validateMediaUrl(url, 'media_urls'));

      // ── Resolve budget: integer cents are canonical (dollars mirror them) ──
      const resolvedBudgetType = canonicalInput.budget_type || 'open';
      const budgetMinCents = resolvedBudgetType === 'open' ? null : (canonicalInput.budget_min_cents ?? null);
      const budgetMaxCents = resolvedBudgetType === 'open' ? null
        : (canonicalInput.budget_max_cents ?? (resolvedBudgetType === 'fixed' ? budgetMinCents : null));
      const scale = 10 ** currencyExponent(resolvedCurrencyCode);
      const resolvedBudgetMin = budgetMinCents === null ? null : budgetMinCents / scale;
      const resolvedBudgetMax = budgetMaxCents === null ? null : budgetMaxCents / scale;
      const jobTimeZone = paymentFlags.isEnabled('JOB_TIMEZONES')
        ? [req.body.timezone, req.user.timezone].find((zone) => isValidTimeZone(zone)) || null
        : null;
      const isUrgent           = (urgency === 'asap') || (priority === 'urgent');

      // Use the validated canonical pair, not truthiness on the raw
      // JSON/multipart inputs. Zero is a valid latitude or longitude.
      const exactLat = canonicalInput.location_lat ?? null;
      const exactLng = canonicalInput.location_lng ?? null;
      const hasGeo = Number.isFinite(exactLat) && Number.isFinite(exactLng);
      const approx = hasGeo ? fuzzCoords(exactLat, exactLng) : { lat: null, lng: null };

      // ── Serialise requirements ─────────────────────────────────────────────────────────────────────────
      let reqJson = '[]';
      if (parsedRequirements) {
        reqJson = typeof parsedRequirements === 'string'
          ? parsedRequirements
          : JSON.stringify(parsedRequirements);
      }

      // ── Process required skills ────────────────────────────────────────────────────────────────────────
      let skillsJson = '[]';
      let skillIds = '{}';
      if (parsedRequiredSkills && Array.isArray(parsedRequiredSkills) && parsedRequiredSkills.length > 0) {
        // Validate skill count
        if (parsedRequiredSkills.length > 20) {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            required_skills: 'Maximum 20 skills allowed'
          });
        }
        const numericIds = parsedRequiredSkills
          .map((s) => s && (s.id ?? s.skill_id))
          .filter((id) => id !== undefined && id !== null && String(id).trim() !== '' && Number.isFinite(Number(id)));
        // Extract IDs for efficient filtering and store full objects (INT[] must be integers only)
        skillIds = numericIds.length ? `{${numericIds.map((id) => Math.trunc(Number(id))).join(',')}}` : '{}';
        skillsJson = JSON.stringify(parsedRequiredSkills);
      }

      // ── Schedule: scheduled_start_at is canonical (legacy mirrors via trigger) ──
      const scheduledStartAt = canonicalInput.scheduled_start_at ?? null;
      const scheduledPrecision = canonicalInput.scheduled_precision ?? null;

      return async (client) => {
        const { rows: inserted } = await client.query(
          `INSERT INTO jobs (
              client_id, title, description,
              category_id, category_name,
              budget_type, budget_min, budget_max,
              urgency, is_urgent,
              site_access, job_type_label, notes,
              location_address, location_city, location_state, location_zip, location_country,
              location_lat, location_lng,
              location_point,
              location_approx_lat, location_approx_lng,
              requirements, media_urls,
              required_skills, skill_ids,
              scheduled_start_at, scheduled_precision, recurrence,
              preferred_helper_id, preferred_helper_name,
              private_notes,
              currency_code, budget_min_cents, budget_max_cents,
              location_country_code, timezone,
              status, expires_at
           )
           VALUES (
              $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
              $11,$12,$13,$14,$15,$16,$17,$18,
              $19::double precision,$20::double precision,
              ${hasGeo ? `ST_SetSRID(ST_MakePoint($20::float,$19::float),4326)::geography` : 'NULL'},
              $21,$22,$23,$24,$25,
              $26,$27,$28,$29,$30,$31,$32,
              $33,$34,$35,
              $36,$37,
              'published', now() + interval '30 days'
           )
           RETURNING *`,
          [
            req.user.id, title.trim(), description.trim(),
            finalCategoryId, finalCategoryName,
            resolvedBudgetType, resolvedBudgetMin, resolvedBudgetMax,
            urgency || 'flexible', isUrgent,
            site_access || 'easy', job_type_label || job_type || 'one_time', notes || null,
            location_address || null, location_city, location_state || null, location_zip || null, location_country || null,
            hasGeo ? exactLat : null, hasGeo ? exactLng : null,
            approx.lat, approx.lng,
            reqJson, mediaArr,
            skillsJson, skillIds,
            scheduledStartAt, scheduledPrecision, recurrence || 'none',
            preferred_helper_id || null, preferred_helper_name || null,
            private_notes || null,
            resolvedCurrencyCode, budgetMinCents, budgetMaxCents,
            locationCountryCode, jobTimeZone,
          ]
        );
        if (inserted[0]?.id && ['published', 'matched'].includes(inserted[0].status)) {
          await enqueueJobEvent(client, { jobId: inserted[0].id, eventType: EVENT_TYPES.PUBLISHED, coalesce: false });
          await require('../growth/emit').emitDomainEvent(client,'job.posted',{job_id:String(inserted[0].id)}, {userId:req.user.id,req});
        }
        return inserted;
      };
    };

    let creation;
    if (creationRequest) {
      creation = await withTransaction(pool, async (client) => {
        await jobCreateReplay.lockCreationRequest(client, creationRequest);
        const replay = await jobCreateReplay.findCreationReplay(client, creationRequest);
        if (replay) return { rows: [replay.job], replay };
        // Only the first request holding this actor/key lock uploads
        // media, validates and inserts. Keep the ledger, job and outbox
        // atomic. No-key callers continue preparing outside the DB txn.
        const insert = await prepareInsert();
        const rows = await insert(client);
        ledgerInsertAttempted = true;
        await jobCreateReplay.recordCreationRequest(client, creationRequest, rows[0].id);
        return { rows, replay: null };
      }, 'create_job');
    } else {
      const insert = await prepareInsert();
      creation = { rows: await withTransaction(pool, insert, 'create_job'), replay: null };
    }
    const { rows, replay } = creation;

    // The committed job row now owns these media objects. Keep them even if a
    // later best-effort notification or response step fails.
    uploadedMediaKeys.length = 0;

    // Exact GPS coordinates never leave the server - see services/jobSerializer.
    const safeJob = serializeJob(rows[0], { role: 'owner' });
    const createdEtag = jobEtag(rows[0]);
    if (createdEtag) res.set('ETag', createdEtag);
    if (replay) {
      // Missing counts mean the first request has not persisted its
      // best-effort scoring result. Never rerun matching or fanout here.
      return res.status(201).json({
        ...safeJob, replayed: true,
        match_count: replay.matchCount ?? null,
        match_status: replay.matchCount==null?'unknown':(replay.notifyCount==null||replay.notifyCount<Math.min(20,replay.matchCount)?'notification_failed':'complete'),
        notify_count: replay.notifyCount ?? null,
      });
    }

    // ── Synchronous match scoring ───────────────────────────────────────────────────────────────────────
    let matchResult = { total: null, notified: null, status: 'failed' };
    try {
      matchResult = await scoreAndMatch(rows[0]);
    } catch (matchErr) {
      // Never fail the publish because of match scoring
      logger.error('Match scoring error (non-fatal)', { jobId: rows[0]?.id, error: matchErr.message });
    }

    if (creationRequest) {
      try {
        await jobCreateReplay.recordCreationMatchCounts(pool, creationRequest, rows[0].id, matchResult || {});
      } catch (countErr) { /* job committed; do not fail or invent replay counts */ }
    }

    // ── Clear the user's draft ──────────────────────────────────────────────────────────────────────────
    try {
      if (req.body.draft_id && req.body.draft_revision) await pool.query(
        `DELETE FROM job_drafts WHERE client_id = $1 AND id::text = $2 AND updated_at::text = $3`,
        [req.user.id, req.body.draft_id, req.body.draft_revision]
      );
    } catch (_) { /* non-fatal */ }

    // Saved-search alerts fan out from the job event outbox (job.published),
    // committed with the insert above - see jobs/jobEventOutbox.js.

    // Customer 360 watchlist: notify watching admins (best-effort).
    try {
      const { notifyWatchers } = require('./customer360Controller');
      await notifyWatchers({
        targetUserIds: [String(rows[0].client_id)],
        eventType: 'booking',
        refId: rows[0].id,
        title: rows[0].title,
      });
    } catch (watchErr) { /* never fail the response */ }

    return res.status(201).json({
      ...safeJob,
      match_count:  matchResult.total ?? null,
      match_status: matchResult.status || 'complete',
      notify_count: matchResult.notified ?? null,
    });
  } catch (err) {
    let preserveUploads = false;
    if (creationRequest && ledgerInsertAttempted && uploadedMediaKeys.length) {
      // A COMMIT acknowledgement can be lost after the job actually
      // committed. Recheck under the same lock before removing objects.
      // If another same-key retry committed while we were waiting, or the
      // database is unreachable, retain the uploads conservatively. An
      // orphan is safer than deleting media a committed job may own.
      try {
        preserveUploads = await withTransaction(pool, async (client) => {
          await jobCreateReplay.lockCreationRequest(client, creationRequest);
          return Boolean(await jobCreateReplay.readCreationRequest(client, creationRequest));
        }, 'job_create_media_cleanup_check');
      } catch (checkErr) {
        preserveUploads = true;
        logger.warn('Unable to confirm job creation outcome; uploaded media retained');
      }
    }
    if (!preserveUploads) await Promise.allSettled(uploadedMediaKeys.map((key) => deleteFile(key)));
    // Log full error details for debugging job creation failures
    logger.error('[createJob] Error inserting job', {
      userId: req.user?.id,
      error: err.message,
      code: err.code,
      detail: err.detail,
      hint: err.hint,
      stack: err.stack,
      formData: {
        title: req.body?.title?.substring(0, 50),
        category: req.body?.category_name,
        location: req.body?.location_city,
      }
    });
    next(err);
  }
};

// Search input → prefix tsquery ("fix sink" → "fix:* & sink:*"). Only letters
// and digits survive, so user input can never inject tsquery operators.
function buildPrefixTsQuery(q) {
  if (!q) return null;
  const words = String(q).toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || [];
  const unique = [...new Set(words)].slice(0, 8);
  return unique.length ? unique.map((w) => `${w.slice(0, 64)}:*`).join(' & ') : null;
}

function encodeFeedCursor(row) {
  // Microsecond precision: a millisecond-rounded cursor would skip rows.
  const createdAt = row.feed_cursor_ts
    || (row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at));
  return Buffer.from(JSON.stringify({ c: createdAt, i: String(row.id) })).toString('base64url');
}

function decodeFeedCursor(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(value), 'base64url').toString('utf8'));
    if (!parsed || Number.isNaN(Date.parse(parsed.c))) return null;
    if (!/^[0-9a-f-]{36}$/i.test(String(parsed.i))) return null;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(String(parsed.c))) return null;
    return { createdAt: String(parsed.c), id: String(parsed.i) };
  } catch {
    return null;
  }
}
exports._feedCursor = { encodeFeedCursor, decodeFeedCursor, buildPrefixTsQuery };

// Get all jobs with filters
exports.getJobs = async (req, res, next) => {
  try {
    const {
      category, city, state, country, status, q,
      min_budget, max_budget, sort,
      lat, lng, radius, fallback_city, fallback_state,
    } = req.query;

    // ── Geolocation / radius filtering ──────────────────────────────────────────
    // When the client sends lat + lng we perform a PostGIS radius search using
    // the stored location_point geography column. radius is in miles (default 25,
    // capped at 100). Text-based city/state filters are still applied on top when
    // provided alongside coordinates.
    const userLat    = lat  ? parseFloat(lat)  : null;
    const userLng    = lng  ? parseFloat(lng)  : null;
    const radiusMi   = Math.min(100, Math.max(1, parseFloat(radius) || 25));
    const radiusM    = radiusMi * 1609.344; // convert miles → metres for ST_DWithin
    const hasGeoFilter = Number.isFinite(userLat) && Number.isFinite(userLng)
      && Math.abs(userLat) <= 90 && Math.abs(userLng) <= 180;
    const fallbackCity = String(fallback_city || '').trim().slice(0, 100);
    const fallbackState = String(fallback_state || '').trim().slice(0, 100);

    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const offset = (page - 1) * limit;
    let conditions = [
      `u.is_active = true`,
      `u.deleted_at IS NULL`,
      `u.email_verified = TRUE`,
      `u.onboarding_completed = TRUE`,
      `j.deleted_at IS NULL`,
      `(j.expires_at IS NULL OR j.expires_at > NOW())`,
    ];
    let params = [];
    let paramIdx = 1;

    // Keep jobs without coordinates visible when their city and state match the
    // location resolved by the client. Other jobs must pass the radius check.
    if (hasGeoFilter) {
      const radiusCondition = `(j.location_point IS NOT NULL AND ST_DWithin(j.location_point, ST_SetSRID(ST_MakePoint($${paramIdx}::float, $${paramIdx + 1}::float), 4326)::geography, $${paramIdx + 2}::float))`;
      params.push(userLng, userLat, radiusM);
      paramIdx += 3;
      if (fallbackCity && fallbackState) {
        conditions.push(`(${radiusCondition} OR (j.location_point IS NULL AND LOWER(j.location_city) = LOWER($${paramIdx}) AND LOWER(j.location_state) = LOWER($${paramIdx + 1})))`);
        params.push(fallbackCity, fallbackState);
        paramIdx += 2;
      } else {
        conditions.push(radiusCondition);
      }
    }

    // Full-text search on the trigger-maintained search_document (GIN index)
    // instead of leading-wildcard ILIKE scans. Each word matches as a prefix.
    const tsQuery = buildPrefixTsQuery(q);
    if (q && !tsQuery) {
      return res.json({ jobs: [], total: 0, page: 1, limit: Math.min(100, Math.max(1, parseInt(req.query.limit) || 20)), next_cursor: null });
    }
    if (tsQuery) {
      conditions.push(`j.search_document @@ to_tsquery('simple', $${paramIdx++})`);
      params.push(tsQuery);
    }

    if (category) {
      conditions.push(`j.category_name = $${paramIdx++}`);
      params.push(category);
    }
    if (city) {
      conditions.push(`j.location_city ILIKE $${paramIdx++} ESCAPE '\\'`);
      params.push(likeContains(city));
    }
    if (state) {
      conditions.push(`j.location_state ILIKE $${paramIdx++} ESCAPE '\\'`);
      params.push(likeContains(state));
    }
    if (country) {
      conditions.push(`j.location_country ILIKE $${paramIdx++} ESCAPE '\\'`);
      params.push(likeContains(country));
    }
    // Valid job statuses (must match values written by jobController state transitions).
    // 'pending' is NOT a real status — removed to prevent silent empty-result filters.
    // Audit fix: the public board only exposes public statuses. Private
    // statuses (draft, negotiating, accepted, etc.) are not filterable here.
    const VALID_JOB_STATUSES = ['draft', 'published', 'matched', 'negotiating', 'accepted', 'in_progress', 'completed', 'cancelled', 'closed'];
    const PUBLIC_JOB_STATUSES = ['published', 'matched', 'completed'];
    if (status && VALID_JOB_STATUSES.includes(status)) {
      if (!PUBLIC_JOB_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Invalid status filter for public job board.' });
      }
      conditions.push(`j.status = $${paramIdx++}`);
      params.push(status);
    } else {
      // Show both 'published' and 'matched' jobs on the public board.
      // 'matched' jobs have at least one bid but are still open for competing bids
      // until the customer explicitly accepts one via assignHelper().
      conditions.push(`j.status IN ('published', 'matched')`);
    }
    const minBudgetCents = min_budget !== undefined && min_budget !== '' && Number.isFinite(Number(min_budget))
      ? Math.round(Number(min_budget) * 100) : null;
    const maxBudgetCents = max_budget !== undefined && max_budget !== '' && Number.isFinite(Number(max_budget))
      ? Math.round(Number(max_budget) * 100) : null;
    if (minBudgetCents !== null) {
      conditions.push(`j.budget_max_cents >= $${paramIdx++}`);
      params.push(minBudgetCents);
    }
    if (maxBudgetCents !== null) {
      conditions.push(`j.budget_min_cents <= $${paramIdx++}`);
      params.push(maxBudgetCents);
    }

    // Keyset pagination for the default newest-first feed: ?cursor=<opaque>
    // avoids deep OFFSET scans. page/limit stay supported for older clients.
    const keysetEligible = !sort || sort === 'newest' || (sort === 'nearest' && !hasGeoFilter);
    const cursor = keysetEligible ? decodeFeedCursor(req.query.cursor) : null;
    if (req.query.cursor && keysetEligible && !cursor) {
      return res.status(400).json({ error: 'Invalid cursor.', code: 'invalid_cursor' });
    }
    if (cursor) {
      conditions.push(`(j.created_at, j.id) < ($${paramIdx}::timestamptz, $${paramIdx + 1}::uuid)`);
      params.push(cursor.createdAt, cursor.id);
      paramIdx += 2;
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(' AND ')}`
      : '';

    const VALID_SORTS = ['', 'budget_high', 'budget_low', 'urgent', 'newest', 'nearest'];
    if (sort && !VALID_SORTS.includes(sort)) {
      return res.status(400).json({ error: `Invalid sort value. Allowed: ${VALID_SORTS.filter(Boolean).join(', ')}` });
    }
    let orderBy = 'j.created_at DESC, j.id DESC';
    if (sort === 'budget_high') orderBy = 'j.budget_max_cents DESC NULLS LAST, j.id DESC';
    if (sort === 'budget_low')  orderBy = 'j.budget_min_cents ASC NULLS LAST, j.id DESC';
    if (sort === 'urgent')      orderBy = 'j.is_urgent DESC, j.created_at DESC, j.id DESC';
    // 'nearest' requires geo params; fall back to newest if coords missing
    if (sort === 'nearest' && hasGeoFilter) orderBy = 'distance_miles ASC NULLS LAST, j.created_at DESC, j.id DESC';

    // Build the distance expression — only computed when we have coords so we
    // don't divide by zero or waste cycles on every normal request.
    const distanceSelect = hasGeoFilter
      ? `, ROUND((ST_Distance(j.location_point, ST_SetSRID(ST_MakePoint($${paramIdx}::float, $${paramIdx + 1}::float), 4326)::geography) / 1609.344)::numeric, 1) AS distance_miles`
      : `, NULL::numeric AS distance_miles`;

    // When geolocation is active, push two extra params (userLng, userLat) for the
    // ST_Distance() call in the SELECT. These are appended AFTER the WHERE params so
    // the count query can reuse `params` unchanged (no distance column there).
    //
    // Param layout (hasGeoFilter = true):
    //   $1 … $(paramIdx-1)  ← WHERE clause params
    //   $paramIdx           ← userLng  (distance SELECT)
    //   $(paramIdx+1)       ← userLat  (distance SELECT)
    //   $(paramIdx+2)       ← limit
    //   $(paramIdx+3)       ← offset
    //
    // Param layout (hasGeoFilter = false):
    //   $1 … $(paramIdx-1)  ← WHERE clause params
    //   $paramIdx           ← limit
    //   $(paramIdx+1)       ← offset
    const selectParams = hasGeoFilter ? [...params, userLng, userLat] : params;
    // "next available index after distance SELECT params" — used for LIMIT/OFFSET
    const limitParamIdx = hasGeoFilter ? paramIdx + 2 : paramIdx;

    const { rows } = await pool.query(`
      SELECT
        j.id, j.title, j.description, j.category_name, j.status,
        j.budget_type, j.budget_min, j.budget_max, j.budget_min_cents, j.budget_max_cents,
        j.currency_code, j.is_urgent,
        j.location_city, j.location_state, j.location_zip, j.location_country,
        j.location_approx_lat, j.location_approx_lng,
        j.created_at, j.expires_at, j.bid_count, j.revision,
        to_char(j.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS feed_cursor_ts,
        u.first_name || ' ' || u.last_name AS client_name
        ${distanceSelect}
      FROM jobs j
      JOIN users u ON j.client_id = u.id
      ${whereClause}
      ORDER BY ${orderBy}
      LIMIT $${limitParamIdx} OFFSET $${limitParamIdx + 1}
    `, [...selectParams, limit, cursor ? 0 : offset]);

    // Exact totals are only computed for page-mode requests; cursor clients
    // page with next_cursor and skip the COUNT(*) scan.
    let total = null;
    if (!cursor && req.query.include_total !== 'false') {
      const { rows: countRows } = await pool.query(`
        SELECT COUNT(*) FROM jobs j JOIN users u ON j.client_id = u.id ${whereClause}
      `, params);
      total = parseInt(countRows[0].count);
    }
    const lastRow = rows[rows.length - 1];
    const nextCursor = keysetEligible && rows.length === limit && lastRow
      ? encodeFeedCursor(lastRow) : null;

    const translatedRows = await translateRecordsForRequest(rows, req, {
      fields: ['title', 'description', 'category_name'],
      contentType: 'job',
    });

    res.json({
      jobs: serializeJobs(translatedRows, { role: 'public' }).map(({ feed_cursor_ts: _cursorTs, ...job }) => job),
      total,
      page: cursor ? null : parseInt(page),
      limit: parseInt(limit),
      next_cursor: nextCursor,
    });
  } catch (err) {
    logger.error('Get jobs error', { error: err.message });
    next(new AppError('Failed to fetch jobs', 500, 'fetch_jobs_failed'));
  }
};

// Get single job by ID
exports.getJob = async (req, res, next) => {
  try {
    const { id } = req.params;

    const { rows } = await pool.query(`
      SELECT
        j.id, j.client_id, j.title, j.description, j.category_name, j.category_id,
        j.budget_type, j.budget_min, j.budget_max, j.urgency, j.is_urgent, j.status,
        j.job_type, j.job_type_label,
        j.location_address, j.location_city, j.location_state, j.location_zip, j.location_country,
        j.location_approx_lat, j.location_approx_lng,
        j.scheduled_date, j.scheduled_time, j.recurrence,
        j.scheduled_start_at, j.scheduled_precision,
        j.budget_min_cents, j.budget_max_cents, j.currency_code,
        j.site_access, j.notes, j.private_notes, j.required_skills,
        j.version, j.revision, j.material_edit_count, j.last_material_edit_at,
        j.requirements, j.media_urls, j.bid_count, j.assigned_helper_id,
        j.preferred_helper_id, j.preferred_helper_name,
        (j.planned_need_id IS NOT NULL) AS from_planned_need,
        CASE WHEN j.status='published' AND j.held_for_helper_id IS NOT NULL AND j.hold_expires_at>CURRENT_TIMESTAMP
          THEN j.hold_expires_at END AS preferred_hold_until,
        COALESCE(j.status='published' AND j.hold_expires_at>CURRENT_TIMESTAMP AND j.held_for_helper_id=$2::uuid,FALSE) AS is_preferred_helper,
        CASE WHEN j.status='published' AND j.hold_expires_at>CURRENT_TIMESTAMP AND j.held_for_helper_id=$2::uuid
          THEN pn.id END AS preferred_offer_id,
        CASE WHEN j.status='published' AND j.hold_expires_at>CURRENT_TIMESTAMP AND j.held_for_helper_id=$2::uuid
          THEN pn.preferred_helper_status END AS preferred_offer_status,
        j.recipient_user_id, j.recipient_name, j.recipient_phone,
        j.site_contact_user_id, j.site_contact_name, j.site_contact_phone,
        j.created_at, j.updated_at, j.expires_at,
        j.started_at, j.completed_at, j.cancelled_at, j.cancellation_reason,
        j.escrow_status, j.accepted_at, j.completion_requested_at,
        j.no_show_at,
        -- G1R2-B2: timeline events the job row alone cannot date. First
        -- change order proposed / first approved, first refund requested
        -- / latest refund executed. Party-only in the serializer.
        LEAST(
          (SELECT MIN(co.created_at) FROM work_agreement_change_orders co
             JOIN work_agreements wa ON wa.id = co.agreement_id
            WHERE wa.job_id = j.id),
          (SELECT MIN(cr.created_at) FROM job_change_requests cr
            WHERE cr.job_id = j.id)
        ) AS change_order_proposed_at,
        LEAST(
          (SELECT MIN(co.decided_at) FROM work_agreement_change_orders co
             JOIN work_agreements wa ON wa.id = co.agreement_id
            WHERE wa.job_id = j.id AND co.status = 'approved'),
          (SELECT MIN(cr.decided_at) FROM job_change_requests cr
            WHERE cr.job_id = j.id AND cr.status = 'accepted')
        ) AS change_order_approved_at,
        -- G1R3-B4: the timeline events the first aggregates omitted.
        -- Rejected change orders (both change systems), first dispute
        -- opened, and first accepted reschedule (job-level proposals
        -- and appointment-level requests). Party-only in the
        -- serializer, like the aggregates above.
        LEAST(
          (SELECT MIN(co.decided_at) FROM work_agreement_change_orders co
             JOIN work_agreements wa ON wa.id = co.agreement_id
            WHERE wa.job_id = j.id AND co.status = 'rejected'),
          (SELECT MIN(cr.decided_at) FROM job_change_requests cr
            WHERE cr.job_id = j.id AND cr.status = 'declined')
        ) AS change_order_rejected_at,
        (SELECT MIN(COALESCE(d.opened_at, d.created_at)) FROM disputes d
          WHERE d.job_id = j.id) AS dispute_opened_at,
        LEAST(
          (SELECT MIN(rp.decided_at) FROM job_reschedule_proposals rp
            WHERE rp.job_id = j.id AND rp.status = 'accepted'),
          (SELECT MIN(arr.responded_at) FROM appointment_reschedule_requests arr
             JOIN appointments ap ON ap.id = arr.appointment_id
            WHERE ap.job_id = j.id AND arr.status = 'accepted')
        ) AS rescheduled_at,
        (SELECT MIN(mma.created_at) FROM money_movement_approvals mma
          WHERE mma.movement_type = 'job_refund'
            AND mma.payload ->> 'jobId' = j.id::text) AS refund_requested_at,
        (SELECT MAX(mma.decided_at) FROM money_movement_approvals mma
          WHERE mma.movement_type = 'job_refund' AND mma.status = 'executed'
            AND mma.payload ->> 'jobId' = j.id::text) AS refund_issued_at,
        j.attendance_confirmed_at,
        j.completion_requested_at + make_interval(hours => ${HELPER_COMPLETION_CONFIRM_HOURS_SQL}) AS completion_auto_confirm_at,
        j.payment_rail, j.settlement_currency, j.location_country_code, j.timezone,
        u.first_name || ' ' || u.last_name AS client_name,
        h.first_name || ' ' || h.last_name AS helper_name
      FROM jobs j
      JOIN users u ON j.client_id = u.id
      LEFT JOIN users h ON j.assigned_helper_id = h.id
      LEFT JOIN planned_needs pn ON pn.id=j.planned_need_id AND pn.published_job_id=j.id
      WHERE j.id = $1 AND j.deleted_at IS NULL
    `, [id,req.user?.id || null]);

    if (rows.length === 0) {
      throw new AppError('Job not found', 404, 'job_not_found');
    }

    const job = rows[0];
    // Audit fix: IDOR. Full address, escrow status, private notes, and client
    // details are only for the client, the assigned helper, or an admin.
    const role = viewerRole(job, req.user);
    // D-1432 (P1-1): a signed-in user who is not a party to the job
    // (owner, assigned helper, linked recipient/site contact, admin) may
    // read it only while it is publicly listed, and only in the redacted
    // public shape (serializer strips PARTY_ONLY). A non-public job is a
    // 404 to strangers. The public shape is what the bidding flow needs:
    // JobDetailPage is the bid surface and the public page sends signed-in
    // users there, so blocking non-parties outright would break bidding.
    // G5-14 (271): a crewing business member with message reply access on the
    // helper's business is a party for reading purposes, so resolve that
    // before the 404 below. Otherwise crew could not open an assigned job
    // once it left the published/matched states (in_progress, completed).
    const canMessage = role === 'owner' || role === 'helper' || role === 'admin'
      ? true
      : (req.user?.id ? await canCrewMessageJob(job, req.user.id) : false);
    if (role === 'public' && !canMessage && job.status !== 'published' && job.status !== 'matched') {
      throw new AppError('Job not found', 404, 'job_not_found');
    }
    const result = serializeJob(job, { role });
    result.can_message_job = canMessage;
    // The viewer-specific offer summary never discloses the held helper's
    // identity to other helpers browsing this job.
    if (job.from_planned_need && !job.is_preferred_helper && role !== 'owner' && role !== 'admin') {
      delete result.preferred_helper_id;
      delete result.preferred_helper_name;
      delete result.preferred_offer_id;
      delete result.preferred_offer_status;
    }
    // G4R2-B6: the other party needs the pending self-report to confirm
    // or reject it; party-only, absent when none is pending.
    if (role === 'owner' || role === 'helper' || role === 'admin') {
      try {
        const { rows: reportRows } = await pool.query(
          `SELECT id AS report_id, reporter_id, subject_id, reason, created_at
             FROM job_no_show_reports
            WHERE job_id = $1 AND status = 'pending'
            ORDER BY created_at DESC LIMIT 1`, [id]);
        result.no_show_pending_report = reportRows[0]
          ? { ...reportRows[0], status: 'pending' } : null;
      } catch { result.no_show_pending_report = null; }
    }
    if (role === 'owner' || role === 'admin') {
      const etag = jobEtag(job);
      if (etag) res.set('ETag', etag);
      result.can_edit = role === 'owner'
        ? jobStatusPolicy.isOwnerEditable(job.status)
        : jobStatusPolicy.isAdminEditable(job.status);
    }

    const translatedJob = await translateRecordForRequest(result, req, {
      fields: ['title', 'description', 'category_name'],
      contentType: 'job',
    });

    res.json(translatedJob);
  } catch (err) {
    next(err);
  }
};

// Guest pages receive only fields that are safe to publish and index.
exports.getPublicJob = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { rows } = await pool.query(`
      SELECT
        j.id, j.title, j.description, j.category_name, j.status,
        j.budget_min, j.budget_max,
        j.location_city, j.location_state,
        j.scheduled_date, j.created_at, j.expires_at,
        j.media_urls
      FROM jobs j
      JOIN users u ON u.id = j.client_id
      WHERE j.id = $1
        AND j.deleted_at IS NULL
        AND u.is_active = TRUE
        AND u.deleted_at IS NULL
        AND u.email_verified = TRUE
        AND u.onboarding_completed = TRUE
        AND j.status IN ('published', 'matched')
        AND (j.expires_at IS NULL OR j.expires_at > NOW())
      LIMIT 1
    `, [id]);

    if (rows.length === 0) throw new AppError('Job not found', 404, 'job_not_found');

    let media = rows[0].media_urls;
    if (typeof media === 'string') {
      try { media = JSON.parse(media); } catch { media = []; }
    }
    media = Array.isArray(media)
      ? media.filter((item) => item && typeof item.url === 'string' && /^https?:\/\//i.test(item.url))
        .map((item) => ({ url: item.url, type: item.type || 'image' }))
        .slice(0, 10)
      : [];

    const publicJob = {
      id: rows[0].id,
      title: rows[0].title,
      description: rows[0].description,
      category_name: rows[0].category_name,
      status: rows[0].status,
      budget_min: rows[0].budget_min,
      budget_max: rows[0].budget_max,
      location_city: rows[0].location_city,
      location_state: rows[0].location_state,
      scheduled_date: rows[0].scheduled_date,
      created_at: rows[0].created_at,
      expires_at: rows[0].expires_at,
      media,
    };

    const translatedJob = await translateRecordForRequest(publicJob, req, {
      fields: ['title', 'description', 'category_name'],
      contentType: 'job',
    });
    return res.json({ job: translatedJob });
  } catch (err) {
    return next(err);
  }
};

// ── Editing ─────────────────────────────────────────────────────────────────
// PATCH /api/jobs/:id  — JSON Merge Patch (RFC 7396): null clears a field.
//   Requires If-Match (ETag from GET) or body.expected_version (428 otherwise).
// PUT   /api/jobs/:id  — legacy partial update: null/empty values are ignored.
//   Preconditions are optional for backward compatibility.
// Both share services/jobEditService (status gate, validation, revisions,
// bid reconfirmation, outbox). See docs/job-editing.md.
function readPrecondition(req) {
  const ifMatch = parseIfMatch(req.get ? req.get('If-Match') : null, req.params.id);
  if (Number.isNaN(ifMatch)) {
    throw new AppError('If-Match header is malformed', 400, 'invalid_precondition', { version: 'invalid' });
  }
  if (ifMatch !== null) return { expectedVersion: ifMatch, preconditionSource: 'if-match' };
  const bodyVersion = req.body?.expected_version;
  if (bodyVersion !== undefined && bodyVersion !== null && bodyVersion !== '') {
    const n = Number(bodyVersion);
    if (!Number.isInteger(n) || n < 1) {
      throw new AppError('expected_version must be a positive integer', 422, 'validation_failed', { expected_version: 'invalid' });
    }
    return { expectedVersion: n, preconditionSource: 'body' };
  }
  return { expectedVersion: null, preconditionSource: null };
}

function sendJobEditError(err, res, next) {
  if (err && err.etag) res.set('ETag', err.etag);
  return next(err);
}

async function handleJobEdit(req, res, next, mode) {
  try {
    const { expectedVersion, preconditionSource } = readPrecondition(req);
    if (mode === 'merge' && expectedVersion === null) {
      throw new AppError('Send If-Match or expected_version with job edits.', 428, 'precondition_required',
        { version: 'required' });
    }
    const idempotencyKey = getClientRequestId(req);
    if (idempotencyKey === false) {
      throw new AppError('Idempotency-Key must be a UUID', 422, 'validation_failed', { idempotency_key: 'invalid' });
    }
    const result = await applyJobEdit({
      jobId: req.params.id,
      actor: { id: req.user.id, role: req.user.role },
      input: req.body,
      mode,
      expectedVersion,
      preconditionSource,
      source: 'owner',
      idempotencyKey: idempotencyKey || null,
      requestId: req.id || req.get?.('X-Request-Id') || null,
    });
    const etag = jobEtag(result.job);
    if (etag) res.set('ETag', etag);
    if (result.replayed) res.set('Idempotent-Replayed', 'true');
    const body = serializeJob(result.job, { role: 'owner' });
    return res.json({
      ...body,
      job: body,
      changed_fields: Object.keys(result.changes || {}),
      material_change: Boolean(result.material),
      bids_flagged_for_reconfirm: result.bidsFlagged || 0,
    });
  } catch (err) {
    return sendJobEditError(err, res, next);
  }
}

exports.updateJob = (req, res, next) => handleJobEdit(req, res, next, 'legacy');
exports.patchJob = (req, res, next) => handleJobEdit(req, res, next, 'merge');

// GET /api/jobs/:id/revisions — owner/admin see everything; bidders see
// material changes without private fields.
exports.getJobRevisions = async (req, res, next) => {
  try {
    const result = await listJobRevisions({
      jobId: req.params.id,
      viewer: req.user,
      limit: req.query.limit,
      before: req.query.before,
    });
    return res.json({ revisions: result.revisions, next_before: result.next_before });
  } catch (err) {
    return next(err);
  }
};


// Assign a helper to a job by accepting a specific bid
async function assertHelperCanBeHired(client, helperId) {
  const accessFlags = require('../services/access/flags');
  const mode = accessFlags.helperEnforcement();
  if (mode === 'off') return;
  const decision = await require('../services/access/accessService').can(helperId, 'helper.offer_services', undefined, client);
  if (decision.allowed) return;
  if (mode === 'shadow') {
    logger.warn('access.shadow_mismatch', { capability: 'helper.offer_services', route: 'jobs.assign', capabilityAllowed: false, reason: decision.reason });
    return;
  }
  throw new AppError('This helper cannot take new work right now. Choose another bid.', 409, 'helper_access_inactive');
}

exports.assignHelper = async (req, res, next) => {
  try {
    // bid_id is always required.
    // scheduled_start / scheduled_end are optional ISO strings provided by the
    // BidAcceptanceModal when the customer picks an exact time slot.
    // payment_method is required: 'oxsteed' or 'off_platform'
    const { bid_id, scheduled_start, scheduled_end } = req.body;
    // payment_rail (stripe | credit | offline) when the rail engine is on;
    // otherwise the legacy payment_method (oxsteed | off_platform).
    const { rail: requestedRail, paymentMethod: payment_method } = paymentRails.paymentMethodForRequest(req.body);
    // Optional optimistic-concurrency guard: the job version the customer saw.
    const jobPrecondition = readPrecondition({
      get: (name) => (req.get ? req.get(name) : undefined),
      params: { id: null },
      body: { expected_version: req.body?.expected_job_version },
    });
    const expectedJobVersion = jobPrecondition.expectedVersion === '*' ? null : jobPrecondition.expectedVersion;

    if (!bid_id) {
      throw new AppError('bid_id is required', 400, 'missing_field', {
        bid_id: 'bid_id is required'
      });
    }

    if (!payment_method || !['oxsteed', 'off_platform'].includes(payment_method)) {
      throw new AppError('payment_method must be oxsteed or off_platform', 400, 'invalid_payment_method', {
        payment_method: 'Must be oxsteed or off_platform'
      });
    }

    if (payment_method === 'oxsteed' && requestedRail !== 'credit' && !platformJobPaymentsEnabled()) {
      throw new AppError(
        'Protected OxSteed job payments are coming soon. Use direct customer-helper payment for now.',
        503,
        'platform_job_payments_coming_soon'
      );
    }

    // Validate customer-chosen times if provided
    const customerStart = scheduled_start ? new Date(scheduled_start) : null;
    const customerEnd   = scheduled_end   ? new Date(scheduled_end)   : null;
    if ((customerStart && isNaN(customerStart.getTime())) ||
        (customerEnd   && isNaN(customerEnd.getTime()))) {
      throw new AppError('Invalid scheduled_start or scheduled_end', 400, 'validation_failed', {
        scheduled_start: 'Must be a valid ISO timestamp',
      });
    }
    if (customerStart && customerEnd && customerEnd <= customerStart) {
      throw new AppError('scheduled_end must be after scheduled_start', 400, 'validation_failed', {
        scheduled_end: 'Must be after scheduled_start',
      });
    }

    // Bonus tender spent inside the hire (its own transaction);
    // if the hire rolls back after the spend, restore it in full
    // so a failed hire never burns the customer's bonus.
    let bonusSpent = null;
    let result;
    try {
    result = await withTransaction(pool, async (client) => {
      // 1. Lock order is always jobs → bids (same as job edits, bid creation,
      //    and reconfirmation) so concurrent edit/accept cannot deadlock and an
      //    edit can never slip in between reading and accepting the terms.
      const bidRef = await client.query('SELECT job_id FROM bids WHERE id = $1', [bid_id]);
      if (bidRef.rows.length === 0) {
        throw new AppError('Bid not found', 404, 'bid_not_found');
      }
      const lockedJob = await lockJob(client, bidRef.rows[0].job_id);
      if (!lockedJob || lockedJob.deleted_at) {
        throw new AppError('Bid not found', 404, 'bid_not_found');
      }
      const bidLookup = await client.query(
        `SELECT id, job_id, helper_id, status, eta_hours, amount, amount_cents,
                job_revision, needs_reconfirm, expires_at, currency_code, updated_at
           FROM bids WHERE id = $1 AND job_id = $2 FOR UPDATE`,
        [bid_id, lockedJob.id]
      );
      if (bidLookup.rows.length === 0) {
        throw new AppError('Bid not found', 404, 'bid_not_found');
      }
      const bid = {
        ...bidLookup.rows[0],
        client_id: lockedJob.client_id,
        job_status: lockedJob.status,
        title: lockedJob.title,
        scheduled_start_at: lockedJob.scheduled_start_at,
        scheduled_precision: lockedJob.scheduled_precision,
        location_address: lockedJob.location_address,
        location_city: lockedJob.location_city,
        location_state: lockedJob.location_state,
      };

      if (String(bid.client_id) !== String(req.user.id)) {
        throw new AppError('Not authorized to accept bids on this job', 403, 'forbidden');
      }

      if (expectedJobVersion !== null && Number(lockedJob.version) !== Number(expectedJobVersion)) {
        const err = new AppError('The job changed since you loaded it. Review the latest details first.',
          jobPrecondition.preconditionSource === 'if-match' ? 412 : 409,
          jobPrecondition.preconditionSource === 'if-match' ? 'precondition_failed' : 'version_conflict',
          { version: 'version_conflict' });
        err.etag = jobEtag(lockedJob);
        throw err;
      }

      if (!jobStatusPolicy.isAcceptable(bid.job_status)) {
        throw new AppError('Job is not in a state that allows bid acceptance', 409, 'invalid_job_state');
      }

      // A bid placed before a material edit must be reconfirmed by the helper
      // so the hire always matches terms the helper actually agreed to.
      if (bid.needs_reconfirm || (bid.job_revision != null && Number(bid.job_revision) < Number(lockedJob.revision))) {
        throw new AppError('This helper must reconfirm their bid after your latest changes.', 409, 'bid_needs_reconfirm');
      }
      if (bid.status === 'pending' && bid.expires_at && new Date(bid.expires_at).getTime() < Date.now()) {
        throw new AppError('This bid has expired.', 409, 'bid_expired');
      }

      // Acceptance is consent to the reviewed price and revision, regardless
      // of client version. A caller that omitted them must reload and review.
      const expectedAmount=req.body.expected_bid_amount_cents;
      const expectedCurrency=req.body.expected_bid_currency;
      const expectedUpdated=req.body.expected_bid_updated_at;
      const currency=bid.currency_code||lockedJob.settlement_currency||lockedJob.currency_code;
      if (expectedAmount==null || expectedCurrency==null || !expectedUpdated
          || !Number.isSafeInteger(Number(expectedAmount)) || Number(expectedAmount)<=0
          || Number(expectedAmount)!==Number(bid.amount_cents) || expectedCurrency!==currency
          || !bid.updated_at || new Date(expectedUpdated).getTime()!==new Date(bid.updated_at).getTime()) {
        throw new AppError('The bid changed or has not been reviewed. Reload the bid and review the latest amount and terms before accepting.',409,'bid_changed');
      }

      // Progressive access (WP-026): a helper whose access was suspended or
      // revoked after bidding cannot be hired. Re-read inside the lock.
      await assertHelperCanBeHired(client, bid.helper_id);

      // 1a. Availability (Group 4 Slice D, items 171-174): the hire must
      // respect the helper's working hours, time-off/travel blocks, booking
      // buffer, and daily job limit. The BidAcceptanceModal picker only
      // reads free slots; the server re-validates here so a slot taken
      // since the picker (or a job schedule outside working hours) fails
      // the hire with a clear 409 instead of silently double-booking.
      // The appointments advisory lock serializes concurrent hires for
      // this helper; the capacity trigger stays the backstop on the
      // appointment insert. No schedule on the job means the placeholder
      // appointment below, which is not a real commitment, so nothing is
      // checked in that case.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`appointments:${bid.helper_id}`]);
      const hireEtaMinutes = Math.min(480, Math.max(15, Math.round((parseFloat(bid.eta_hours) || 1) * 60)));
      let hireWindow = null;
      if (customerStart) {
        hireWindow = { start: customerStart, end: customerEnd || new Date(customerStart.getTime() + 60 * 60_000), kind: 'slot' };
      } else if (bid.scheduled_start_at) {
        const scheduledStart = bid.scheduled_start_at instanceof Date
          ? bid.scheduled_start_at
          : new Date(bid.scheduled_start_at);
        hireWindow = {
          start: scheduledStart,
          end: new Date(scheduledStart.getTime() + hireEtaMinutes * 60_000),
          // Date-only schedules carry no meaningful clock time (migration
          // 760 stores them at 09:00 UTC), so they get a day-level check.
          kind: bid.scheduled_precision === 'datetime' ? 'slot' : 'day',
        };
      }
      if (hireWindow) {
        const availabilityService = require('../services/helperAvailabilityService');
        const helperTimeZone = await availabilityService.getHelperTimeZone(client, bid.helper_id);
        let slotCheck;
        if (hireWindow.kind === 'slot') {
          slotCheck = await availabilityService.isSlotFree(bid.helper_id, hireWindow.start.toISOString(), hireWindow.end.toISOString(), client, helperTimeZone);
        } else {
          slotCheck = await availabilityService.isDateAvailable(bid.helper_id, availabilityService.zonedDateStr(hireWindow.start, helperTimeZone), client);
        }
        if (!slotCheck.free) {
          if (slotCheck.reason === 'daily_capacity') throw new AppError('This helper has reached their daily booking limit for that day.', 409, 'helper_daily_capacity');
          throw new AppError('This helper is not available at that time.', 409, 'helper_unavailable', { reason: slotCheck.reason });
        }
      }

      // 2. Accept the bid atomically - only succeeds if it is still pending
      const acceptResult = await client.query(
        `UPDATE bids SET status = 'accepted', updated_at = NOW(), hire_provenance_id = gen_random_uuid()
         WHERE id = $1 AND status = 'pending'
         RETURNING *`,
        [bid_id]
      );

      if (acceptResult.rows.length === 0) {
        throw new AppError('Bid is no longer pending. It may have been withdrawn or already accepted.', 409, 'bid_no_longer_pending');
      }

      const acceptedBid = serializeBid(acceptResult.rows[0]);

      // 2a. Validate and set payment method + cancellation policy
      // Fetch helper's cancellation policies
      const helperPoliciesResult = await client.query(
        `SELECT * FROM helper_cancellation_policies WHERE helper_id = $1`,
        [bid.helper_id]
      );

      let helperPolicies = helperPoliciesResult.rows[0];

      // If helper has no policies, create launch defaults: direct payment enabled,
      // platform-managed OxSteed payments disabled until protected payments launch.
      if (!helperPolicies) {
        const insertResult = await client.query(
          `INSERT INTO helper_cancellation_policies (helper_id, oxsteed_enabled, custom_enabled, custom_policy)
           VALUES ($1, FALSE, TRUE, $2)
           RETURNING *`,
          [
            bid.helper_id,
            JSON.stringify({
              terms: 'Customer and helper arrange payment directly. OxSteed does not collect or hold job payment yet.',
              payment_mode: 'direct',
            }),
          ]
        );
        helperPolicies = insertResult.rows[0];
      }

      // Validate that the selected payment method is enabled
      if (payment_method === 'oxsteed' && !helperPolicies.oxsteed_enabled) {
        throw new AppError('Helper does not accept OxSteed payments', 400, 'payment_method_not_enabled');
      }

      // Direct customer-helper payment is a launch-safe default, so we keep it
      // available even if older helper policy rows were created before the
      // long-term payment model was finalized.
      if (payment_method === 'off_platform' && !helperPolicies.custom_enabled) {
        helperPolicies.custom_enabled = true;
      }

      // Build cancellation policy based on payment method
      let cancellationPolicy = {};

      if (payment_method === 'oxsteed') {
        // 10% of the bid in minor units, capped per currency near a
        // $100 equivalent (D-2178), never a flat 10000 minor units.
        const { feeCapMinorForCurrency } = require('../services/cancellationFeeSchedule');
        const { minorUnitsPerMajor } = require('../utils/currencyPrecision');
        const bidCurrency = acceptedBid.currency_code || null;
        const bidCents = acceptedBid.amount_cents
          ?? Math.round(Number(acceptedBid.amount) * minorUnitsPerMajor(bidCurrency));
        const feeCap = Math.min(Math.round(bidCents * 0.1), feeCapMinorForCurrency(bidCurrency));
        cancellationPolicy = {
          type: 'oxsteed',
          currency: bidCurrency,
          fee_cap_cents: feeCap,
          timing_rules: {
            '3plus_days_before': 0,
            '24h_to_3days_before': Math.round(feeCap * 0.5),
            'less_than_24h': feeCap
          }
        };
      } else {
        // off_platform
        cancellationPolicy = {
          type: 'custom',
          custom_policy: helperPolicies.custom_policy || {}
        };
      }

      // Update bid with payment method and cancellation policy
      await client.query(
        `UPDATE bids SET
          payment_method = $1,
          cancellation_policy = $2,
          updated_at = NOW()
         WHERE id = $3`,
        [payment_method, JSON.stringify(cancellationPolicy), bid_id]
      );

      // 3. Reject all other pending bids for this job
      const { rows: rejectedBids } = await client.query(
        `UPDATE bids SET status = 'rejected', updated_at = NOW(), auto_rejected_hire_id = (SELECT hire_provenance_id FROM bids WHERE id = $2)
         WHERE job_id = $1 AND id != $2 AND status = 'pending'
         RETURNING id, helper_id`,
        [bid.job_id, bid_id]
      );

      // 4. Update the job: assign the helper and move to accepted status.
      // D-474 (283, G5-36): the version bump makes the assignment visible
      // in the job's revision history (JobDetailPage shows it once
      // version > 1); the revision row below is the durable audit event.
      const jobResult = await client.query(
        `UPDATE jobs SET
           assigned_helper_id = $1,
           status = 'accepted',
           version = version + 1,
           updated_at = NOW()
         WHERE id = $2 AND client_id = $3
         AND status::text = ANY($4::text[])
         RETURNING *`,
        [bid.helper_id, bid.job_id, req.user.id, [...jobStatusPolicy.ACCEPTABLE_STATUSES]]
      );

      if (jobResult.rows.length === 0) {
        throw new AppError('Job not found or cannot be assigned', 409, 'state_conflict');
      }

      // D-474 (283, G5-36): who held the job, who moved it, and when.
      // `assignHelper` previously wrote no revision/audit row, so "who
      // moved this job to me?" had no answer. The row is material, so the
      // assigned helper (bidder role) sees it through the existing
      // GET /jobs/:id/revisions read path and JobRevisionHistory; source is
      // 'owner' (the job's client performed the assignment) because the
      // job_revisions CHECK admits only
      // owner/admin/rollback/change_order/system.
      await client.query(
        `INSERT INTO job_revisions
           (job_id, version, revision, is_material, source, actor_id, actor_role, reason, changes, snapshot,
            request_id, idempotency_key)
         VALUES ($1, $2, $3, TRUE, 'owner', $4, $5, 'Helper assigned via accepted bid', $6::jsonb, NULL, NULL, NULL)`,
        [bid.job_id, jobResult.rows[0].version, jobResult.rows[0].revision, req.user.id,
         req.user.role || 'client',
         JSON.stringify({ assigned_helper_id: { from: lockedJob.assigned_helper_id || null, to: bid.helper_id } })]
      );

      // 4a. Record (and, with the rail engine on, enforce) the payment rail.
      const railResult = await paymentRails.applyAcceptance(client, {
        job: jobResult.rows[0],
        bid: acceptedBid,
        customerId: req.user.id,
        paymentMethod: payment_method,
        requestedRail,
        body: req.body,
        isImpersonated: Boolean(req.isImpersonated),
        onBonusSpent: (spent) => { bonusSpent = spent; },
      });

      // 5. Auto-create a calendar appointment for the accepted job.
      //    Uses ON CONFLICT DO NOTHING (via idx_appointments_job_unique) so
      //    retrying assignHelper never produces duplicate calendar events.
      //
      //    Scheduled time logic:
      //      • If the job has a scheduled_date, combine it with scheduled_time
      //        (or default 09:00) to get the appointment start.
      //      • Otherwise use NOW() + 7 days at 09:00 as a placeholder; the
      //        helper can reschedule from the calendar once they discuss timing.
      //
      //    Duration: bid.eta_hours → minutes (clamped to 15–480).
      try {
        const jobRow = bid;

        let apptStart, apptEnd;

        if (hireWindow) {
          // Resolved and availability-checked before the bid was accepted
          // (step 1a); reuse the same window so the appointment matches
          // the checked time exactly.
          apptStart = hireWindow.start;
          apptEnd = hireWindow.end;
        } else {
          // No schedule on the job — default to a week from now at 09:00 UTC.
          // Helper to clamp ETA → minutes (15…480) for appointment duration
          const etaToMinutes = (h) => {
            const n = parseFloat(h) || 1;
            return Math.min(480, Math.max(15, Math.round(n * 60)));
          };
          apptStart = new Date();
          apptStart.setUTCDate(apptStart.getUTCDate() + 7);
          apptStart.setUTCHours(9, 0, 0, 0);
          apptEnd = new Date(apptStart.getTime() + etaToMinutes(acceptedBid.eta_hours) * 60_000);
        }

        const durationMinutes = Math.round((apptEnd - apptStart) / 60_000);

        const locationAddress =
          jobRow.location_address ||
          [jobRow.location_city, jobRow.location_state].filter(Boolean).join(', ') ||
          null;

        // Savepoint: a failed insert (e.g. the helper already has an
        // appointment in that slot) would otherwise abort the whole
        // transaction, and COMMIT would silently roll the hire back while the
        // API still answered 200.
        await client.query('SAVEPOINT assign_appointment');
        await client.query(
          `INSERT INTO appointments (
              customer_id, helper_id, job_id,
              service_description,
              scheduled_start_time, scheduled_end_time,
              estimated_duration_minutes,
              location_address,
              status, source, created_by_user_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'confirmed', 'job', $1)
           ON CONFLICT (job_id) WHERE job_id IS NOT NULL DO NOTHING`,
          [
            bid.client_id,       // customer_id / created_by
            bid.helper_id,
            bid.job_id,
            jobRow.title,
            apptStart,
            apptEnd,
            durationMinutes,
            locationAddress,
          ]
        );
        await client.query('RELEASE SAVEPOINT assign_appointment');
      } catch (apptErr) {
        // Non-fatal: log but never let appointment creation break bid acceptance
        await client.query('ROLLBACK TO SAVEPOINT assign_appointment').catch(() => {});
        if (['helper_daily_capacity','helper_travel_conflict'].includes(apptErr?.constraint)) {
          throw new AppError(apptErr.constraint,409,apptErr.constraint);
        }
        logger.warn('Failed to auto-create calendar appointment for accepted job', {
          jobId: bid.job_id,
          helperId: bid.helper_id,
          error: apptErr?.message,
        });
      }

      // Set financials inside the transaction for atomicity.
      // Validate bid amount is present before accepting a protected payment.
      if (payment_method === 'oxsteed') {
        if (!acceptedBid?.amount || Number(acceptedBid.amount) <= 0) {
          throw new AppError('Bid amount is required to accept', 400, 'validation_failed', {
            amount: 'Valid bid amount required'
          });
        }
        if (!railResult.skipLegacyFinancials) {
          const { setFinancials } = require('../models/jobModel');
          await setFinancials(jobResult.rows[0].id, Number(acceptedBid.amount), false, client);
        }
      } else if (!railResult.skipLegacyFinancials) {
        // Review P1-2-F11: record the agreed price for every accepted bid,
        // not just protected payments. Tier-3 escrow funding (POST
        // /payments/intent) requires jobs.job_value; without it a customer
        // who accepted a bid off_platform can never fund escrow once
        // protected payments launch. Pure bookkeeping: no money moves here
        // and no platform fee is implied for direct customer-helper payment.
        const agreedCents = acceptedBid?.amount_cents ?? Math.round(Number(acceptedBid?.amount) * 100);
        if (Number.isSafeInteger(agreedCents) && agreedCents > 0) {
          await client.query(
            `UPDATE jobs SET job_value = $1, job_value_cents = $2, updated_at = NOW() WHERE id = $3`,
            [agreedCents / 100, agreedCents, jobResult.rows[0].id]
          );
        }
      }
      if (payment_method === 'oxsteed' && !railResult.skipLegacyCollateral) {

        // Phase 5 — Credit Everywhere (locked decision #2): hybrid jobs.
        // Hold the customer's Credit as escrow collateral via the shared
        // adapter (surface=jobs, mode=hold). This is collateral backing the
        // platform escrow — not a rename of the existing escrow flow.
        // Fail-closed: if the Credit hold fails, bid acceptance rolls back.
        const { spendWithCredit } = require('../services/creditSpendAdapter');
        const collateral = await spendWithCredit({
          client,
          participantRef: { type: 'helper', subjectId: String(bid.helper_id) },
          customerId: req.user.id,
          // Bonus tender already paid part of the price; collateral
          // backs only the cash remainder the card will charge.
          amountCents: Math.max(1, (acceptedBid.amount_cents ?? Math.round(Number(acceptedBid.amount) * 100))
            - (railResult.bonusMinor || 0)),
          currency: railResult.currency || 'USD',
          surface: 'jobs',
          mode: 'hold',
          referenceType: 'job_escrow_collateral',
          referenceId: String(bid.job_id),
          // Fix round 10 MED (handback phantom): scope the
          // collateral key to the accepted bid, like the Credit
          // payment hold key. The adapter's deterministic
          // per-job key replayed against the RELEASED first-hire
          // hold after a hand-back, so the replacement hire
          // failed the replay-match check and rolled back; the
          // terminal hold row still occupied the job's
          // collateral identity. A bid row is accepted at most
          // once, so the bid is a sound hire epoch, and a
          // rolled-back hire leaves no hold behind to replay.
          idempotencyKey: `credit-spend:jobs:job_escrow_collateral:${bid.job_id}:${bid_id}`,
          isImpersonated: Boolean(req.isImpersonated),
          metadata: { bidId: String(bid_id), jobTitle: bid.title },
        });
        // Fail closed on a replayed terminal hold: the metadata
        // pointer must never name collateral that reserves
        // nothing.
        if (!collateral.hold?.hold?.id || collateral.hold.hold.status !== 'active') {
          throw new AppError('Credit collateral hold could not be placed', 409, 'credit_collateral_hold_invalid');
        }
        await client.query(
          `UPDATE jobs SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
            WHERE id = $1`,
          [bid.job_id, JSON.stringify({ creditCollateralHoldId: collateral.hold?.hold?.id || null,
            creditCollateralKey: collateral.idempotencyKey })]
        );
      }

      // G1-B1 (D-719): the job's own payment/collateral hold supersedes the
      // planned-need hold, so release the need's holds here, inside the hire
      // transaction, whatever the payment method (a Stripe-paid hire also
      // spends the earmark). A release failure rolls the hire back: the
      // customer must never end up double-held for one job. No-op when no
      // need published this job.
      const { releasePlannedNeedCreditHoldsForJob } = require('../services/plannedNeedCreditHoldService');
      await releasePlannedNeedCreditHoldsForJob(client, {
        jobId: bid.job_id,
        reason: 'job_accepted',
        actorUserId: req.user.id,
      });

      const { rows: finalJobRows } = await client.query('SELECT * FROM jobs WHERE id = $1', [jobResult.rows[0].id]);
      const { emitDomainEvent, jobEventProps } = require('../growth/emit');
      await emitDomainEvent(client, 'job.assigned', jobEventProps(finalJobRows[0] || jobResult.rows[0]), { userId: req.user.id, req });
      return { job: finalJobRows[0] || jobResult.rows[0], bid: acceptedBid, rejectedBids, bonusMinor: railResult.bonusMinor || 0 };
    }, 'assign_helper');
    } catch (hireErr) {
      if (bonusSpent?.amountMinor > 0) {
        const bonusTender = require('../services/bonusTenderService');
        await bonusTender.restoreBonusTenderFull({
          userId: bonusSpent.userId, currencyCode: bonusSpent.currencyCode,
          referenceType: 'job', referenceId: bonusSpent.jobId,
          reason: 'hire_failed',
        }).catch(() => null);
      }
      throw hireErr;
    }

    const acceptedEtag = jobEtag(result.job);
    if (acceptedEtag) res.set('ETag', acceptedEtag);
    res.status(200).json({
      message: 'Bid accepted and helper assigned',
      job: serializeJob(result.job, { role: 'owner' }),
      bid: result.bid,
      bonus_paid_minor: result.bonusMinor || 0,
    });
    // Growth Center attribution (decision 2): hiring a business's helper.
    attributePromotionJobHire(req, { helperUserId: result.bid.helper_id, jobId: result.job.id });

    // H-7: tell every bidder's open pages their bid changed (accepted for the
    // hired helper, rejected for the rest). A nudge only: pages re-fetch.
    try {
      const socketService = require('../services/socketService');
      const nudges = [
        { helperId: result.bid.helper_id, bidId: result.bid.id, status: 'accepted' },
        ...(result.rejectedBids || []).map((row) => ({ helperId: row.helper_id, bidId: row.id, status: 'rejected' })),
      ];
      for (const nudge of nudges) {
        socketService.broadcastToUser(nudge.helperId, 'bid:updated', {
          bidId: nudge.bidId, jobId: result.job.id, status: nudge.status,
        });
      }
    } catch (nudgeErr) {
      logger.warn('Failed to nudge bidders after hire', { error: nudgeErr.message });
    }

    // Notify the hired helper (non-blocking, after response)
    try {
      await sendNotification({
        userId: result.bid.helper_id,
        type: 'bid_accepted',
        data: {
          job_id: result.job.id,
          bid_id: result.bid.id,
          job_title: result.job.title,
          client_name: result.job.client_name,
        },
        action_url: `/jobs/${result.job.id}`,
      });
    } catch (notifErr) {
      logger.warn('Failed to send hire notification to helper', { error: notifErr.message });
    }

    // G4R-A1 (D-2015): losing bidders get a persistent notification too,
    // not only the socket nudge above. Idempotent per bid, so a replayed
    // hire cannot stack copies.
    try {
      const { notifyRejectedBidders } = require('../services/rejectedBidNotifications');
      await notifyRejectedBidders({
        rejectedBids: result.rejectedBids,
        jobId: result.job.id,
        jobTitle: result.job.title,
        reason: 'hire',
      });
    } catch (notifErr) {
      logger.warn('Failed to notify rejected bidders after hire', { error: notifErr.message });
    }
  } catch (err) {
    if (err?.etag && !res.headersSent) res.set('ETag', err.etag);
    next(err);
  }
};

// Start a job
exports.startJob = async (req, res, next) => {
  try {
    const { id } = req.params;

    // Pre-check: job must exist, have a helper assigned, be in accepted state
    const { rows: jobRows } = await pool.query(`
      SELECT id, client_id, assigned_helper_id, status, expires_at
      FROM jobs
      WHERE id = $1 AND (client_id = $2 OR assigned_helper_id = $2)
    `, [id, req.user.id]);

    if (!jobRows[0]) {
      throw new AppError('Job not found or you are not authorized', 404, 'job_not_found');
    }

    const job = jobRows[0];

    if (job.status !== 'accepted') {
      throw new AppError(
        `Job cannot be started in '${job.status}' state. Job must be in 'accepted' state.`,
        400,
        'invalid_job_state'
      );
    }

    if (!job.assigned_helper_id) {
      throw new AppError('Job cannot be started without an assigned helper', 400, 'no_helper_assigned');
    }

    if (job.expires_at && new Date(job.expires_at) < new Date()) {
      throw new AppError('Job has expired and cannot be started', 400, 'job_expired');
    }

    // Review P2-7-F01: starting work is accepting work. When the caller acts
    // as the assigned helper (not the client), helper onboarding must be
    // complete per DB facts (verified identity) — a customer who
    // self-selected helper mode cannot start jobs with zero verification.
    // Fails closed: derivation errors deny the start.
    const callerIsHelper = String(job.assigned_helper_id) === String(req.user.id)
      && String(job.client_id) !== String(req.user.id);
    if (callerIsHelper) {
      const { loadHelperOnboarding } = require('../services/helperOnboarding');
      let onboarding = null;
      try {
        onboarding = await loadHelperOnboarding(req.user.id);
      } catch (onboardingErr) {
        onboarding = null;
      }
      // G4R-A3 (D-2016): a stale terms version alone does not lock a
      // helper out of a job they were already hired for. Re-acknowledgment
      // is required at the gates that already keyed on complete onboarding
      // for new work (bidding, listing, finalize); starting this job only
      // needs every other fact plus a recorded acceptance of some version.
      const staleTermsOnly = Boolean(onboarding && !onboarding.complete
        && onboarding.termsReacknowledgmentRequired
        && onboarding.missing.length === 1 && onboarding.missing[0] === 'terms');
      if (!onboarding || (!onboarding.complete && !staleTermsOnly)) {
        throw new AppError('Finish helper onboarding before starting work.', 403, 'helper_onboarding_incomplete');
      }
    }

    // Wrap state transition in transaction for atomicity
    const result = await withJobTransaction(pool, async (client) => {
      const { rows } = await client.query(`
        UPDATE jobs SET
          status = 'in_progress',
          started_at = now(),
          updated_at = now()
        WHERE id = $1
        AND status = 'accepted'
        AND assigned_helper_id IS NOT NULL
        AND (client_id = $2 OR assigned_helper_id = $2)
        RETURNING *
      `, [id, req.user.id]);

      if (!rows.length) {
        throw new AppError('Job start failed - state changed during processing', 400, 'state_conflict');
      }

      // Keep the calendar appointment in sync: confirmed → in_progress
      await client.query(
        `UPDATE appointments
            SET status = 'in_progress', updated_at = now()
          WHERE job_id = $1
            AND status IN ('confirmed', 'requested')`,
        [id]
      );

      return rows[0];
    }, 'start_job');

    const otherPartyId = String(result.client_id) === String(req.user.id)
      ? result.assigned_helper_id : result.client_id;
    if (otherPartyId) {
      await sendNotification({
        userId: otherPartyId,
        type: 'job_started',
        data: { job_id: result.id },
        action_url: `/jobs/${result.id}`,
        idempotencyKey: `job-started:${result.id}`,
      }).catch((notifErr) => logger.warn('Failed to send job started notification', {
        jobId: result.id, error: notifErr.message,
      }));
    }
    res.json({ message: 'Job started', job: serializeJob(result, { user: req.user }) });
  } catch (err) {
    next(err);
  }
};

// G-15: arrival is a recorded event, not a new status machine (mirrors the
// delivery scan pattern, migration 576): the helper marks arrival, the
// customer is notified, and arrived_at is stamped on the job and its linked
// appointment. The job status is untouched by arrival.
// Group 4 rest (177, 182): when the job has a known start, arrival may be
// recorded from 2 hours before it and a no-show only once it has passed.
// Start = earliest live appointment, else the job's scheduled_time, else the
// start of scheduled_date in the job's zone (UTC when the zone is unknown).
// A job with no schedule at all keeps the previous behavior (no time check).
const ARRIVAL_EARLY_WINDOW_MS = 2 * 60 * 60_000;
// G4R-B4 (D-2018): arrival more than this long after the scheduled start
// is flagged late in the response and the customer notification.
const ARRIVAL_LATE_GRACE_MS = 15 * 60_000;
async function jobStartGuard(jobId) {
  const { rows: [row] } = await pool.query(
    `SELECT COALESCE(
              (SELECT MIN(a.scheduled_start_time) FROM appointments a
                WHERE a.job_id = j.id AND a.status NOT IN ('cancelled')),
              j.scheduled_time,
              CASE WHEN j.scheduled_date IS NULL THEN NULL
                   ELSE j.scheduled_date::timestamp AT TIME ZONE
                        (CASE WHEN EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = j.timezone)
                              THEN j.timezone ELSE 'UTC' END)
              END) AS start_at,
            -- G4R-B4 (D-2018): the scheduled window end, mirroring the
            -- start sources: earliest live appointment end, else the
            -- scheduled time plus the accepted bid estimate, else the
            -- end of the scheduled date in the job zone.
            COALESCE(
              (SELECT a.scheduled_end_time FROM appointments a
                WHERE a.job_id = j.id AND a.status NOT IN ('cancelled')
                ORDER BY a.scheduled_start_time LIMIT 1),
              CASE WHEN j.scheduled_time IS NULL THEN NULL
                   ELSE j.scheduled_time + make_interval(mins =>
                     LEAST(480, GREATEST(15, ROUND(COALESCE(
                       (SELECT b.eta_hours FROM bids b
                         WHERE b.job_id = j.id AND b.status = 'accepted' LIMIT 1), 1) * 60)::int)))
              END,
              CASE WHEN j.scheduled_date IS NULL THEN NULL
                   ELSE (j.scheduled_date + 1)::timestamp AT TIME ZONE
                        (CASE WHEN EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = j.timezone)
                              THEN j.timezone ELSE 'UTC' END)
              END) AS end_at,
            NOW() AS now_at
       FROM jobs j WHERE j.id = $1`,
    [jobId]
  );
  return row || { start_at: null, end_at: null, now_at: new Date() };
}

exports.markJobArrived = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { rows: jobRows } = await pool.query(
      `SELECT id, client_id, assigned_helper_id, status, arrived_at
         FROM jobs WHERE id = $1 AND assigned_helper_id = $2`,
      [id, req.user.id]
    );
    if (!jobRows[0]) {
      throw new AppError('Job not found or you are not the assigned helper', 404, 'job_not_found');
    }
    const job = jobRows[0];
    if (!['accepted', 'in_progress'].includes(job.status)) {
      throw new AppError(`Job cannot be marked arrived in '${job.status}' state`, 400, 'invalid_job_state');
    }
    if (job.arrived_at) {
      throw new AppError('Arrival is already recorded for this job', 409, 'already_arrived');
    }
    const { start_at: startAt, end_at: endAt, now_at: nowAt } = await jobStartGuard(id);
    const nowMs = new Date(nowAt || Date.now()).getTime();
    if (startAt && new Date(startAt).getTime() - ARRIVAL_EARLY_WINDOW_MS > nowMs) {
      throw new AppError('Arrival can be recorded from 2 hours before the scheduled start', 409, 'arrival_too_early', { scheduled_start: new Date(startAt).toISOString() });
    }
    // G4R-B4 (D-2018): arrival is bounded on the late side too. Once the
    // scheduled window has ended the stamp can no longer be recorded;
    // completed/closed/cancelled jobs already refuse above. A job with
    // no schedule keeps the previous unbounded behavior.
    if (endAt && nowMs > new Date(endAt).getTime()) {
      throw new AppError('Arrival can no longer be recorded after the scheduled window ends', 409, 'arrival_window_passed', {
        scheduled_start: startAt ? new Date(startAt).toISOString() : null,
        scheduled_end: new Date(endAt).toISOString(),
      });
    }
    const lateByMinutes = startAt
      ? Math.max(0, Math.floor((nowMs - new Date(startAt).getTime()) / 60_000))
      : 0;
    const arrival = {
      late: Boolean(startAt) && nowMs - new Date(startAt).getTime() > ARRIVAL_LATE_GRACE_MS,
      late_by_minutes: lateByMinutes,
      scheduled_start: startAt ? new Date(startAt).toISOString() : null,
      scheduled_end: endAt ? new Date(endAt).toISOString() : null,
    };
    const result = await withJobTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE jobs SET arrived_at = NOW(), updated_at = NOW()
          WHERE id = $1 AND arrived_at IS NULL RETURNING *`,
        [id]
      );
      if (!rows.length) throw new AppError('Job state changed during processing', 400, 'state_conflict');
      await client.query(
        `UPDATE appointments SET arrived_at = NOW(), updated_at = NOW()
          WHERE job_id = $1 AND arrived_at IS NULL`,
        [id]
      );
      return rows[0];
    }, 'job_arrived');
    await sendNotification({
      userId: result.client_id,
      type: 'job_arrived',
      data: { job_id: result.id, late: arrival.late, late_by_minutes: arrival.late_by_minutes },
      action_url: `/jobs/${result.id}`,
      idempotencyKey: `job-arrived:${result.id}`,
    }).catch((notifErr) => logger.warn('Failed to send job arrived notification', {
      jobId: result.id, error: notifErr.message,
    }));
    res.json({ message: 'Arrival recorded', job: serializeJob(result, { user: req.user }), arrival });
  } catch (err) {
    next(err);
  }
};

// D-451 (270, G5-4): the assigned helper confirms attendance on the job.
// This wires up jobModel.confirmAttendance, which had zero route callers:
// the exact address stays hidden from the helper (see serializeJob) until
// this stamp exists. Idempotent only in the sense that a second confirm
// 409s; the stamp itself is the attendance evidence.
exports.confirmJobAttendance = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { rows: jobRows } = await pool.query(
      `SELECT id, client_id, assigned_helper_id, status, attendance_confirmed_at
         FROM jobs WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    const job = jobRows[0];
    if (!job || String(job.assigned_helper_id) !== String(req.user.id)) {
      throw new AppError('Job not found or you are not the assigned helper', 404, 'job_not_found');
    }
    if (job.attendance_confirmed_at) {
      throw new AppError('Attendance is already confirmed for this job', 409, 'already_confirmed');
    }
    if (!['accepted', 'in_progress'].includes(job.status)) {
      throw new AppError(`Attendance cannot be confirmed in '${job.status}' state`, 400, 'invalid_job_state');
    }
    // D-1855 (G5-R14): the scheduled-start window, mirroring arrival
    // (jobStartGuard, 2 hours before start). A job with no schedule at
    // all keeps the previous behavior (no time check).
    const { start_at: startAt, end_at: endAt, now_at: nowAt } = await jobStartGuard(id);
    if (startAt && new Date(startAt).getTime() - ARRIVAL_EARLY_WINDOW_MS > new Date(nowAt || Date.now()).getTime()) {
      throw new AppError('Attendance can be confirmed from 2 hours before the scheduled start', 409, 'attendance_too_early', { scheduled_start: new Date(startAt).toISOString() });
    }
    // G4R2-B3 (D-2138): attendance is late-bound like arrival. Without
    // this, a self-attested stamp after the scheduled window ended
    // permanently blocked a customer no-show, bypassing the arrival
    // late bound. No schedule keeps the previous unbounded behavior.
    if (endAt && new Date(nowAt || Date.now()).getTime() > new Date(endAt).getTime()) {
      throw new AppError('Attendance can no longer be confirmed after the scheduled window ends', 409, 'attendance_window_passed', {
        scheduled_start: startAt ? new Date(startAt).toISOString() : null,
        scheduled_end: new Date(endAt).toISOString(),
      });
    }
    let result;
    try {
      result = await confirmAttendance(id, req.user.id);
    } catch (modelErr) {
      throw new AppError('Cannot confirm attendance for this job.', 409, 'attendance_not_confirmed');
    }
    res.json({ message: 'Attendance confirmed', job: serializeJob(result, { user: req.user }) });
  } catch (err) {
    next(err);
  }
};

// D-1855 (G5-R23): the client confirms the helper showed up, upgrading a
// self-attested stamp to customer_confirmed. Optional, never a gate to
// complete; the helper is notified so the upgrade is visible to them.
exports.confirmJobAttendanceByCustomer = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { rows: jobRows } = await pool.query(
      `SELECT id, client_id, assigned_helper_id, status, attendance_confirmed_at
         FROM jobs WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    const job = jobRows[0];
    if (!job || String(job.client_id) !== String(req.user.id)) {
      throw new AppError('Job not found or you are not the client', 404, 'job_not_found');
    }
    if (!job.attendance_confirmed_at) {
      throw new AppError('Attendance has not been confirmed for this job yet', 409, 'attendance_not_confirmed');
    }
    let result;
    try {
      result = await confirmAttendanceByCustomer(id, req.user.id);
    } catch (modelErr) {
      throw new AppError('Attendance cannot be confirmed for this job.', 409, 'attendance_not_confirmed');
    }
    if (result.assigned_helper_id) {
      await sendNotification({
        userId: result.assigned_helper_id,
        type: 'job_attendance_customer_confirmed',
        data: { job_id: result.id },
        action_url: `/jobs/${result.id}`,
        idempotencyKey: `job-attendance-customer:${result.id}`,
      }).catch((notifErr) => logger.warn('Failed to send customer attendance confirmation', {
        jobId: result.id, error: notifErr.message,
      }));
    }
    res.json({ message: 'Attendance confirmed by customer', job: serializeJob(result, { user: req.user }) });
  } catch (err) {
    next(err);
  }
};

// G-15: no-show is a terminal state for a job (and its linked appointment)
// when one party never shows. The other party is notified and the client
// gets a rebook prompt on the job page.
// G4R-B2: the money/arrival rules live in jobNoShowService: a recorded
// helper arrival blocks a customer no-show (409, dispute instead), held
// Credit/Stripe money is released/refunded through the existing
// mechanisms, and money that already moved refuses the no-show instead
// of stranding in a terminal state.
exports.markJobNoShow = async (req, res, next) => {
  try {
    const { id } = req.params;
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    if (!reason) {
      throw new AppError('A reason is required to mark a no-show', 400, 'validation_failed');
    }
    // G4R2-B6 (D-2139): who no-showed is distinct from the reporter.
    // who_no_showed: 'other' (default, terminal) or 'self' (pending
    // report the other party confirms); subject_id is also accepted.
    const who = req.body?.who_no_showed;
    if (who != null && !['self', 'other'].includes(who)) {
      throw new AppError('Validation failed', 400, 'validation_failed', { who_no_showed: 'self or other' });
    }
    const { markNoShow } = require('../services/jobNoShowService');
    const result = await markNoShow({
      jobId: id,
      reporterId: req.user.id,
      reason,
      subjectId: who === 'self' ? req.user.id : (req.body?.subject_id || null),
      startGuard: async () => {
        const { start_at: startAt, now_at: nowAt } = await jobStartGuard(id);
        return { startAt, nowAt };
      },
    });
    if (result.pending) {
      // Self-report: nothing closed, no money moved. The other party
      // is asked to confirm via POST /jobs/:id/no-show/confirm.
      const { rows: [jobRow] } = await pool.query(
        'SELECT client_id, assigned_helper_id FROM jobs WHERE id = $1', [id]);
      const otherPartyId = jobRow
        ? (String(jobRow.client_id) === String(req.user.id) ? jobRow.assigned_helper_id : jobRow.client_id)
        : null;
      if (otherPartyId) {
        await sendNotification({
          userId: otherPartyId,
          type: 'job_no_show_confirmation_requested',
          data: { job_id: id, report_id: result.report_id, reason },
          action_url: `/jobs/${id}`,
          idempotencyKey: `job-no-show-confirm:${result.report_id}`,
        }).catch((notifErr) => logger.warn('Failed to send job no-show confirmation request', {
          jobId: id, error: notifErr.message,
        }));
      }
      return res.status(202).json({ message: 'No-show report pending confirmation', no_show_report: result });
    }
    const isClient = String(result.client_id) === String(req.user.id);
    const otherPartyId = isClient ? result.assigned_helper_id : result.client_id;
    if (otherPartyId) {
      await sendNotification({
        userId: otherPartyId,
        type: 'job_no_show',
        data: { job_id: result.id, reason },
        action_url: `/jobs/${result.id}`,
        idempotencyKey: `job-no-show:${result.id}`,
      }).catch((notifErr) => logger.warn('Failed to send job no-show notification', {
        jobId: result.id, error: notifErr.message,
      }));
    }
    res.json({ message: 'No-show recorded', job: serializeJob(result, { user: req.user }) });
  } catch (err) {
    next(err);
  }
};

// G4R2-B6 (D-2139): the other party confirms or rejects a pending
// self-reported no-show. Confirm closes the job with the usual funds
// disposition (held money returns to the customer).
exports.confirmJobNoShow = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { confirmNoShowReport } = require('../services/jobNoShowService');
    const result = await confirmNoShowReport({
      jobId: id,
      confirmerId: req.user.id,
      reportId: req.body?.report_id || null,
      action: req.body?.action || 'confirm',
      startGuard: async () => {
        const { start_at: startAt, now_at: nowAt } = await jobStartGuard(id);
        return { startAt, nowAt };
      },
    });
    if (result.status === 'no_show_report_rejected') {
      return res.json({ message: 'No-show report rejected', no_show_report: result });
    }
    res.json({ message: 'No-show recorded', job: serializeJob(result, { user: req.user }) });
  } catch (err) {
    next(err);
  }
};

// G-16: rework path. The customer asks for changes on a completion request
// instead of opening a formal dispute. The job returns to in_progress (no
// new status), the reason is required and recorded, and the 72h
// auto-confirm clock is paused by clearing the completion request.
// Dispute resolutions are unchanged.
exports.requestJobChanges = async (req, res, next) => {
  try {
    const { id } = req.params;
    const reason = String(req.body?.reason || '').trim().slice(0, 2000);
    if (!reason) {
      throw new AppError('Tell the helper what needs to change', 400, 'validation_failed');
    }
    const { rows: jobRows } = await pool.query(
      `SELECT id, client_id, assigned_helper_id, status, completion_requested_at
         FROM jobs WHERE id = $1 AND client_id = $2`,
      [id, req.user.id]
    );
    if (!jobRows[0]) {
      throw new AppError('Job not found or you are not the customer', 404, 'job_not_found');
    }
    const job = jobRows[0];
    if (job.status !== 'in_progress') {
      throw new AppError(`Changes can only be requested while the job is in progress, not '${job.status}'`, 400, 'invalid_job_state');
    }
    if (!job.completion_requested_at) {
      throw new AppError('The helper has not requested completion yet', 400, 'invalid_job_state');
    }
    const result = await withJobTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE jobs SET completion_requested_at = NULL, completion_requested_by = NULL,
               change_request_reason = $2, change_requested_at = NOW(),
               change_requested_by = $3, updated_at = NOW()
          WHERE id = $1 AND status = 'in_progress' AND completion_requested_at IS NOT NULL
          RETURNING *`,
        [id, reason, req.user.id]
      );
      if (!rows.length) throw new AppError('Job state changed during processing', 400, 'state_conflict');
      return rows[0];
    }, 'job_request_changes');
    if (result.assigned_helper_id) {
      await sendNotification({
        userId: result.assigned_helper_id,
        type: 'job_changes_requested',
        data: { job_id: result.id, reason },
        action_url: `/jobs/${result.id}`,
        idempotencyKey: `job-changes-requested:${result.id}`,
      }).catch((notifErr) => logger.warn('Failed to send job changes-requested notification', {
        jobId: result.id, error: notifErr.message,
      }));
    }
    res.json({ message: 'Changes requested', job: serializeJob(result, { user: req.user }) });
  } catch (err) {
    next(err);
  }
};

// Complete a job
/**
 * Complete an in_progress job. Shared by the user endpoint and the
 * helper-completion auto-confirm job (review P2-478). `asClient` decides
 * whether a Tier-3 escrow authorization is captured in the same transaction.
 */
// D-472 (281, G5-1): a physical-site job must have attendance evidence
// before it can complete (and before escrow is captured). Attendance
// evidence is the Batch B attendance confirmation
// (attendance_confirmed_at) or a recorded arrival (arrived_at). Scope is
// physical-site only: a job is physical-site when it carries a location
// address. Remote / no-location jobs are exempt — there is no site to
// attend. NOTE: jobs.is_remote exists in migration 012 but is unreferenced
// in product code and absent from the test database, so the gate keys on
// location_address alone; a remote job that carries a stale address is
// still gated, fail closed.
async function assertJobAttendanceForCompletion(client, jobId) {
  const { rows: [row] } = await client.query(
    `SELECT location_address, attendance_confirmed_at, arrived_at FROM jobs WHERE id = $1`,
    [jobId]
  );
  if (!row) return;
  const hasSite = typeof row.location_address === 'string' && row.location_address.trim().length > 0;
  if (!hasSite) return;
  if (row.attendance_confirmed_at || row.arrived_at) return;
  throw new AppError(
    'Attendance must be confirmed on site before this job can be completed. Confirm attendance or mark arrival first.',
    409,
    'attendance_required'
  );
}

async function completeJobCore({ job, jobId, asClient, actorUserId = null, req = null }) {
  // Wrap all state changes in a transaction for atomicity
  return withJobTransaction(pool, async (client) => {
    // Fix round 8 MED: canonical lock order job -> payment.
    // Completion used to lock payments first and reach the job
    // row later (markJobPayoutPaid, completion update), while
    // hand-back, no-show and rail switch lock the job first and
    // payments second: a settle racing a refund release could
    // deadlock instead of serializing. Locking the job first
    // makes the refund either land entirely before completion
    // (capture then refuses the refunded hold) or wait for it.
    const { rows: lockedJobRows } = await client.query(
      'SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [jobId]);
    const lockedJob = lockedJobRows[0];
    // Fix round 9 HIGH (cancel vs complete): the job lock was
    // taken but the status was never re-read under it. A cancel
    // that committed after the caller's in_progress snapshot
    // (and before this lock) still captured or settled the
    // escrow below, and only the final guarded UPDATE noticed,
    // rolling back the database while the Stripe capture or
    // transfer stood: the helper was paid on a cancelled job
    // beside the cancel restore. Re-read the whole row under
    // the lock and refuse before any money moves; every gate
    // below (tier-3, rail, adjustment) reads the fresh row,
    // never the caller snapshot. A pending price adjustment is
    // refused here too, not only in the final UPDATE guard,
    // for the same reason.
    if (!lockedJob || lockedJob.status !== 'in_progress') {
      throw new AppError('Job state changed during completion', 409, 'state_conflict');
    }
    assertNoPendingAdjustment(lockedJob);
    // Review P1-3-F14: the agreement and the job's money are linked through
    // change orders. A proposed-but-undecided change order means the agreed
    // price is in flux — completing (and capturing escrow) now could settle
    // the wrong amount. Fail closed until both parties decide.
    const { rows: pendingCO } = await client.query(
      `SELECT co.id FROM work_agreement_change_orders co
         JOIN work_agreements a ON a.id = co.agreement_id
        WHERE a.job_id = $1 AND co.status = 'proposed'
        LIMIT 1`,
      [jobId]
    );
    if (pendingCO[0]) {
      throw new AppError(
        'A change order on the work agreement is still undecided. Both parties must approve or reject it before the job can be completed.',
        409,
        'change_order_pending'
      );
    }

    // D-472 (281, G5-1): fail closed on attendance BEFORE any money moves.
    // The escrow capture and the Credit release below must never run for a
    // physical-site job nobody attended. Auto-confirm funnels through here
    // too, so an unanswered completion request cannot capture escrow for
    // unperformed work when the 72 h window lapses.
    await assertJobAttendanceForCompletion(client, jobId);

    // Tier-3 escrow: when the customer marks complete, capture authorized funds in the same transaction
    // so helpers get paid without a separate "Capture" step (and we roll back if Stripe fails).
    if (asClient && isTier3EscrowJob(lockedJob)) {
      const { rows: payRows } = await client.query(
        `SELECT id, amount, stripe_payment_intent_id, stripe_account_id, status, capture_amount_cents, pending_increase_cents,
                charge_model, destination_account_id, currency, metadata
         FROM payments WHERE job_id = $1 AND status = 'authorized' ORDER BY id FOR UPDATE`,
        [jobId],
      );
      if (payRows.length > 1) {
        // Two standing authorizations: capturing an arbitrary
        // one strands the other capturable (fix round 7 MED).
        throw new AppError(
          'This job has more than one authorized payment; contact support before completing it',
          409, 'payment_ambiguous');
      }
      // Review P3-791: never complete an escrow job silently without its
      // capture. If the Connect webhook never marked the payment
      // authorized, reconcile from Stripe; otherwise refuse loudly.
      if (!payRows[0]) {
        const { rows: settled } = await client.query(
          `SELECT id FROM payments WHERE job_id = $1 AND status = 'captured' LIMIT 1`,
          [jobId],
        );
        if (!settled[0]) {
          const reconciled = await reconcileJobAuthorizationFromStripe(client, jobId);
          if (!reconciled) {
            logger.error('Escrow job completion blocked: no authorized payment', { jobId });
            throw new AppError(
              'The payment for this job is not authorized yet, so it cannot be completed. Try again shortly or contact support.',
              409,
              'payment_not_authorized'
            );
          }
          payRows.push(reconciled);
        }
      }
      if (payRows[0]) {
        const dispute = await client.query(
          `SELECT id FROM disputes WHERE job_id = $1 AND status IN ('open', 'under_review', 'in_progress')`,
          [jobId],
        );
        if (dispute.rows[0]) {
          const err = new AppError(
            'Cannot complete job while a payment dispute is open. Resolve the dispute first.',
            409,
            'dispute_open'
          );
          throw err;
        }
        await captureAuthorizedPaymentWithClient(client, payRows[0], { actorUserId, req });
      }
    }

    // Credit rail: the Credit hold is the payment. The customer's
    // completion releases it to the helper (helper-marked completion is
    // released by the auto-release worker after the review window).
    await paymentRails.assertCompletable(client, lockedJob);
    if (asClient && paymentRails.railOf(lockedJob) === 'credit') {
      const dispute = await client.query(
        `SELECT id FROM disputes WHERE job_id = $1 AND status IN ('open', 'under_review', 'in_progress')`,
        [jobId],
      );
      if (dispute.rows[0]) {
        throw new AppError('Cannot complete job while a payment dispute is open. Resolve the dispute first.', 409, 'dispute_open');
      }
      await paymentRails.onComplete(client, lockedJob, { actorUserId: actorUserId || lockedJob.client_id });
    }

    // Stamp the final price at completion so investor GMV (SUM of
    // final_price_cents over non-deleted completed jobs) counts this job.
    // No runtime writer of final_price / final_price_cents existed before
    // this stamp (only the migration-352 backfill and test fixtures wrote
    // the cents column, and the migration-760 canonical-fields trigger
    // syncs every other money pair but NOT final_price), so completed jobs
    // landed in the unpriced bucket and GMV understated by construction.
    // Priority mirrors workAgreementController's price fallback: an
    // explicitly recorded final price wins, then the decimal final_price
    // converted exactly as migration 352 did (ROUND(final_price * 100)),
    // then the agreed job value (kept current through approved change
    // orders by jobChangeOrderFinance). Budgets, payouts and ledger take
    // are never used here. COALESCE keeps an existing stamp untouched and
    // leaves a job with no price at all unpriced (NULL), not zero-filled.
    // All right-hand sides read the pre-update row, so the decimal mirror
    // below is consistent with the stamped cents value.
    // Group 1, item 20: aftercare instructions the helper leaves with the
    // completed work. Informational only; never moves money or changes
    // pricing, escrow, or cancellation. Stored with the completion stamp.
    const aftercareInstructions = typeof req?.body?.aftercare_instructions === 'string'
      ? req.body.aftercare_instructions.trim().slice(0, 2000) || null
      : null;
    const { rows } = await client.query(`
      UPDATE jobs SET
        status = 'completed',
        completed_at = now(),
        aftercare_instructions = COALESCE($2, aftercare_instructions),
        final_price_cents = COALESCE(final_price_cents, ROUND(final_price * 100)::int, job_value_cents),
        final_price = COALESCE(final_price, final_price_cents / 100.0, job_value_cents / 100.0),
        updated_at = now()
      WHERE id = $1 AND status = 'in_progress'
        -- A change order approved meanwhile still needs re-authorization.
        AND NOT (COALESCE(metadata, '{}'::jsonb) ?| ARRAY['paymentAdjustmentRequired', 'creditAdjustmentRequired'])
      RETURNING *
    `, [jobId, aftercareInstructions]);

    if (!rows.length) {
      throw new AppError('Job state changed during completion', 409, 'state_conflict');
    }

    // Keep the calendar appointment in sync: → completed
    await client.query(
      `UPDATE appointments
          SET status = 'completed', updated_at = now()
        WHERE job_id = $1
          AND status NOT IN ('completed', 'cancelled')`,
      [jobId]
    );

    // G5-R20 (slice B, D-1839): completing the job completes the linked
    // business appointment too, in the same transaction. The booking link
    // is the join: a business appointment becomes a job through its booking.
    await client.query(
      `UPDATE business_appointments a
          SET status = 'completed', updated_at = NOW()
        WHERE a.id IN (SELECT business_appointment_id FROM booking_requests
                        WHERE converted_to_job_id = $1 AND business_appointment_id IS NOT NULL)
          AND a.status NOT IN ('completed', 'cancelled')`,
      [jobId]
    );

    // Increment helper's completed_jobs_count and refresh search_rank_boost
    // so their discovery rank reflects their track record immediately.
    if (rows[0].assigned_helper_id) {
      await client.query(`
        UPDATE helper_profiles
        SET completed_jobs_count = COALESCE(completed_jobs_count, 0) + 1,
            search_rank_boost = LEAST(2.0,
              1.0
              + GREATEST(0.0, COALESCE(avg_rating, 0) - 3.5) * 0.15
              + LEAST(0.30, LN(GREATEST(1, COALESCE(total_reviews, 0)) + 1) * 0.10)
              + LEAST(0.25, LN(GREATEST(1, COALESCE(completed_jobs_count, 0) + 1) + 1) * 0.08)
            ),
            updated_at = now()
        WHERE user_id = $1
      `, [rows[0].assigned_helper_id]);
    }

    const { emitDomainEvent, jobEventProps } = require('../growth/emit');
    await emitDomainEvent(client, 'job.completed', jobEventProps(rows[0]), { userId: actorUserId || rows[0].client_id });
    // D-1855 (G5-R23): the completion audit records how attendance was
    // attested (self_attested vs customer_confirmed), so a completion
    // built on the helper's own word is visible as such. Best-effort:
    // a revision-write failure must never fail the completion itself.
    try {
      const attestation = rows[0].metadata && typeof rows[0].metadata === 'object'
        ? rows[0].metadata.attendance_attestation_method : null;
      if (attestation) {
        await client.query(
          `INSERT INTO job_revisions
             (job_id, version, revision, is_material, source, actor_id, actor_role, reason, changes, snapshot,
              request_id, idempotency_key)
           VALUES ($1, $2, $3, TRUE, 'system', $4, 'system', 'Job completed', $5::jsonb, NULL, NULL, NULL)`,
          [jobId, rows[0].version, rows[0].revision, actorUserId || rows[0].client_id,
            JSON.stringify({ attestation_method: attestation })]
        );
      }
    } catch (auditErr) {
      logger.warn('Failed to record completion attestation audit', { jobId, error: auditErr.message });
    }
    return rows[0];
  }, 'complete_job');
}

/** Post-commit, non-blocking side effects of a completion. */
async function afterJobCompleted(result, actorId) {
  // D-592 (item 105, R17): when a job completes, its linked accepted
  // bookings flip to completed at once — same flip + notices as the
  // sweep (booking_auto_completed to booker/helper, visit-completed to
  // recipient/site contact). Business-appointment completion has no
  // job-completion hook, so it still relies on the sweep.
  try {
    const { rows: linked } = await pool.query(
      `UPDATE booking_requests
          SET status = 'completed',
              helper_response_reason = COALESCE(
                helper_response_reason,
                'Service delivered; booking completed automatically'
              ),
              updated_at = CURRENT_TIMESTAMP
        WHERE converted_to_job_id = $1 AND status = 'accepted'
        RETURNING id, customer_id, helper_id, service_name, requested_date,
                  recipient_user_id, site_contact_user_id`,
      [result.id]
    );
    for (const row of linked) {
      try {
        await pool.query(
          `INSERT INTO booking_request_audit_log (booking_request_id, action, actor_id, actor_type, old_status, new_status)
           VALUES ($1, 'auto_completed', NULL, 'system', 'accepted', 'completed')`,
          [row.id]
        );
      } catch (err) {
        logger.warn('Failed to log job-completion booking audit', { error: err.message });
      }
      try {
        await sendNotification({
          userId: row.customer_id,
          type: 'booking_auto_completed',
          body: `${row.service_name}, ${row.requested_date}`,
          data: { bookingId: row.id },
          action_url: '/my-bookings',
        });
      } catch (err) {
        logger.warn('Failed job-completion booking notification', { error: err.message });
      }
      try {
        await sendNotification({
          userId: row.helper_id,
          type: 'booking_auto_completed',
          body: `${row.service_name}, ${row.requested_date}`,
          data: { bookingId: row.id },
          action_url: '/calendar',
        });
      } catch (err) {
        logger.warn('Failed job-completion booking notification', { error: err.message });
      }
      try {
        // eslint-disable-next-line global-require
        const recipientSvc = require('../services/bookingRecipientService');
        await recipientSvc.notifyVisitCompleted(row);
      } catch (err) {
        logger.warn('Failed job-completion visit notification', { error: err.message });
      }
    }
  } catch (err) {
    logger.warn('Failed to complete linked bookings on job completion', { error: err.message });
  }

  // Credit cashback (D-2223): payer earns on the captured rail;
  // a Credit hold still inside its review window earns at
  // auto-release, and the cashback sweep backfills either path.
  // Best-effort: an earn failure never breaks completion.
  try {
    await require('../services/jobCashbackService').earnForJob(result.id);
  } catch (cashbackErr) {
    logger.warn('Failed to earn job cashback (non-fatal)', { jobId: result.id, error: cashbackErr.message });
  }

  // Phase 5 — Credit Everywhere: release the Credit escrow collateral hold
  // (non-blocking; the hold is collateral, not the payment).
  try {
    const { releaseJobCreditCollateral } = require('../services/jobCreditCollateral');
    releaseJobCreditCollateral(result.id).catch(() => {});
  } catch (_) { /* non-fatal */ }

  // Notify both parties to leave a review (non-blocking)
  try {
    const jobFull = result;
    const reviewUrl = `/jobs/${jobFull.id}`;
    if (jobFull.assigned_helper_id) {
      await sendNotification({
        userId: jobFull.assigned_helper_id,
        type: 'job_completed',
        title: 'Job Complete — Leave a Review',
        body: `The job "${jobFull.title || 'your job'}" has been marked complete. Share your experience!`,
        data: { job_id: jobFull.id },
        action_url: reviewUrl,
      });
    }
    if (jobFull.client_id && jobFull.client_id !== actorId) {
      // Only notify client if they didn't trigger the completion themselves
      await sendNotification({
        userId: jobFull.client_id,
        type: 'job_completed',
        title: 'Job Complete — Leave a Review',
        body: `"${jobFull.title || 'Your job'}" is marked complete. Rate your helper!`,
        data: { job_id: jobFull.id },
        action_url: reviewUrl,
      });
    }
  } catch (notifErr) {
    logger.warn('Failed to send job completion notifications', { error: notifErr.message });
  }

  // ── Franchise royalty collection (non-blocking) ────────────────────────
  // If the job was completed in a franchise territory, credit the franchise
  // owner's platform_ledger with their agreed royalty_bps of the job value.
  // Review P2-9-F08/F13: deterministic territory matching and all revenue
  // surfaces now funnel through franchiseRoyaltyService.accrueTerritoryRoyalty.
  try {
    const jobForRoyalty = result;
    if (jobForRoyalty.job_value && (jobForRoyalty.location_city || jobForRoyalty.location_state)) {
      const { accrueTerritoryRoyalty } = require('../services/franchiseRoyaltyService');
      await accrueTerritoryRoyalty({
        client: pool,
        amountCents: Math.round(Number(jobForRoyalty.job_value) * 100),
        city: jobForRoyalty.location_city || null,
        region: jobForRoyalty.location_state || null,
        // FRA-03 (D-1627): the job's ISO-2 location country scopes the
        // match. The free-text location_country is never parsed (no
        // name-to-code map exists); an absent code accrues nothing.
        country: jobForRoyalty.location_country_code || null,
        sourceType: 'job',
        sourceId: String(jobForRoyalty.id),
        description: `Territory royalty — job #${jobForRoyalty.id} in ${jobForRoyalty.location_city || jobForRoyalty.location_state}`,
      });
    }
  } catch (royaltyErr) {
    logger.warn('Failed to collect franchise royalty (non-fatal)', { error: royaltyErr.message });
  }

  // ── Referral value-event: grant reward on FIRST completed job (non-blocking)
  // This fires when a referred user (customer OR helper side) completes their
  // first job — a stronger signal than mere registration. P2-6-F12: this is
  // now the ONLY grant path; registration no longer pays.
  try {
    const { grantReferralReward } = require('./referralController');
    const participantIds = [result.client_id, result.assigned_helper_id].filter(Boolean);
    for (const participantId of participantIds) {
      const { rows: referralRows } = await pool.query(`
        SELECT u.referred_by,
               (SELECT COUNT(*) FROM jobs
                WHERE (client_id = u.id OR assigned_helper_id = u.id)
                  AND status = 'completed') AS total_completed
        FROM users u
        WHERE u.id = $1 AND u.referred_by IS NOT NULL
      `, [participantId]);

      if (referralRows.length > 0 && parseInt(referralRows[0].total_completed, 10) === 1) {
        // Exactly 1 completed job means this IS the first — grant the conversion reward.
        // Idempotent per referred user, so concurrent completions cannot double-pay.
        await grantReferralReward(referralRows[0].referred_by, participantId);
        logger.info(`[referral] Value-event conversion: user ${participantId} completed first job, reward → ${referralRows[0].referred_by}`);
      }
    }
  } catch (refErr) {
    logger.warn('Failed to process referral value-event (non-fatal)', { error: refErr.message });
  }
}

exports.completeJob = async (req, res, next) => {
  try {
    const { id } = req.params;

    // First, verify the job exists and user has permission (outside transaction for early validation)
    const { rows: jobRows } = await pool.query(`
      SELECT id, client_id, assigned_helper_id, status, job_type, job_type_label, transaction_mode, title, metadata, payment_rail
      FROM jobs
      WHERE id = $1 AND (client_id = $2 OR assigned_helper_id = $2)
      AND status = 'in_progress'
    `, [id, req.user.id]);

    if (jobRows.length === 0) {
      throw new AppError('Job not found or cannot be completed', 404, 'job_not_found');
    }

    const job = jobRows[0];
    // An approved change order raised the price above what is authorized:
    // the customer must re-authorize before the job closes out.
    assertNoPendingAdjustment(job);

    const asClient = job.client_id === req.user.id;

    // Review P2-478: a helper may mark the job done. When the customer's
    // funds are held in Tier-3 escrow, the helper's completion is a request
    // the customer confirms (capture); if the customer does not respond or
    // dispute within the confirmation window, it auto-confirms.
    if (!asClient && isTier3EscrowJob(job)) {
      const { rows: authorized } = await pool.query(
        `SELECT id FROM payments WHERE job_id = $1 AND status = 'authorized' LIMIT 1`, [id]);
      if (authorized.length) {
        // Group 1, item 20: aftercare rides with the completion request so
        // it is on the job when the customer confirms (or it auto-confirms).
        const aftercareInstructions = typeof req.body?.aftercare_instructions === 'string'
          ? req.body.aftercare_instructions.trim().slice(0, 2000) || null
          : null;
        const requested = await requestHelperCompletion({ job, helperId: req.user.id, aftercareInstructions });
        return res.status(202).json({
          message: 'Completion requested',
          pending_confirmation: true,
          job: requested,
          auto_confirm_at: requested?.completion_auto_confirm_at || null,
        });
      }
    }

    const result = await completeJobCore({ job, jobId: id, asClient, actorUserId: req.user.id, req });
    res.json({ message: 'Job completed', job: serializeJob(result, { user: req.user }) });
    await afterJobCompleted(result, req.user.id);
  } catch (err) {
    next(err);
  }
};


async function requestHelperCompletion({ job, helperId, aftercareInstructions = null }) {
  // D-472 (281, G5-1): the helper's completion request is the first step
  // toward escrow capture, so the same attendance gate applies here. A
  // missing row falls through to the UPDATE below, which 409s as before.
  const { rows: [gate] } = await pool.query(
    `SELECT location_address, attendance_confirmed_at, arrived_at FROM jobs WHERE id = $1 AND assigned_helper_id = $2`,
    [job.id, helperId]
  );
  if (gate) {
    const hasSite = typeof gate.location_address === 'string' && gate.location_address.trim().length > 0;
    if (hasSite && !gate.attendance_confirmed_at && !gate.arrived_at) {
      throw new AppError(
        'Attendance must be confirmed on site before this job can be completed. Confirm attendance or mark arrival first.',
        409,
        'attendance_required'
      );
    }
  }
  const { rows } = await pool.query(
    `UPDATE jobs
        SET completion_requested_at = COALESCE(completion_requested_at, NOW()),
            completion_requested_by = COALESCE(completion_requested_by, $2),
            aftercare_instructions = COALESCE($4, aftercare_instructions),
            updated_at = NOW()
      WHERE id = $1 AND status = 'in_progress' AND assigned_helper_id = $2
      RETURNING *, completion_requested_at + make_interval(hours => $3) AS completion_auto_confirm_at`,
    [job.id, helperId, HELPER_COMPLETION_CONFIRM_HOURS, aftercareInstructions]
  );
  if (!rows.length) throw new AppError('Job state changed', 409, 'state_conflict');
  try {
    await sendNotification({
      userId: job.client_id,
      type: 'job_completion_requested',
      data: { job_id: job.id, title: job.title || '', hours: HELPER_COMPLETION_CONFIRM_HOURS },
      action_url: `/jobs/${job.id}`,
      idempotencyKey: `job_completion_requested:${job.id}`,
    });
  } catch (notifyErr) {
    logger.warn('Failed to notify customer of completion request', { jobId: job.id, error: notifyErr.message });
  }
  return rows[0];
}

/**
 * Auto-confirm helper completion requests whose window passed with no open
 * dispute. Captures the escrow as the customer's confirmation would.
 */
async function autoConfirmHelperCompletions({ limit = 50 } = {}) {
  const { rows: due } = await pool.query(
    `SELECT j.id, j.client_id, j.assigned_helper_id, j.status, j.job_type, j.job_type_label,
            j.transaction_mode, j.title
       FROM jobs j
      WHERE j.status = 'in_progress'
        AND j.completion_requested_at IS NOT NULL
        AND j.completion_requested_at <= NOW() - make_interval(hours => $1)
        AND NOT EXISTS (
          SELECT 1 FROM disputes d
           WHERE d.job_id = j.id AND d.status IN ('open', 'in_progress', 'under_review'))
        AND NOT EXISTS (
          SELECT 1 FROM money_movement_approvals mma
           WHERE mma.movement_type = 'job_refund'
             AND mma.status = 'pending'
             AND mma.payload ->> 'jobId' = j.id::text)
      ORDER BY j.completion_requested_at
      LIMIT $2`,
    [HELPER_COMPLETION_CONFIRM_HOURS, limit]
  );
  let confirmed = 0;
  const failures = [];
  for (const job of due) {
    try {
      const result = await completeJobCore({ job, jobId: job.id, asClient: true });
      confirmed += 1;
      await afterJobCompleted(result, null);
    } catch (err) {
      failures.push({ jobId: job.id, error: err.message });
      logger.error('Helper completion auto-confirm failed', { jobId: job.id, error: err.message });
    }
  }
  return { due: due.length, confirmed, failures };
}

exports.completeJobCore = completeJobCore;
exports.afterJobCompleted = afterJobCompleted;
exports.autoConfirmHelperCompletions = autoConfirmHelperCompletions;
exports.HELPER_COMPLETION_CONFIRM_HOURS = HELPER_COMPLETION_CONFIRM_HOURS;

// Close a job (after completion, enables reviews)
exports.closeJob = async (req, res, next) => {
  try {
    const { id } = req.params;

    // First, verify the job exists and user has permission (outside transaction for early validation)
    const { rows: jobRows } = await pool.query(`
      SELECT id, status FROM jobs
      WHERE id = $1 AND (client_id = $2 OR assigned_helper_id = $2)
      AND status = 'completed'
    `, [id, req.user.id]);

    if (jobRows.length === 0) {
      throw new AppError('Job not found or cannot be closed', 404, 'job_not_found');
    }

    // Check for open/in_progress disputes
    const { rows: disputeRows } = await pool.query(`
      SELECT id FROM disputes
      WHERE job_id = $1 AND status IN ('open', 'under_review', 'in_progress')
    `, [id]);

    if (disputeRows.length > 0) {
      throw new AppError(
        'Cannot close job while a payment dispute is open. Resolve the dispute first.',
        409, 'dispute_open'
      );
    }

    // Check payment status for tier-3 jobs (must be captured; released funds are
    // tracked in payment_hold_status on captured rows, never in payments.status)
    const { rows: paymentRows } = await pool.query(`
      SELECT id, status FROM payments
      WHERE job_id = $1 AND status NOT IN ('captured', 'refunded')
    `, [id]);

    if (paymentRows.length > 0) {
      throw new AppError(
        'Cannot close job with pending payments. Please ensure all payments are processed.',
        409, 'pending_payments'
      );
    }

    // Wrap state change in a transaction for atomicity
    const result = await withJobTransaction(pool, async (client) => {
      const { rows } = await client.query(`
        UPDATE jobs SET status = 'closed', updated_at = now()
        WHERE id = $1 AND status = 'completed'
        RETURNING *
      `, [id]);
      if (!rows.length) {
        throw new AppError('Job state changed during closing - job is no longer completed', 409, 'state_conflict');
      }
      return rows[0];
    }, 'close_job');

    res.json({ message: 'Job closed', job: serializeJob(result, { user: req.user }) });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Close job error', { jobId: req.params?.id, userId: req.user?.id, error: err.message });
    next(new AppError('Failed to close job', 500, 'close_job_failed'));
  }
};

// Get jobs posted by current user (paginated, filterable by status)
exports.retryJobMatching = async (req,res,next)=>{
  try{
    const {rows:[job]}=await pool.query("SELECT * FROM jobs WHERE id=$1 AND client_id=$2 AND deleted_at IS NULL AND status IN ('published','matched')",[req.params.id,req.user.id]);
    if(!job)throw new AppError('Job not found or not open for matching',404,'job_not_found');
    const outcome=await scoreAndMatch(job);
    await jobCreateReplay.recordJobMatchRecovery(pool,req.user.id,job.id,outcome);
    if(outcome.status==='failed')return res.status(503).json({match_status:'failed',match_count:null,notify_count:null});
    return res.json({match_status:outcome.status,match_count:outcome.total,notify_count:outcome.notified});
  }catch(err){next(err);}
};

exports.getMyJobs = async (req, res, next) => {
  try {
    const { status, include_deleted } = req.query;
    const VALID_JOB_STATUSES = ['draft', 'published', 'matched', 'negotiating', 'accepted', 'in_progress', 'completed', 'cancelled', 'closed'];
    if (status && !VALID_JOB_STATUSES.includes(status)) {
      throw new AppError('Invalid job status', 400, 'validation_failed', {
        status: `status must be one of ${VALID_JOB_STATUSES.join(', ')}`,
      });
    }

    const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit, 10)  || 50));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);

    const params = [req.user.id];
    // By default exclude soft-deleted (cancelled-pre-acceptance) jobs from the
    // dashboard list so customers don't see ghost rows. Pass ?include_deleted=1
    // for archive views.
    // Review P2-479: ?role=helper lists jobs assigned to the caller.
    // G-6/G-7: the client list also carries jobs the caller is the
    // recipient or the site contact of (same scoped read as the booking
    // lists; the job serializer strips money/private fields for them).
    const asHelper = req.query.role === 'helper';
    let where = asHelper
      ? 'WHERE assigned_helper_id = $1'
      : 'WHERE (client_id = $1 OR recipient_user_id = $1 OR site_contact_user_id = $1)';
    if (!include_deleted) where += ' AND deleted_at IS NULL';
    if (status) {
      params.push(status);
      where += ` AND status = $${params.length}`;
    }
    const cursor=req.query.cursor;
    const keyed=cursor!==undefined;
    if(keyed&&cursor!==''){
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(cursor)))throw new AppError('Invalid cursor',400,'invalid_cursor');
      params.push(cursor);where+=` AND id < $${params.length}`;
    }
    params.push(limit, keyed?0:offset);

    const { rows } = await pool.query(`
      SELECT
        id, client_id, title, description,
        category_id, category_name,
        budget_type, budget_min, budget_max,
        urgency, is_urgent, status,
        site_access, job_type_label, notes,
        location_address, location_city, location_state, location_zip, location_country,
        location_approx_lat, location_approx_lng,
        requirements, media_urls, bid_count,
        assigned_helper_id, preferred_helper_id, preferred_helper_name,
        recipient_user_id, recipient_name, recipient_phone,
        site_contact_user_id, site_contact_name, site_contact_phone,
        scheduled_date, scheduled_time, recurrence,
        scheduled_start_at, scheduled_precision,
        budget_min_cents, budget_max_cents, currency_code,
        version, revision,
        ${asHelper ? 'NULL::text AS private_notes' : 'private_notes'},
        accepted_at, completion_requested_at, attendance_confirmed_at,
        started_at, completed_at, cancelled_at, cancellation_reason,
        expires_at, created_at, updated_at
      FROM jobs
      ${where}
      ORDER BY ${keyed?'id DESC':'created_at DESC, id DESC'}
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `, params);

    // G-6/G-7: a recipient / site contact sees their linked jobs with the
    // same scoped read as the booking lists: the booker's private notes
    // are not theirs. (Budget stays: the public feed already shows it.)
    if (!asHelper) {
      // G1R3-B6: getMyJobs bypasses serializeJob, so apply the same
      // party-only rule here. A recipient or site contact keeps the
      // scoped job read, but the party timeline timestamps are not
      // theirs (mirrors PARTY_ONLY in jobSerializer).
      const PARTY_TIMESTAMPS = [
        'accepted_at', 'started_at', 'attendance_confirmed_at',
        'completion_requested_at',
      ];
      for (const row of rows) {
        if (String(row.client_id) !== String(req.user.id)) {
          row.private_notes = null;
          for (const field of PARTY_TIMESTAMPS) row[field] = null;
        }
      }
    }
    // D-451 (270, G5-4): getMyJobs bypasses serializeJob, so the helper
    // address gate is applied here directly: a helper who has not
    // confirmed attendance sees no exact address in their own job list.
    if (asHelper) {
      for (const row of rows) {
        if (!row.attendance_confirmed_at) row.location_address = null;
      }
    }

    const translatedRows = await translateRecordsForRequest(rows, req, {
      fields: ['title', 'description', 'category_name'],
      contentType: 'job',
    });

    res.json(translatedRows);
  } catch (err) {
    next(err);
  }
};

/**
 * Cancel a job (by customer or helper) — unified handler for all cancellable states.
 * POST /api/jobs/:id/cancel
 *
 * Pre-acceptance (draft/published/matched/negotiating):
 *   - Customer only; no fee; rejects all bids; frees calendar.
 * Post-acceptance (accepted/in_progress):
 *   - Customer or helper; calculates timing-based cancellation fee for OxSteed jobs.
 *
 * Transaction and post-commit side effects live in
 * server/services/jobCancellationService.js, shared with the agent
 * cancellation flow (POST /api/admin/jobs/:jobId/cancel).
 */
exports.cancelJob = async (req, res, next) => {
  try {
    const { id: jobId } = req.params;   // route is /:id
    const { reason } = req.body;
    const userId = req.user.id;

    // actorKind 'auto': derive customer/helper from the job row; 403 otherwise.
    const result = await cancelJobTransaction({ jobId, actorId: userId, actorKind: 'auto', reason, req });

    // Post-commit side effects (socket notifications, fee collection, reputation).
    await finalizeJobCancellation(result);

    // Pre-acceptance: simple success response, no fee/socket machinery needed
    if (result.type === 'pre_acceptance') {
      return res.json({
        success: true,
        data: {
          job_id: result.job.id,
          cancelled_at: new Date(),
          cancelled_by: 'customer',
          fee_charged_cents: 0,
          rejected_bids: result.rejectedBids.length,
        },
        message: 'Job cancelled',
      });
    }

    res.json({
      success: true,
      data: {
        job_id: result.job_id,
        cancelled_at: result.cancelled_at,
        cancelled_by: result.cancelled_by,
        fee_charged_cents: result.fee_charged_cents,
        fee_to_helper_cents: result.fee_to_helper_cents,
        fee_to_platform_cents: result.fee_to_platform_cents,
        payment_method: result.payment_method
      },
      message: 'Job cancelled successfully'
    });
  } catch (err) {
    if (err instanceof AppError) {
      return next(err);
    }
    logger.error('Error cancelling job', { jobId: req.params?.id, userId: req.user?.id, error: err.message });
    next(new AppError('Failed to cancel job', 500));
  }
};

// Exposed for tests (progressive access WP-026).
exports.assertHelperCanBeHired = assertHelperCanBeHired;

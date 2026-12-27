const {userContactRead:contactRead}=require('../security/userContactRead');
const ASSIGNED_CONTACT=[{alias:'cu',prefix:'consultant',fields:{email:'consultant_email'},deleted:'null'}];
const MATCH_CONTACT=[{alias:'u',prefix:'consultant',fields:{email:'email'},deleted:'null'}];
const db = require('../db');
const logger = require('../utils/logger');
const { maskEmail } = require('../utils/directQuote');
const { sendEmail } = require('../utils/email');
const escapeHtml = require('../utils/escapeHtml');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { logAdminAction } = require('../services/auditService');
const { csvCell } = require('../utils/csv');
const { getCutFloorBps, effectiveCutBps, clampCutBps } = require('../services/consultantCutService');
// F1b/F10 (2026-12-12 audit): addressed intake and admin assignment run
// the one shared eligibility gate, and the intake price comes from the
// server catalog, never the posted package_price.
const { checkConsultantEligibility, isUuid } = require('../services/consultantEligibility');
const { lookupIntakePackage } = require('../services/consultingIntakePackages');
const { minimumPackageGate } = require('../services/consultantPricingCurrency');
const {
  createPayoutForCompletedRequest,
  attemptPayout,
  getPayoutByRequestId,
  retryPayoutByRequestId,
} = require('../services/consultantPayoutService');

function sanitizeCountry(code) {
  const value = String(code || '').trim().toUpperCase();
  return value.length === 2 ? value : null;
}

/**
 * Submit a Founder Development Program intake form
 * POST /api/consulting/business-launch/submit
 */
async function submitBusinessLaunchRequest(req, res) {
  const {
    email,
    first_name,
    last_name,
    phone,
    referral_source,
    skill_description,
    target_market,
    has_revenue,
    business_name_decided,
    business_name,
    operating_country,
    operating_state,
    setup_items_selected,
    select_all_chosen,
    current_phase,
    additional_notes,
    urgency,
    package_selected,
    access_request_id,
    consultant_id,
  } = req.body;

  // Validation
  if (!email || !first_name || !last_name || !phone) {
    return res.status(400).json({ error: 'Name, email, and phone are required' });
  }

  if (!skill_description || !target_market || !operating_country || !operating_state || !package_selected) {
    return res.status(400).json({ error: 'Missing required fields (country and state/city required)' });
  }
  // F10: the price is server-owned. The posted package_price is ignored
  // outright; an unknown package cannot be priced, so it cannot submit.
  const serverPackage = lookupIntakePackage(package_selected);
  if (!serverPackage) {
    return res.status(400).json({ error: 'Select a valid package.', code: 'invalid_package' });
  }
  const serverPackagePrice = serverPackage.priceDollars;
  const setupItems = Array.isArray(setup_items_selected) ? setup_items_selected : [];
  const applicationId = access_request_id == null ? null : String(access_request_id);
  if (applicationId !== null && (!req.user?.id || !/^[1-9]\d{0,17}$/.test(applicationId))) {
    return res.status(404).json({ error: 'Application not found.', code: 'access_request_not_found' });
  }

  try {
    const client = await db.connect();

    try {
      await client.query('BEGIN');

      if (applicationId !== null) {
        const application = await client.query(
          `SELECT id FROM access_requests
           WHERE id = $1 AND applicant_id = $2 AND capability IN ('business.own', 'restaurant.own')
             AND status IN ('draft', 'submitted', 'in_review', 'needs_information')
           FOR SHARE`, [applicationId, req.user.id],
        );
        if (!application.rowCount) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Application not found.', code: 'access_request_not_found' });
        }
      }

      // Group 10 Slice B (511, D-104) + F1b (2026-12-12 audit): the
      // intake may address a consultant directly (from their public
      // profile), but addressing is an assignment write, so it runs the
      // same shared eligibility gate as admin assignment: approved and
      // active profile, paying-client grant in enforce mode, accepting
      // new referrals, and capacity (referral limit, minimum package,
      // bookable availability). Self-addressing is refused. The
      // consultant's default cut prices the referral the same way admin
      // assignment does, from the server catalog price.
      let addressedConsultantId = null;
      let assignedCut = null;
      if (consultant_id !== undefined && consultant_id !== null && consultant_id !== '') {
        if (req.user?.id && String(req.user.id) === String(consultant_id)) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: 'You cannot address an inquiry to yourself.',
            code: 'self_addressed_consultant',
          });
        }
        if (!isUuid(consultant_id)) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'The selected consultant is not available.' });
        }
        const eligibility = await checkConsultantEligibility(client, consultant_id, {
          requireAccepting: true,
          requireCapacity: true,
          packagePriceCents: serverPackage.priceCents,
          packagePriceCurrency: 'USD',
          lockProfile: true,
          lockGrant: true,
        });
        if (!eligibility.eligible) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: 'The selected consultant is not available.',
            code: eligibility.code,
          });
        }
        const profile = eligibility.profile;
        if (profile.email && String(email).trim().toLowerCase() === String(profile.email).trim().toLowerCase()) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            error: 'You cannot address an inquiry to yourself.',
            code: 'self_addressed_consultant',
          });
        }
        addressedConsultantId = profile.user_id;
        // G10-8 (D-938, D-963): the intake prices from the consultant's
        // default cut, floored. A grandfathered below-floor cut pays
        // the floor unless an admin approved that exact value.
        const floorBps = await getCutFloorBps();
        const oxsteedCutBps = effectiveCutBps(profile.default_oxsteed_cut_bps ?? 0, floorBps, profile.cut_below_floor_approved_bps);
        const totalPriceCents = serverPackage.priceCents;
        assignedCut = {
          oxsteed_cut_bps: oxsteedCutBps,
          consultant_cut_bps: Math.max(0, 10000 - oxsteedCutBps),
          total_price_cents: totalPriceCents,
          oxsteed_share_cents: Math.round(totalPriceCents * (oxsteedCutBps / 10000)),
          consultant_share_cents: Math.max(0, totalPriceCents - Math.round(totalPriceCents * (oxsteedCutBps / 10000))),
        };
      }

      // Insert the consulting request
      const result = await client.query(
        `INSERT INTO consulting_requests (
          user_id, email, first_name, last_name, phone, referral_source,
          skill_description, target_market, has_revenue, business_name_decided,
          business_name, operating_country, operating_state, setup_items_selected, select_all_chosen,
          current_phase, additional_notes, urgency, package_selected, package_price,
          status, access_request_id,
          consultant_assigned_id, consultant_assignment_status, consultant_assigned_at,
          assigned_oxsteed_cut_bps, assigned_consultant_cut_bps,
          estimated_total_price_cents, estimated_oxsteed_share_cents, estimated_consultant_share_cents
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
          $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, 'pending', $21,
          $22, CASE WHEN $22::uuid IS NULL THEN 'unassigned' ELSE 'assigned' END,
          CASE WHEN $22::uuid IS NULL THEN NULL ELSE NOW() END,
          $23, $24, $25, $26, $27
        ) RETURNING id, created_at`,
        [
          req.user?.id || null,
          email,
          first_name,
          last_name,
          phone,
          referral_source,
          skill_description,
          target_market,
          has_revenue,
          business_name_decided,
          business_name || null,
          operating_country,
          operating_state,
          JSON.stringify(setupItems),
          select_all_chosen || false,
          current_phase || null,
          additional_notes || null,
          urgency,
          package_selected,
          serverPackagePrice,
          applicationId,
          addressedConsultantId,
          assignedCut?.oxsteed_cut_bps ?? 0,
          assignedCut?.consultant_cut_bps ?? 10000,
          assignedCut?.total_price_cents ?? null,
          assignedCut?.oxsteed_share_cents ?? null,
          assignedCut?.consultant_share_cents ?? null,
        ]
      );

      const requestId = result.rows[0].id;
      const createdAt = result.rows[0].created_at;

      await client.query('COMMIT');

      // Group 10 Slice B (511): tell the addressed consultant an inquiry
      // arrived for them. Fire-and-forget: the request is already saved.
      if (addressedConsultantId) {
        const { sendNotification } = require('../services/notificationService');
        try {
          await sendNotification({
            userId: addressedConsultantId,
            type: 'consulting_inquiry_assigned',
            title: 'New consulting inquiry for you',
            body: `${first_name.trim()} ${last_name.trim()} sent you a business-launch inquiry.`,
            data: { requestId },
            action_url: '/consulting/contractor-dashboard',
            idempotencyKey: `consulting-inquiry-request-${requestId}`,
          });
        } catch (e) {
          logger.warn('Failed to notify addressed consultant of inquiry', { requestId, error: e.message });
        }
      }

      // Send confirmation email to client (non-blocking)
      sendClientConfirmationEmail(
        email,
        first_name,
        package_selected,
        serverPackagePrice,
        setupItems,
        select_all_chosen
      ).catch(err => {
        logger.error('Failed to send confirmation email', { requestId, code: err.code });
      });

      // Send admin notification (non-blocking)
      notifyAdminOfNewRequest({
        requestId,
        name: `${first_name} ${last_name}`,
        email,
        phone,
        package_selected,
        urgency,
        operating_state,
        setup_items_selected: select_all_chosen ? 'All items' : setupItems.length,
        createdAt,
      }).catch(err => {
        logger.error('Failed to send admin notification', { requestId, err });
      });

      logger.info('Business launch request submitted', {
        requestId,
        package_selected,
        urgency,
      });

      return res.status(201).json({
        success: true,
        requestId,
        consultant_assigned_id: addressedConsultantId,
        message: 'Your request has been submitted. Check your email for confirmation.',
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('Error submitting business launch request', { err });
    return res.status(500).json({ error: 'Failed to submit request. Please try again.' });
  }
}

/**
 * Get all consulting requests (admin only, paginated)
 * GET /api/consulting/business-launch/requests?page=1&limit=20&status=pending&package=launch
 */
async function getBusinessLaunchRequests(req, res) {
  const { page = 1, limit = 20, status, package: pkg, urgency, state, country, search } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);

  try {
    let whereConditions = [];
    let params = [];
    let paramIndex = 1;

    if (status) {
      whereConditions.push(`cr.status = $${paramIndex++}`);
      params.push(status);
    }

    if (pkg) {
      whereConditions.push(`cr.package_selected = $${paramIndex++}`);
      params.push(pkg);
    }

    if (urgency) {
      whereConditions.push(`cr.urgency = $${paramIndex++}`);
      params.push(urgency);
    }

    if (state) {
      whereConditions.push(`cr.operating_state = $${paramIndex++}`);
      params.push(state);
    }

    if (country) {
      whereConditions.push(`cr.operating_country = $${paramIndex++}`);
      params.push(String(country).trim().toUpperCase());
    }

    if (search) {
      whereConditions.push(`(cr.first_name ILIKE $${paramIndex} OR cr.last_name ILIKE $${paramIndex} OR cr.email ILIKE $${paramIndex})`);
      params.push(`%${search}%`);
      paramIndex++;
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    // Get total count
    const countResult = await db.query(
      `SELECT COUNT(*) as total FROM consulting_requests ${whereClause}`,
      params
    );
    const total = parseInt(countResult.rows[0].total);

    // Get paginated results
    params.push(parseInt(limit));
    params.push(offset);

    const result = await db.query(
      `SELECT
        id, email, first_name, last_name, phone, referral_source,
        skill_description, target_market, has_revenue, business_name,
        operating_country, operating_state, setup_items_selected, select_all_chosen,
        current_phase, urgency, package_selected, package_price, status,
        consultant_assigned_id, consultant_assignment_status,
        consultant_assigned_at, consultant_follow_up_at,
        assigned_oxsteed_cut_bps, assigned_consultant_cut_bps,
        estimated_oxsteed_share_cents, estimated_consultant_share_cents,
        cu.first_name AS consultant_first_name,
        cu.last_name AS consultant_last_name,
        cp.headline AS consultant_headline,
        cr.created_at, cr.updated_at
      FROM consulting_requests cr
      LEFT JOIN users cu ON cr.consultant_assigned_id = cu.id
      LEFT JOIN consultant_contractor_profiles cp ON cp.user_id = cr.consultant_assigned_id
      ${whereClause}
      ORDER BY cr.created_at DESC
      LIMIT $${paramIndex++} OFFSET $${paramIndex++}`,
      params
    );

    return res.json({
      data: result.rows,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit)),
      },
    });
  } catch (err) {
    logger.error('Error fetching business launch requests', { err });
    return res.status(500).json({ error: 'Failed to fetch requests' });
  }
}

/**
 * Export consulting requests as CSV (admin only)
 * GET /api/consulting/business-launch/requests/export?status=&package=&urgency=&state=&country=&search=
 *
 * ADM-093: the PII-containing export previously ran entirely in the browser
 * with no server record. It now runs server-side and writes one audit log
 * entry per export (who, when, row count, filters) to admin_audit_log.
 */

const EXPORT_ROW_CAP = 10000;

async function exportBusinessLaunchRequests(req, res) {
  const { status, package: pkg, urgency, state, country, search } = req.query;

  try {
    const whereConditions = [];
    const params = [];
    let paramIndex = 1;

    if (status) {
      whereConditions.push(`cr.status = $${paramIndex++}`);
      params.push(status);
    }
    if (pkg) {
      whereConditions.push(`cr.package_selected = $${paramIndex++}`);
      params.push(pkg);
    }
    if (urgency) {
      whereConditions.push(`cr.urgency = $${paramIndex++}`);
      params.push(urgency);
    }
    if (state) {
      whereConditions.push(`cr.operating_state = $${paramIndex++}`);
      params.push(state);
    }
    if (country) {
      whereConditions.push(`cr.operating_country = $${paramIndex++}`);
      params.push(String(country).trim().toUpperCase());
    }
    if (search) {
      whereConditions.push(`(cr.first_name ILIKE $${paramIndex} OR cr.last_name ILIKE $${paramIndex} OR cr.email ILIKE $${paramIndex})`);
      params.push(`%${search}%`);
      paramIndex++;
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    const result = await db.query(
      `SELECT
         cr.first_name, cr.last_name, cr.email, cr.phone,
         cr.package_selected, cr.operating_country, cr.operating_state,
         cr.urgency, cr.status, cr.created_at
       FROM consulting_requests cr
       ${whereClause}
       ORDER BY cr.created_at DESC
       LIMIT $${paramIndex}`,
      [...params, EXPORT_ROW_CAP]
    );

    const rows = result.rows;

    // ADM-093: every export is recorded — who ran it, when, how many rows, and
    // which filters were applied.
    await logAdminAction({
      adminId: req.user?.id,
      action: 'business_launch_export',
      targetType: 'consulting_requests',
      description: `Exported ${rows.length} business launch request(s) to CSV`,
      after: {
        rowCount: rows.length,
        truncated: rows.length >= EXPORT_ROW_CAP,
        filters: { status: status || null, package: pkg || null, urgency: urgency || null, state: state || null, country: country || null, search: search || null },
      },
      req,
    });

    const header = ['Name', 'Email', 'Phone', 'Package', 'Country', 'State', 'Urgency', 'Status', 'Submitted'];
    const lines = [header.map(csvCell).join(',')];
    for (const r of rows) {
      lines.push([
        `${r.first_name || ''} ${r.last_name || ''}`.trim(),
        r.email || '',
        r.phone || '',
        r.package_selected || '',
        r.operating_country || '',
        r.operating_state || '',
        r.urgency || '',
        r.status || '',
        r.created_at ? new Date(r.created_at).toISOString().slice(0, 10) : '',
      ].map(csvCell).join(','));
    }

    const filename = `business-launch-requests-${new Date().toISOString().slice(0, 10)}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(lines.join('\r\n'));
  } catch (err) {
    logger.error('Error exporting business launch requests', { err });
    return res.status(500).json({ error: 'Failed to export requests' });
  }
}

/**
 * Get a single consulting request by ID
 * GET /api/consulting/business-launch/requests/:id
 */
async function getBusinessLaunchRequest(req, res) {
  const { id } = req.params;

  try {
    const result = await db.query(
      `SELECT
         cr.*,
         cu.first_name AS consultant_first_name,
         cu.last_name AS consultant_last_name,
         ${contactRead.projectJoined(ASSIGNED_CONTACT)},
         cp.headline AS consultant_headline,
         cp.home_country AS consultant_home_country,
         cp.home_region AS consultant_home_region,
         cp.home_city AS consultant_home_city,
         cp.languages AS consultant_languages,
         cp.specialties AS consultant_specialties,
         cp.accepts_virtual_consulting
       FROM consulting_requests cr
       LEFT JOIN users cu ON cr.consultant_assigned_id = cu.id
       LEFT JOIN consultant_contractor_profiles cp ON cp.user_id = cr.consultant_assigned_id
       WHERE cr.id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Request not found' });
    }

    return res.json(contactRead.hydrateJoined(result.rows[0],ASSIGNED_CONTACT));
  } catch (err) {
    logger.error('Error fetching business launch request', { id, err });
    return res.status(500).json({ error: 'Failed to fetch request' });
  }
}

async function getMatchedConsultants(req, res) {
  const country = sanitizeCountry(req.query.country);
  const region = String(req.query.region || '').trim();
  const packagePriceCents = Math.max(0, Math.round(Number(req.query.package_price || 0) * 100));

  try {
    const result = await db.query(
      `SELECT
         p.user_id,
         u.first_name,
         u.last_name,
         ${contactRead.encrypted?contactRead.projectJoined(MATCH_CONTACT):'u.email'},
         p.headline,
         p.bio,
         p.home_country,
         p.home_region,
         p.home_city,
         p.coverage_countries,
         p.coverage_regions,
         p.languages,
         p.specialties,
         p.years_experience,
         p.default_oxsteed_cut_bps,
         p.minimum_package_price_cents,
         p.minimum_package_price_currency,
         p.active_referral_limit,
         p.accepts_new_referrals,
         p.accepts_virtual_consulting,
         p.timezone,
         COUNT(cr.id) FILTER (
           WHERE cr.consultant_assigned_id = p.user_id
             AND cr.consultant_assignment_status NOT IN ('unassigned', 'lost', 'completed', 'declined')
         ) AS active_referrals,
         CASE
           WHEN $1::text IS NOT NULL AND $1 = ANY(p.coverage_countries) AND $2::text <> '' AND $2 = ANY(p.coverage_regions) THEN 3
           WHEN $1::text IS NOT NULL AND $1 = ANY(p.coverage_countries) THEN 2
           WHEN p.accepts_virtual_consulting = TRUE THEN 1
           ELSE 0
         END AS match_score
       FROM consultant_contractor_profiles p
       JOIN users u ON u.id = p.user_id
       LEFT JOIN consulting_requests cr ON cr.consultant_assigned_id = p.user_id
       WHERE p.is_active = TRUE
         AND p.approval_status = 'approved'
         AND p.accepts_new_referrals = TRUE
         AND u.is_active = TRUE AND u.deleted_at IS NULL AND NOT COALESCE(u.is_banned, FALSE)
         AND (NOT COALESCE(u.is_suspended, FALSE) OR u.suspended_until <= NOW())
         AND EXISTS (
           SELECT 1 FROM access_grants ag
           WHERE ag.user_id = p.user_id
             AND ag.capability = 'consultant.accept_paying_clients'
             AND ag.subject_key = 'self' AND ag.status = 'active'
             AND (ag.expires_at IS NULL OR ag.expires_at > NOW())
         )
         AND (
           $1::text IS NULL
           OR $1 = ANY(p.coverage_countries)
           OR p.accepts_virtual_consulting = TRUE
         )
       GROUP BY p.user_id, u.id
       HAVING p.active_referral_limit < 0 OR COUNT(cr.id) FILTER (
         WHERE cr.consultant_assigned_id = p.user_id
           AND cr.consultant_assignment_status NOT IN ('unassigned', 'lost', 'completed', 'declined')
       ) < p.active_referral_limit
       ORDER BY match_score DESC, active_referrals ASC, p.updated_at DESC
       LIMIT 200`,
      [country, region]
    );

    // D-2291: the package price is USD catalog cents; each minimum is
    // denominated in its stored currency and converts at the
    // admin-posted FX rate before comparing. No posted rate means not
    // matchable at this package (fail closed), never a raw comparison.
    let consultants = result.rows;
    if (packagePriceCents > 0) {
      const gated = [];
      for (const row of consultants) {
        const gate = await minimumPackageGate(db, row, packagePriceCents, 'USD');
        if (gate.ok) gated.push(row);
        if (gated.length >= 40) break;
      }
      consultants = gated;
    } else {
      consultants = consultants.slice(0, 40);
    }
    return res.json({ consultants:consultants.map(row=>contactRead.hydrateJoined(row,MATCH_CONTACT)) });
  } catch (err) {
    logger.error('Error fetching matched consultants', { err });
    return res.status(500).json({ error: 'Failed to fetch consultants' });
  }
}

async function assignConsultant(req, res) {
  const { id } = req.params;
  const {
    consultant_user_id,
    assigned_oxsteed_cut_bps,
    note_text,
  } = req.body;

  if (!consultant_user_id) {
    return res.status(400).json({ error: 'consultant_user_id is required' });
  }

  try {
    const client = await db.connect();
    try {
      await client.query('BEGIN');

      const requestResult = await client.query(
        `SELECT * FROM consulting_requests WHERE id = $1 FOR UPDATE`,
        [id]
      );

      if (!requestResult.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Request not found' });
      }

      const launchRequest = requestResult.rows[0];

      // Reassignment guard (2026-12-16 consultant slice, D-2284): an
      // admin assignment used to reset any referral to 'assigned',
      // including one already engaged, won, completed, paused, lost, or
      // holding a sent proposal the client was deciding on. Only
      // pre-engagement states may be (re)assigned: unassigned, assigned,
      // the intro/discovery stages before any proposal is sent, and
      // declined (the prior consultant refused, so the referral needs a
      // new home). Everything else fails closed; the referral must be
      // resolved through its own lifecycle first.
      const REASSIGNABLE_STATUSES = new Set([
        'unassigned', 'assigned', 'intro_pending', 'intro_sent',
        'discovery_scheduled', 'declined',
      ]);
      const currentStatus = launchRequest.consultant_assignment_status;
      if (!REASSIGNABLE_STATUSES.has(currentStatus)) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'This referral cannot be reassigned in its current state.',
          code: 'referral_not_reassignable',
          status: currentStatus,
        });
      }
      const sameConsultant = Boolean(launchRequest.consultant_assigned_id)
        && String(launchRequest.consultant_assigned_id) === String(consultant_user_id);

      // F1b (2026-12-12 audit): self-assignment is refused outright. An
      // admin who is also a consultant assigning a referral to
      // themselves at an explicit 0 bps cut was the self-dealing door;
      // a second person must make this assignment.
      if (req.user?.id && String(req.user.id) === String(consultant_user_id)) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'You cannot assign a referral to yourself. Another admin must make this assignment.',
          code: 'consultant_self_assignment',
        });
      }

      const totalPriceCents = Math.max(0, Math.round(Number(launchRequest.package_price || 0) * 100));

      // The one shared eligibility gate: approved and active profile,
      // accepting new referrals, paying-client grant in enforce mode,
      // and capacity (active-referral limit, minimum package price,
      // and bookable availability inside the next 14 days, D-1429).
      const eligibility = await checkConsultantEligibility(client, consultant_user_id, {
        requireAccepting: true,
        requireCapacity: true,
        excludeRequestId: id,
        packagePriceCents: totalPriceCents,
        packagePriceCurrency: 'USD',
        lockProfile: true,
        lockGrant: true,
      });
      if (!eligibility.eligible) {
        await client.query('ROLLBACK');
        if (eligibility.code === 'consultant_profile_not_approved'
          || eligibility.code === 'consultant_not_accepting') {
          return res.status(404).json({ error: 'Consultant profile not found or inactive.' });
        }
        if (eligibility.code === 'consultant_at_capacity') {
          return res.status(409).json({ error: 'Consultant is already at their active referral limit.' });
        }
        if (eligibility.code === 'consultant_minimum_package') {
          return res.status(409).json({ error: 'Consultant minimum package requirement is higher than this launch package.', code: eligibility.code });
        }
        if (eligibility.code === 'consultant_minimum_package_fx_missing') {
          return res.status(409).json({
            error: 'No posted FX rate exists for this consultant minimum package currency, so the minimum cannot be verified against this launch package.',
            code: eligibility.code,
          });
        }
        if (eligibility.code === 'consultant_no_availability') {
          return res.status(409).json({
            error: 'This consultant has no bookable availability in the next 14 days.',
            code: 'consultant_no_availability',
          });
        }
        return res.status(409).json({ error: 'This consultant is not eligible for a new referral.', code: eligibility.code });
      }
      const consultant = eligibility.profile;

      // G10-8 (D-938, D-963) + F1b: an explicit admin-assigned cut is
      // floored exactly like the consultant's default. It used to stand
      // as written, so an explicit 0 bps cut paid OxSteed nothing; now
      // a below-floor cut pays the floor unless an admin approved that
      // exact below-floor value through the cut-request flow.
      const explicitCut = assigned_oxsteed_cut_bps == null ? null : clampCutBps(assigned_oxsteed_cut_bps);
      const floorBps = await getCutFloorBps();
      const oxsteedCutBps = effectiveCutBps(
        explicitCut != null ? explicitCut : (consultant.default_oxsteed_cut_bps ?? 0),
        floorBps,
        consultant.cut_below_floor_approved_bps,
      );
      const oxsteedShareCents = Math.round(totalPriceCents * (oxsteedCutBps / 10000));
      const consultantShareCents = Math.max(0, totalPriceCents - oxsteedShareCents);

      // D-2284: handing the referral to a different consultant
      // withdraws every open (draft or sent) proposal that is not the
      // new consultant's own, in this transaction, so the new
      // consultant never inherits the prior consultant's terms and the
      // client is never left deciding on a departed consultant's
      // offer. A same-consultant reprice keeps their draft.
      let withdrawnProposalIds = [];
      if (!sameConsultant) {
        const { rows: withdrawn } = await client.query(
          `UPDATE consulting_engagement_proposals
              SET status = 'withdrawn', decided_by = $3, decided_at = NOW(),
                  decision_reason = 'Consultant reassigned', updated_at = NOW()
            WHERE request_id = $1 AND status IN ('draft', 'sent')
              AND consultant_id IS DISTINCT FROM $2
            RETURNING id`,
          [id, consultant_user_id, req.user?.id || null]
        );
        withdrawnProposalIds = withdrawn.map((row) => row.id);
      }

      // A same-consultant reprice mid-intro/discovery keeps the stage
      // it already reached; only a fresh assignment (or re-offering a
      // declined referral) lands on 'assigned'.
      const nextStatus = sameConsultant
        && ['intro_pending', 'intro_sent', 'discovery_scheduled'].includes(currentStatus)
        ? currentStatus
        : 'assigned';

      const updateResult = await client.query(
        `UPDATE consulting_requests
         SET consultant_assigned_id = $1,
             consultant_assignment_status = $9::varchar,
             consultant_assigned_at = CASE WHEN $9::varchar = 'assigned' THEN NOW() ELSE consultant_assigned_at END,
             assigned_oxsteed_cut_bps = $2,
             assigned_consultant_cut_bps = $3,
             estimated_total_price_cents = $4,
             estimated_oxsteed_share_cents = $5,
             estimated_consultant_share_cents = $6,
             consultant_status_notes = CASE WHEN consultant_assigned_id = $1
               THEN COALESCE($7, consultant_status_notes) ELSE $7 END,
             consultant_follow_up_at = CASE WHEN consultant_assigned_id = $1 THEN consultant_follow_up_at END,
             consultant_last_contacted_at = CASE WHEN consultant_assigned_id = $1 THEN consultant_last_contacted_at END,
             consultant_intro_sent_at = CASE WHEN consultant_assigned_id = $1 THEN consultant_intro_sent_at END,
             updated_at = NOW()
         WHERE id = $8 AND consultant_assignment_status = $10::varchar
         RETURNING *`,
        [
          consultant_user_id,
          oxsteedCutBps,
          Math.max(0, 10000 - oxsteedCutBps),
          totalPriceCents,
          oxsteedShareCents,
          consultantShareCents,
          note_text?.trim() || null,
          id,
          nextStatus,
          currentStatus,
        ]
      );
      if (!updateResult.rows.length) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'This referral cannot be reassigned in its current state.',
          code: 'referral_not_reassignable',
          status: currentStatus,
        });
      }

      await client.query(
        `INSERT INTO consulting_request_referral_log (request_id, actor_id, event_type, note_text, metadata)
         VALUES ($1, $2, 'consultant_assigned', $3, $4::jsonb)`,
        [
          id,
          req.user?.id || null,
          note_text?.trim() || null,
          JSON.stringify({
            consultant_user_id,
            previous_consultant_user_id: launchRequest.consultant_assigned_id || null,
            previous_status: currentStatus,
            withdrawn_proposal_ids: withdrawnProposalIds,
            oxsteed_cut_bps: oxsteedCutBps,
            consultant_share_cents: consultantShareCents,
            oxsteed_share_cents: oxsteedShareCents,
          }),
        ]
      );

      await client.query('COMMIT');

      sendEmail({
        to: consultant.email,
        subject: 'New OxSteed local consulting referral assigned',
        html: `
          <p>Hi ${escapeHtml(consultant.first_name)},</p>
          <p>OxSteed assigned you a new business-launch referral for ${escapeHtml(launchRequest.first_name)} ${escapeHtml(launchRequest.last_name)}.</p>
          <p><strong>Market:</strong> ${escapeHtml(launchRequest.operating_country || '-')} / ${escapeHtml(launchRequest.operating_state || '-')}</p>
          <p><strong>Package:</strong> ${escapeHtml(launchRequest.package_selected || '-')} (${escapeHtml(launchRequest.package_price || 0)})</p>
          <p><strong>Your estimated share:</strong> $${(consultantShareCents / 100).toFixed(2)}</p>
          <p>Log in to your contractor dashboard to review the lead and continue the introduction.</p>
        `,
      }).catch((err) => {
        logger.warn('Failed to send consultant assignment email', { id, consultant_user_id, err: err.message });
      });

      // Group 10 Slice E (G10-31 residual, D-1428): the client is NOT
      // emailed here. At assignment the consultant has not accepted yet,
      // and a decline would strand an already-introduced client. The
      // introduction goes out when the consultant accepts (intro_pending)
      // in updateMyReferral, which also stamps consultant_intro_sent_at.
      return res.json({
        message: 'Consultant assigned successfully.',
        request: updateResult.rows[0],
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('Error assigning consultant to business launch request', { id, err });
    return res.status(500).json({ error: 'Failed to assign consultant.' });
  }
}

/**
 * Update consulting request status
 * PATCH /api/consulting/business-launch/requests/:id
 */
async function updateBusinessLaunchRequestStatus(req, res) {
  const { id } = req.params;
  const { status, notes } = req.body;

  const validStatuses = ['pending', 'contacted', 'kickoff_scheduled', 'in_progress', 'completed', 'cancelled', 'archived'];

  if (!status || !validStatuses.includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }

  try {
    const client = await db.connect();

    try {
      await client.query('BEGIN');

      // Get current status and request details
      const currentResult = await client.query(
        `SELECT * FROM consulting_requests WHERE id = $1`,
        [id]
      );

      if (currentResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Request not found' });
      }

      const request = currentResult.rows[0];
      const oldStatus = request.status;

      // Update status
      const updateResult = await client.query(
        `UPDATE consulting_requests
         SET status = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [status, id]
      );

      // Log the change
      await client.query(
        `INSERT INTO consulting_request_audit_log (request_id, admin_id, old_status, new_status, notes)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, req.user?.id || null, oldStatus, status, notes || null]
      );

      // G10-1: a transition into 'completed' creates the consultant payout
      // row atomically with the status change, so a completion can never
      // lose its payout to a crash between the two writes. The Credit load
      // itself runs after COMMIT (it opens its own transaction) and never
      // blocks the status change: a failed load is recorded on the payout
      // row (parked/failed) and retried by the sweeper. The admin id is
      // guaranteed by requireAdmin on this route; a missing id fails the
      // whole change closed rather than creating an un-retryable payout.
      let payoutRow = null;
      if (status === 'completed' && oldStatus !== 'completed') {
        payoutRow = await createPayoutForCompletedRequest(client, {
          request,
          adminUserId: req.user?.id || null,
        });
      }

      await client.query('COMMIT');

      logger.info('Business launch request status updated', {
        requestId: id,
        oldStatus,
        newStatus: status,
        adminId: req.user?.id,
      });

      // G10-1: attempt the payout after COMMIT. Never fails the response.
      let payout = payoutRow;
      if (payoutRow) {
        try {
          payout = await attemptPayout(payoutRow.id, { actorUserId: req.user?.id || null });
        } catch (err) {
          logger.error('Consultant payout attempt errored after completion', {
            requestId: id,
            payoutId: payoutRow.id,
            err,
          });
        }
      } else if (status === 'completed') {
        // Re-marking an already-completed request creates no new row;
        // report the existing payout so the admin always sees its state.
        try {
          payout = await getPayoutByRequestId(id);
        } catch (err) {
          logger.warn('Consultant payout lookup failed after status update', {
            requestId: id,
            err: err.message,
          });
        }
      }

      // Send notification email to customer (non-blocking)
      sendStatusUpdateEmail(request, status).catch(err => {
        logger.error('Failed to send status update email', { requestId: id, email: maskEmail(request.email), err }); // Dec 2 B6
      });

      return res.json({
        message: 'Status updated successfully',
        request: updateResult.rows[0],
        payout,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('Error updating business launch request status', { id, err });
    return res.status(500).json({ error: 'Failed to update status' });
  }
}

/**
 * Retry the consultant payout for a request (G10-1).
 * POST /api/consulting/business-launch/requests/:id/payout/retry
 * Admin-only (manage_operations). Re-attempts a pending / parked /
 * failed payout under its original idempotency key, so a retry can never
 * pay twice; a paid payout returns as-is. The retrying admin is the
 * Credit actor for this attempt.
 */
async function retryConsultantPayout(req, res) {
  const { id } = req.params;
  try {
    const payout = await retryPayoutByRequestId(id, { actorUserId: req.user?.id || null });
    if (!payout) {
      return res.status(404).json({ error: 'No consultant payout exists for this request' });
    }
    return res.json({ message: 'Payout retry attempted', payout });
  } catch (err) {
    logger.error('Error retrying consultant payout', { id, err });
    return res.status(500).json({ error: 'Failed to retry consultant payout.' });
  }
}

/**
 * Send confirmation email to client
 */
async function sendClientConfirmationEmail(
  email,
  firstName,
  packageSelected,
  packagePrice,
  setupItems,
  selectAllChosen
) {
  const packageNames = {
    foundation: 'Business Foundation',
    launch: 'Business Launch',
    accelerator: 'Business Accelerator',
  };

  const packageName = packageNames[packageSelected] || packageSelected;

  const html = `
    <div style="font-family: system-ui, -apple-system, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
      <div style="background: linear-gradient(135deg, #F97316 0%, #FB923C 100%); padding: 2rem; border-radius: 12px 12px 0 0; color: white; text-align: center;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 700;">OxSteed Business Launch</h1>
        <p style="margin: 0.5rem 0 0; font-size: 16px; opacity: 0.95;">Your Business Setup Journey Begins</p>
      </div>

      <div style="background: white; padding: 2rem; border: 1px solid #e5e7eb;">
        <p style="margin-top: 0; font-size: 16px;">Hi ${firstName},</p>

        <p style="color: #666; line-height: 1.6;">
          Thank you for submitting your OxSteed Business Launch request! We're excited to help you turn your skill into a real business.
        </p>

        <div style="background: #f9fafb; padding: 1.5rem; border-radius: 8px; margin: 1.5rem 0; border-left: 4px solid #F97316;">
          <h3 style="margin: 0 0 0.5rem; color: #1f2937;">Your Selected Package</h3>
          <p style="margin: 0.5rem 0; font-size: 18px; font-weight: 600; color: #F97316;">${packageName}</p>
          <p style="margin: 0; color: #666; font-size: 16px;">$${packagePrice}</p>
        </div>

        <h3 style="margin: 1.5rem 0 1rem; color: #1f2937; font-weight: 600;">What Happens Next</h3>
        <ol style="color: #666; line-height: 1.8; padding-left: 1.5rem;">
          <li>We review your request (usually within 24 hours)</li>
          <li>You'll receive a scheduling link to book your kickoff call</li>
          <li>We send you a pre-kickoff questionnaire to complete</li>
          <li>Your setup work begins after the kickoff call</li>
        </ol>

        <h3 style="margin: 1.5rem 0 1rem; color: #1f2937; font-weight: 600;">Before Your Kickoff Call, Please Prepare</h3>
        <ul style="color: #666; line-height: 1.8; padding-left: 1.5rem;">
          <li>Your government-issued ID (for identity verification during LLC filing)</li>
          <li>3 business name options you like (if you don't have one yet)</li>
          <li>A brief description of your top 1–2 services</li>
          <li>Any existing accounts you want to connect (Google, Apple ID, existing domain, etc.)</li>
        </ul>

        <p style="color: #666; margin-top: 1.5rem; line-height: 1.6;">
          Have any questions? Reach out to <strong>support@oxsteed.com</strong> anytime.
        </p>

        <p style="color: #999; font-size: 14px; margin-top: 2rem; border-top: 1px solid #e5e7eb; padding-top: 1rem;">
          <strong>Important:</strong> OxSteed Business Launch provides business setup implementation support only. We do not provide legal, tax, or financial advice. For questions involving legal entity selection, tax obligations, or regulated financial matters, please consult a licensed professional.
        </p>
      </div>

      <div style="background: #f3f4f6; padding: 1.5rem; border-radius: 0 0 12px 12px; text-align: center; font-size: 12px; color: #666;">
        <p style="margin: 0;">© ${new Date().getFullYear()} OxSteed. All rights reserved.</p>
        <p style="margin: 0.5rem 0 0;">Made for people turning their skills into real businesses.</p>
      </div>
    </div>
  `;

  const rendered = renderOxSteedEmail({
    language: 'en',
    preheader: 'Your Founder Development Program request was received',
    eyebrow: 'FOUNDER DEVELOPMENT PROGRAM',
    title: 'Your request was received',
    intro: `Hi ${firstName || 'there'},`,
    bodyText: `Thank you for submitting your OxSteed Founder Development Program request. Selected package: ${packageName}. Package price: $${packagePrice}.`,
    bodyHtml: `<p style="margin:0 0 16px;color:#334155;font-size:16px;line-height:1.65;">Thank you for submitting your OxSteed Founder Development Program request. We are excited to help you turn your skill into a real business.</p><h2 style="margin:22px 0 10px;color:#0f172a;font-size:17px;">Selected package</h2><p style="margin:0 0 16px;color:#334155;font-size:16px;line-height:1.6;"><strong>${escapeHtml(packageName)}</strong><br>$${escapeHtml(packagePrice)}</p><h2 style="margin:22px 0 10px;color:#0f172a;font-size:17px;">What happens next</h2><ol style="margin:0;padding-left:22px;color:#334155;font-size:15px;line-height:1.7;"><li>We review your request, usually within 24 hours.</li><li>We send a scheduling link for your kickoff call.</li><li>We send a pre-kickoff questionnaire.</li><li>Setup work begins after the kickoff call.</li></ol>`,
    cta: { label: 'View your request', url: '/business-launch-status' },
    notice: { title: 'Important', body: 'Founder Development Program provides implementation support only. Consult a licensed professional for legal, tax, or regulated financial advice.', tone: 'warning' },
    footerText: 'Questions? Contact support@oxsteed.com.',
  });

  try {
    await sendEmail({
      to: email,
      subject: 'Your OxSteed Business Launch Request Has Been Received',
      html: rendered.html,
      text: rendered.text,
      idempotencyKey: `founder-program:confirmation:${email}:${packageSelected}`,
    });
  } catch (err) {
    logger.error('Failed to send confirmation email', { email, err });
    throw err;
  }
}

/**
 * Send status update email to customer
 */
async function sendStatusUpdateEmail(request, newStatus) {
  const statusMessages = {
    pending: {
      subject: 'We received your Founder Development Program application',
      message: 'We have received your intake form and are reviewing it. Our team will reach out within 24 hours.',
    },
    contacted: {
      subject: 'Next steps for your Founder Development Program',
      message: 'We have reviewed your submission and will be reaching out shortly with next steps and to schedule your kickoff call.',
    },
    kickoff_scheduled: {
      subject: 'Your Founder Development Program kickoff is scheduled!',
      message: 'Your kickoff call is now scheduled. Check your email for the calendar invite and preparation materials.',
    },
    in_progress: {
      subject: 'Your Business Launch implementation has begun!',
      message: 'We are now implementing your business setup. You will receive updates as each component is completed.',
    },
    completed: {
      subject: 'Congratulations! Your Business Launch is complete',
      message: 'Your business is now fully set up and ready to launch. We wish you success in your new venture!',
    },
    cancelled: {
      subject: 'Your Founder Development Program request has been cancelled',
      message: 'Your intake form request has been cancelled. If you have any questions, please contact support.',
    },
  };

  const { subject, message } = statusMessages[newStatus] || {
    subject: 'Founder Development Program Status Update',
    message: 'Your request status has been updated.',
  };

  const html = `
    <div style="font-family: system-ui, -apple-system, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
      <div style="background: linear-gradient(135deg, #F97316 0%, #FB923C 100%); padding: 2rem; border-radius: 12px 12px 0 0; color: white; text-align: center;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 700;">OxSteed Business Launch</h1>
        <p style="margin: 0.5rem 0 0; font-size: 16px; opacity: 0.95;">Program Update</p>
      </div>

      <div style="background: white; padding: 2rem; border: 1px solid #e5e7eb;">
        <p style="margin-top: 0; font-size: 16px;">Hi ${request.first_name},</p>

        <p style="color: #666; line-height: 1.6;">
          ${message}
        </p>

        <div style="background: #f9fafb; padding: 1.5rem; border-radius: 8px; margin: 1.5rem 0; border-left: 4px solid #F97316;">
          <h3 style="margin: 0 0 0.5rem; color: #1f2937;">Current Status</h3>
          <p style="margin: 0.5rem 0; font-size: 18px; font-weight: 600; color: #F97316;">${newStatus.replace('_', ' ').toUpperCase()}</p>
        </div>

        <h3 style="margin: 1.5rem 0 1rem; color: #1f2937; font-weight: 600;">Your Business Launch Details</h3>
        <ul style="color: #666; line-height: 1.8; padding-left: 1.5rem;">
          <li><strong>Package:</strong> ${request.package_selected}</li>
          <li><strong>Business Focus:</strong> ${request.skill_description}</li>
          <li><strong>Target Market:</strong> ${request.target_market}</li>
          ${request.business_name ? `<li><strong>Business Name:</strong> ${request.business_name}</li>` : ''}
        </ul>

        <p style="color: #666; margin-top: 1.5rem; line-height: 1.6;">
          Have any questions? Reach out to <strong>support@oxsteed.com</strong> anytime.
        </p>

        <p style="color: #999; font-size: 14px; margin-top: 2rem; border-top: 1px solid #e5e7eb; padding-top: 1rem;">
          <strong>Manage Your Progress:</strong> <a href="${process.env.APP_URL || 'https://oxsteed.com'}/business-launch-status" style="color: #F97316; text-decoration: none;">View your application status</a>
        </p>
      </div>

      <div style="background: #f3f4f6; padding: 1.5rem; border-radius: 0 0 12px 12px; text-align: center; font-size: 12px; color: #666;">
        <p style="margin: 0;">© ${new Date().getFullYear()} OxSteed. All rights reserved.</p>
        <p style="margin: 0.5rem 0 0;">Made for people turning their skills into real businesses.</p>
      </div>
    </div>
  `;

  const rendered = renderOxSteedEmail({
    language: 'en',
    preheader: subject,
    eyebrow: 'FOUNDER DEVELOPMENT PROGRAM',
    title: subject,
    intro: `Hi ${request.first_name || 'there'},`,
    bodyText: message,
    bodyHtml: `<p style="margin:0 0 16px;color:#334155;font-size:16px;line-height:1.65;">${escapeHtml(message)}</p><h2 style="margin:22px 0 10px;color:#0f172a;font-size:17px;">Current status</h2><p style="margin:0 0 16px;color:#c2410c;font-size:18px;font-weight:800;letter-spacing:.5px;">${escapeHtml(newStatus.replace(/_/g, ' ').toUpperCase())}</p><h2 style="margin:22px 0 10px;color:#0f172a;font-size:17px;">Request details</h2><p style="margin:0;color:#334155;font-size:15px;line-height:1.7;"><strong>Package:</strong> ${escapeHtml(request.package_selected || '-')}<br><strong>Business focus:</strong> ${escapeHtml(request.skill_description || '-')}<br><strong>Target market:</strong> ${escapeHtml(request.target_market || '-')} ${request.business_name ? `<br><strong>Business name:</strong> ${escapeHtml(request.business_name)}` : ''}</p>`,
    cta: { label: 'View application status', url: '/business-launch-status' },
    footerText: 'Questions? Contact support@oxsteed.com.',
  });

  try {
    await sendEmail({
      to: request.email,
      subject,
      html: rendered.html,
      text: rendered.text,
      idempotencyKey: `founder-program:status:${request.id}:${newStatus}`,
    });
  } catch (err) {
    logger.error('Failed to send status update email', { email: maskEmail(request.email), err }); // Dec 2 B6
    throw err;
  }
}

/**
 * Notify admins of new consulting request
 */
async function notifyAdminOfNewRequest(data) {
  const {
    requestId,
    name,
    email,
    phone,
    package: pkg,
    urgency,
    operating_state,
    setup_items_selected,
  } = data;

  const html = `
    <div style="font-family: system-ui, -apple-system, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
      <div style="background: #F97316; padding: 1.5rem; color: white; border-radius: 8px 8px 0 0;">
        <h2 style="margin: 0; font-size: 20px;">New Business Launch Request</h2>
      </div>

      <div style="background: white; padding: 1.5rem; border: 1px solid #e5e7eb; border-top: none;">
        <p><strong>Name:</strong> ${name}</p>
        <p><strong>Email:</strong> ${email}</p>
        <p><strong>Phone:</strong> ${phone}</p>
        <p><strong>Package:</strong> ${pkg}</p>
        <p><strong>State:</strong> ${operating_state}</p>
        <p><strong>Urgency:</strong> ${urgency}</p>
        <p><strong>Setup Items:</strong> ${setup_items_selected}</p>

        <p style="margin-top: 1.5rem;">
          <a href="https://oxsteed.com/admin/consulting/business-launch" style="background: #F97316; color: white; padding: 0.75rem 1.5rem; text-decoration: none; border-radius: 6px; display: inline-block;">
            View Full Request →
          </a>
        </p>
      </div>
    </div>
  `;

  const rendered = renderOxSteedEmail({
    language: 'en',
    preheader: 'New Founder Development Program request',
    eyebrow: 'FOUNDER DEVELOPMENT PROGRAM',
    title: 'New request for review',
    intro: 'A new intake request is ready for the team.',
    bodyText: `Name: ${name}\nEmail: ${email}\nPhone: ${phone}\nPackage: ${pkg}\nState: ${operating_state}\nUrgency: ${urgency}\nSetup items: ${setup_items_selected}`,
    details: [
      { label: 'Name', value: name },
      { label: 'Email', value: email },
      { label: 'Phone', value: phone },
      { label: 'Package', value: pkg },
      { label: 'State', value: operating_state },
      { label: 'Urgency', value: urgency },
      { label: 'Setup items', value: setup_items_selected },
    ],
    cta: { label: 'View full request', url: `/admin/consulting/business-launch` },
    footerText: 'This notification was sent to the OxSteed administration team.',
  });

  try {
    // Send to admin email (would be configured in environment)
    const adminEmail = process.env.ADMIN_EMAIL || 'support@oxsteed.com';
    await sendEmail({
      to: adminEmail,
      subject: `[Business Launch] New Request from ${name}`,
      html: rendered.html,
      text: rendered.text,
      idempotencyKey: `founder-program:admin:${requestId}`,
    });
  } catch (err) {
    logger.error('Failed to send admin notification', { err });
    throw err;
  }
}

/**
 * Get user's own Business Launch requests
 * GET /api/consulting/business-launch/my-requests
 */
async function getUserBusinessLaunchRequests(req, res) {
  const userId = req.user?.id;
  const email = req.user?.email_verified ? req.user.email : null;

  if (!userId && !email) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    // A verified email recovers guest submissions only. Linked requests
    // remain with the account that submitted them.
    const result = await db.query(
      `SELECT id, user_id, email, first_name, last_name, phone, referral_source,
              skill_description, target_market, has_revenue, business_name_decided,
              business_name, operating_country, operating_state, setup_items_selected,
              select_all_chosen, current_phase, additional_notes, urgency,
              package_selected, package_price, status, access_request_id, created_at, updated_at
       FROM consulting_requests
       WHERE user_id = $1 OR (user_id IS NULL AND LOWER(email) = LOWER($2))
       ORDER BY created_at DESC`,
      [userId || null, email]
    );

    return res.json(result.rows);
  } catch (err) {
    logger.error('Error fetching user business launch requests', { userId, code: err.code });
    return res.status(500).json({ error: 'Failed to fetch requests' });
  }
}

/**
 * Search Business Launch requests by email (authenticated)
 * GET /api/consulting/business-launch/search?email=
 */
async function searchBusinessLaunchRequests(req, res) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const { email } = req.query;
  if (typeof email !== 'string' || !email.trim()) {
    return res.status(400).json({ error: 'Email parameter required' });
  }

  const normalizedEmail = email.toLowerCase().trim();

  // Authorization: non-admins can only search their own email.
  // Prevents enumeration of other users' business intake details.
  const isAdmin = req.user.role === 'admin' || req.user.role === 'super_admin';
  const requesterEmail = (req.user.email || '').toLowerCase().trim();
  if (!isAdmin && (!req.user.email_verified || requesterEmail !== normalizedEmail)) {
    return res.status(403).json({ error: 'Can only search your own email' });
  }

  try {
    const result = await db.query(
      `SELECT id, email, first_name, last_name, business_name, package_selected,
              package_price, status, created_at, updated_at, current_phase,
              skill_description, target_market, operating_state, urgency,
              setup_items_selected
       FROM consulting_requests
       WHERE LOWER(email) = $1
         AND ($2::boolean OR user_id IS NULL OR user_id = $3)
       ORDER BY created_at DESC`,
      [normalizedEmail, isAdmin, req.user.id]
    );

    return res.json(result.rows);
  } catch (err) {
    logger.error('Error searching business launch requests', { err: err.message });
    return res.status(500).json({ error: 'Failed to search requests' });
  }
}

module.exports = {
  submitBusinessLaunchRequest,
  getBusinessLaunchRequests,
  getBusinessLaunchRequest,
  exportBusinessLaunchRequests,
  updateBusinessLaunchRequestStatus,
  getUserBusinessLaunchRequests,
  searchBusinessLaunchRequests,
  getMatchedConsultants,
  assignConsultant,
  retryConsultantPayout,
};

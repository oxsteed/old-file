const { userContactRead: contactRead } = require('../security/userContactRead');
const CONTACT_BY_ID = [{ alias: 'users', prefix: 'contact', fields: { email: 'email' }, deleted: 'null' }];
const PROFILE_CONTACT = [{ alias: 'u', prefix: 'contact', fields: { email: 'email' }, deleted: 'null' }];
const db = require('../db');
const logger = require('../utils/logger');
const { sendEmail } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { sendNotification } = require('../services/notificationService');
const escapeHtml = require('../utils/escapeHtml');
const { withTransaction } = require('../utils/transaction');
const { logAdminAction } = require('../services/auditService');
const {
  getCutFloorBps,
  defaultCutBps,
  effectiveCutBps,
  logCutChange,
  getPendingCutRequest,
  listPendingCutRequests: listPendingCutRequestsFromDb,
  getMinPackagePriceFloorCents,
  getActiveReferralLimitCap,
  effectiveMinPackagePriceCents,
  effectiveReferralLimit,
} = require('../services/consultantCutService');
const { getDefaultCurrency } = require('../utils/countries');
const { PLATFORM_CURRENCIES, normalizePlatformCurrency } = require('../utils/platformCurrencies');
const { convertMinorWithPostedRate } = require('../services/consultantPricingCurrency');
const { consultantEnforcement, requestsEnabled } = require('../services/access/flags');
const { checkPayingAccess } = require('../services/access/consultantGate');
const { notifySupportStaff } = require('../services/supportNotificationService');
const { listPayoutsForConsultant } = require('../services/consultantPayoutService');
// G10-1 manual settlement leg (D-1449): the consultant's session
// payouts (manual settlement, nothing automatic) ride the dashboard too.
const { listSessionPayoutsForConsultant } = require('../services/consultantSessionPayoutService');

const REFERRAL_STATUSES = [
  'assigned',
  'intro_pending',
  'intro_sent',
  'discovery_scheduled',
  'proposal_sent',
  'engaged',
  'won',
  'lost',
  'completed',
  'paused',
  // Group 10 Slice B (514): the consultant declines the handoff before
  // the client is introduced. Only from 'assigned' (D-106).
  'declined',
];

const PAYING_STATUSES = new Set(['engaged', 'won']);

// 2026-12-12 Group 10 audit finding 1: the consultant-driven referral
// status graph. Only these moves are legal through updateMyReferral;
// anything else is a 409. 'proposal_sent' and 'engaged' are deliberately
// absent as targets: a proposal reaches proposal_sent only by being
// sent, and engaged only by the client's approval, so neither can be
// self-declared. 'paused' resumes only to the stage it paused from
// (read back from the referral log), and terminal states have no exits.
// Saving notes or a follow-up at the same status is always allowed.
const REFERRAL_TRANSITIONS = {
  assigned: ['intro_pending', 'declined', 'paused', 'lost'],
  intro_pending: ['intro_sent', 'paused', 'lost'],
  intro_sent: ['discovery_scheduled', 'paused', 'lost'],
  discovery_scheduled: ['intro_sent', 'paused', 'lost'],
  proposal_sent: ['paused', 'lost'],
  engaged: ['won', 'completed', 'paused', 'lost'],
  won: ['completed', 'paused'],
  paused: ['lost'],
  lost: [],
  completed: [],
  declined: [],
};
const isAdmin = (user) => ['admin', 'super_admin'].includes(user.role);

// G10-19 / G10-A2 (Dec 6 Group 10 audit): a consultant decision notice is
// best-effort and fires only after the decision transaction commits, so a
// delivery failure never fails or rolls back the decision. Mirrors the
// proposal-decision notifications in consultantProposalController.js.
async function notifyConsultantOfDecision({ userId, type, data, actionUrl, idempotencyKey }) {
  if (!userId) return;
  try {
    const result = await sendNotification({
      userId, type, data, action_url: actionUrl, idempotencyKey,
    });
    if (result && result.success !== true) {
      logger.warn('Failed to notify consultant of decision', { type, userId, error: result.error || 'send_failed' });
    }
  } catch (err) {
    logger.warn('Failed to notify consultant of decision', { type, userId, error: err.message });
  }
}

async function emailConsultantOfDecision({ email, firstName, subject, intro, lines }) {
  if (!email) return;
  try {
    const rendered = renderOxSteedEmail({
      language: 'en',
      preheader: subject,
      eyebrow: 'OXSTEED CONSULTING',
      title: subject,
      intro,
      details: lines,
      footerText: 'The OxSteed Team',
    });
    await sendEmail({ to: email, subject, html: rendered.html, text: rendered.text });
  } catch (err) {
    logger.warn('Failed to email consultant decision notice', { email, error: err.message });
  }
}

async function loadConsultantContact(userId) {
  const { rows } = await db.query(
    `SELECT ${contactRead.encrypted ? contactRead.projectJoined(CONTACT_BY_ID) : 'email'}, first_name FROM users WHERE id = $1 AND is_active = TRUE AND deleted_at IS NULL`,
    [userId]
  );
  return contactRead.hydrateJoined(rows[0], CONTACT_BY_ID) || null;
}

function consultantDashboardUrl() {
  return '/consulting/contractor-dashboard';
}

function splitList(value) {
  if (Array.isArray(value)) {
    return value
      .map((entry) => String(entry || '').trim())
      .filter(Boolean);
  }

  return String(value || '')
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function sanitizeCountry(code) {
  const value = String(code || '').trim().toUpperCase();
  return value.length === 2 ? value : null;
}

async function getProfileWithIdentity(userId) {
  const { rows } = await db.query(
    `SELECT
       u.id,
       u.first_name,
       u.last_name,
       ${contactRead.encrypted ? contactRead.projectJoined(PROFILE_CONTACT) : 'u.email'},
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
       p.cut_below_floor_approved_bps,
       p.minimum_package_price_cents,
         p.minimum_package_price_currency,
       p.active_referral_limit,
       p.default_meeting_link,
       p.accepts_new_referrals,
       p.accepts_virtual_consulting,
       p.is_active,
       p.timezone,
       p.approval_status,
       p.approval_decided_at,
       p.approval_note,
       p.created_at,
       p.updated_at
     FROM users u
     LEFT JOIN consultant_contractor_profiles p ON p.user_id = u.id
     WHERE u.id = $1`,
    [userId]
  );

  return contactRead.hydrateJoined(rows[0], PROFILE_CONTACT) || null;
}

async function logReferralEvent(client, { requestId, actorId, eventType, noteText, metadata }) {
  await client.query(
    `INSERT INTO consulting_request_referral_log (request_id, actor_id, event_type, note_text, metadata)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [requestId, actorId, eventType, noteText, JSON.stringify(metadata)]
  );
}

exports.getMyConsultantProfile = async (req, res) => {
  try {
    const profile = await getProfileWithIdentity(req.user.id);
    if (!profile) {
      return res.status(404).json({ error: 'User not found.' });
    }

    return res.json({
      profile: {
        ...profile,
        coverage_countries: profile.coverage_countries || [],
        coverage_regions: profile.coverage_regions || [],
        languages: profile.languages || [],
        specialties: profile.specialties || [],
      },
    });
  } catch (err) {
    logger.error('getMyConsultantProfile error', { err });
    return res.status(500).json({ error: 'Failed to load consultant profile.' });
  }
};

exports.upsertMyConsultantProfile = async (req, res) => {
  try {
    const {
      headline,
      bio,
      home_country,
      home_region,
      home_city,
      coverage_countries,
      coverage_regions,
      languages,
      specialties,
      years_experience,
      default_oxsteed_cut_bps,
      minimum_package_price_cents,
      minimum_package_price_currency,
      active_referral_limit,
      default_meeting_link,
      accepts_new_referrals,
      accepts_virtual_consulting,
      is_active,
      timezone,
    } = req.body;

    const oxsteedCut = Math.max(0, Math.min(10000, parseInt(default_oxsteed_cut_bps ?? defaultCutBps(), 10) || 0));
    // G10-8 residual (item 13, D-1417): the price floor and referral
    // limit are floored/capped the same way the cut was floored. The
    // floor only raises a too-low minimum price and the cap only lowers
    // a too-high referral limit, so clamping at save time is the safe
    // direction and needs no approval queue; the stored values come
    // back in the response so the consultant sees what was stored.
    const [minPackageFloorCents, referralLimitCap] = await Promise.all([
      getMinPackagePriceFloorCents(),
      getActiveReferralLimitCap(),
    ]);
    // D-2291: the minimum is denominated in its own currency, chosen
    // from the platform registry. An omitted currency keeps the stored
    // one (USD for a new profile, which is also the backfill); a
    // supplied one outside the registry is refused before any write.
    const previousForCurrency = await getProfileWithIdentity(req.user.id);
    const minPackageCurrency = minimum_package_price_currency === undefined
      || minimum_package_price_currency === null
      || minimum_package_price_currency === ''
      ? (normalizePlatformCurrency(previousForCurrency?.minimum_package_price_currency) || 'USD')
      : normalizePlatformCurrency(minimum_package_price_currency);
    if (!minPackageCurrency) {
      return res.status(400).json({
        error: 'Minimum package price currency is not a supported currency.',
        code: 'minimum_package_currency_unsupported',
      });
    }
    // The price floor setting is denominated in USD minor units. A
    // minimum in another currency is floored at the floor converted at
    // the admin-posted FX rate, never at the raw USD number; with no
    // posted rate the save fails closed rather than storing a minimum
    // whose floor cannot be verified. An unchanged minimum is not
    // re-floored, so a rate later removed does not block profile edits.
    const askedMinPackage = Math.max(0, parseInt(minimum_package_price_cents ?? 0, 10) || 0);
    const minimumChanged = askedMinPackage !== Number(previousForCurrency?.minimum_package_price_cents || 0)
      || minPackageCurrency !== (normalizePlatformCurrency(previousForCurrency?.minimum_package_price_currency) || 'USD');
    let floorInCurrency = minPackageFloorCents;
    if (askedMinPackage > 0 && minimumChanged && minPackageCurrency !== 'USD') {
      floorInCurrency = await convertMinorWithPostedRate(db, minPackageFloorCents, 'USD', minPackageCurrency);
      if (floorInCurrency === null) {
        return res.status(400).json({
          error: 'No posted FX rate exists for that currency yet, so the minimum package price cannot be verified. Choose USD or ask an admin to post a rate.',
          code: 'minimum_package_fx_rate_missing',
        });
      }
    }
    const minPackage = minimumChanged
      ? effectiveMinPackagePriceCents(minimum_package_price_cents ?? 0, floorInCurrency)
      : askedMinPackage;
    const referralLimit = effectiveReferralLimit(active_referral_limit ?? 12, referralLimitCap);
    // G10-34 (item 21, D-1423): the consultant's own meeting-room URL.
    // An empty value clears it; anything else must be an http(s) URL.
    const rawMeetingLink = String(default_meeting_link ?? '').trim();
    const meetingLink = rawMeetingLink === '' ? null : rawMeetingLink;
    if (meetingLink != null && (meetingLink.length > 500 || !/^https?:\/\/\S+$/.test(meetingLink))) {
      return res.status(400).json({ error: 'Default meeting link must be an http(s) URL of at most 500 characters.', code: 'invalid_meeting_link' });
    }
    const years = years_experience === '' || years_experience == null ? null : Math.max(0, parseInt(years_experience, 10) || 0);

    // G10-8 (D-938, D-963): the cut floor. A cut below the floor is
    // never stored by the consultant: it opens (or refreshes) one
    // pending approval request and the stored cut stays where it was.
    // A cut at or above the floor applies and clears any approved
    // below-floor marker, since the exemption no longer applies.
    const previousProfile = previousForCurrency;
    const floorBps = await getCutFloorBps();
    const belowFloor = oxsteedCut < floorBps;
    const previousCut = previousProfile?.default_oxsteed_cut_bps ?? defaultCutBps();
    const cutToStore = belowFloor ? previousCut : oxsteedCut;
    const approvedToStore = belowFloor
      ? (previousProfile?.cut_below_floor_approved_bps ?? null)
      : null;

    const normalizedCoverageCountries = splitList(coverage_countries).map(sanitizeCountry).filter(Boolean);
    const normalizedCoverageRegions = splitList(coverage_regions);
    const normalizedLanguages = splitList(languages);
    const normalizedSpecialties = splitList(specialties);

    // 2026-12-12 Group 10 audit finding 7: a declined profile can
    // reapply. The decline email already promises "update your profile
    // and apply again"; a material edit (the substance an admin
    // reviews) returns a declined profile to pending for a fresh
    // decision. A no-change save, or a cut/price/toggle-only save, does
    // not reapply, and approved or pending profiles never move here.
    const sameList = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
    const materialProfileChange = Boolean(previousProfile) && (
      (headline?.trim() || null) !== (previousProfile.headline || null)
      || (bio?.trim() || null) !== (previousProfile.bio || null)
      || sanitizeCountry(home_country) !== (previousProfile.home_country || null)
      || (home_region?.trim() || null) !== (previousProfile.home_region || null)
      || (home_city?.trim() || null) !== (previousProfile.home_city || null)
      || !sameList(normalizedCoverageCountries, previousProfile.coverage_countries)
      || !sameList(normalizedCoverageRegions, previousProfile.coverage_regions)
      || !sameList(normalizedLanguages, previousProfile.languages)
      || !sameList(normalizedSpecialties, previousProfile.specialties)
      || years !== (previousProfile.years_experience ?? null)
      || meetingLink !== (previousProfile.default_meeting_link || null)
      || (timezone?.trim() || null) !== (previousProfile.timezone || null)
    );
    const reapplyAfterDecline = previousProfile?.approval_status === 'declined'
      && materialProfileChange;

    // The profile write, the below-floor request, and the audit row
    // commit together: a cut change is never stored without its audit.
    const saved = await withTransaction(db, async (client) => {
    const { rows } = await client.query(
      `INSERT INTO consultant_contractor_profiles (
         user_id,
         headline,
         bio,
         home_country,
         home_region,
         home_city,
         coverage_countries,
         coverage_regions,
         languages,
         specialties,
         years_experience,
         default_oxsteed_cut_bps,
         cut_below_floor_approved_bps,
         minimum_package_price_cents,
         minimum_package_price_currency,
         active_referral_limit,
         default_meeting_link,
         accepts_new_referrals,
         accepts_virtual_consulting,
         is_active,
         timezone,
         updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7::text[], $8::text[], $9::text[], $10::text[],
         $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, NOW()
       )
       ON CONFLICT (user_id) DO UPDATE SET
         headline = EXCLUDED.headline,
         bio = EXCLUDED.bio,
         home_country = EXCLUDED.home_country,
         home_region = EXCLUDED.home_region,
         home_city = EXCLUDED.home_city,
         coverage_countries = EXCLUDED.coverage_countries,
         coverage_regions = EXCLUDED.coverage_regions,
         languages = EXCLUDED.languages,
         specialties = EXCLUDED.specialties,
         years_experience = EXCLUDED.years_experience,
         default_oxsteed_cut_bps = EXCLUDED.default_oxsteed_cut_bps,
         cut_below_floor_approved_bps = EXCLUDED.cut_below_floor_approved_bps,
         minimum_package_price_cents = EXCLUDED.minimum_package_price_cents,
         minimum_package_price_currency = EXCLUDED.minimum_package_price_currency,
         active_referral_limit = EXCLUDED.active_referral_limit,
         default_meeting_link = EXCLUDED.default_meeting_link,
         accepts_new_referrals = EXCLUDED.accepts_new_referrals,
         accepts_virtual_consulting = EXCLUDED.accepts_virtual_consulting,
         is_active = EXCLUDED.is_active,
         timezone = EXCLUDED.timezone,
         -- Group 10 item 504: profile edits never approve a profile.
         -- The one move an edit may make (finding 7) is declined back
         -- to pending on a material change, which is a reapplication
         -- for a fresh admin decision, never a self-approval. The old
         -- decision fields clear with it so the queue shows a clean
         -- pending profile.
         approval_status = CASE
           WHEN consultant_contractor_profiles.approval_status = 'declined' AND $22::boolean
             THEN 'pending'
           ELSE consultant_contractor_profiles.approval_status
         END,
         approval_decided_at = CASE
           WHEN consultant_contractor_profiles.approval_status = 'declined' AND $22::boolean
             THEN NULL
           ELSE consultant_contractor_profiles.approval_decided_at
         END,
         approval_decided_by = CASE
           WHEN consultant_contractor_profiles.approval_status = 'declined' AND $22::boolean
             THEN NULL
           ELSE consultant_contractor_profiles.approval_decided_by
         END,
         approval_note = CASE
           WHEN consultant_contractor_profiles.approval_status = 'declined' AND $22::boolean
             THEN NULL
           ELSE consultant_contractor_profiles.approval_note
         END,
         updated_at = NOW()
       RETURNING *`,
      [
        req.user.id,
        headline?.trim() || null,
        bio?.trim() || null,
        sanitizeCountry(home_country),
        home_region?.trim() || null,
        home_city?.trim() || null,
        normalizedCoverageCountries,
        normalizedCoverageRegions,
        normalizedLanguages,
        normalizedSpecialties,
        years,
        cutToStore,
        approvedToStore,
        minPackage,
        minPackageCurrency,
        referralLimit,
        meetingLink,
        accepts_new_referrals !== false,
        accepts_virtual_consulting !== false,
        is_active !== false,
        timezone?.trim() || null,
        reapplyAfterDecline,
      ]
    );

    if (belowFloor) {
      // One pending request per consultant: a repeat save refreshes the
      // open request instead of stacking a second one.
      const { rows: [request] } = await client.query(
        `INSERT INTO consultant_cut_requests (consultant_id, requested_cut_bps, reason, status)
         VALUES ($1, $2, $3, 'pending')
         ON CONFLICT (consultant_id) WHERE status = 'pending'
         DO UPDATE SET requested_cut_bps = EXCLUDED.requested_cut_bps,
                       reason = EXCLUDED.reason,
                       updated_at = NOW()
         RETURNING *`,
        [req.user.id, oxsteedCut, req.body?.cut_request_reason == null ? null : String(req.body.cut_request_reason).trim().slice(0, 500) || null]
      );
      await logCutChange(client, {
        consultantId: req.user.id,
        actorId: req.user.id,
        actorRole: 'consultant',
        action: 'cut_requested',
        previousBps: previousCut,
        newBps: oxsteedCut,
        note: `Requested ${oxsteedCut} bps below the ${floorBps} bps floor`,
      });
      return { status: 202, body: { profile: rows[0], pendingCutRequest: request } };
    }

    if (cutToStore !== previousCut) {
      await logCutChange(client, {
        consultantId: req.user.id,
        actorId: req.user.id,
        actorRole: 'consultant',
        action: 'cut_set',
        previousBps: previousCut,
        newBps: cutToStore,
        note: null,
      });
    }

    return { status: 200, body: { profile: rows[0] } };
    }, 'consultant_profile_upsert');

    return res.status(saved.status).json(saved.body);
  } catch (err) {
    logger.error('upsertMyConsultantProfile error', { err });
    return res.status(500).json({ error: 'Failed to save consultant profile.' });
  }
};

exports.getMyConsultantDashboard = async (req, res) => {
  try {
    const profile = await getProfileWithIdentity(req.user.id);
    if (!profile) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const [{ rows: summaryRows }, { rows: referralRows }, { rows: activityRows }, payingReferralAccess, readiness, payouts, sessionPayouts, cutFloorBps, pendingCutRequest, minPackagePriceFloorCents, activeReferralLimitCap] = await Promise.all([
      db.query(
        `SELECT
           COUNT(*) FILTER (WHERE consultant_assignment_status NOT IN ('unassigned', 'lost', 'completed', 'declined')) AS active_referrals,
           COUNT(*) FILTER (WHERE consultant_assignment_status = 'completed') AS completed_referrals,
           COUNT(*) FILTER (WHERE consultant_assignment_status = 'won') AS won_referrals,
           COUNT(*) FILTER (WHERE consultant_assignment_status = 'lost') AS lost_referrals,
           COALESCE(SUM(estimated_consultant_share_cents) FILTER (WHERE consultant_assignment_status NOT IN ('unassigned', 'lost', 'declined')), 0) AS consultant_pipeline_cents,
           COALESCE(SUM(estimated_oxsteed_share_cents) FILTER (WHERE consultant_assignment_status NOT IN ('unassigned', 'lost', 'declined')), 0) AS oxsteed_generated_cents
         FROM consulting_requests
         WHERE consultant_assigned_id = $1`,
        [req.user.id]
      ),
      db.query(
        `SELECT
           cr.id,
           cr.first_name,
           cr.last_name,
           cr.email,
           cr.phone,
           cr.business_name,
           cr.skill_description,
           cr.target_market,
           cr.operating_country,
           cr.operating_state,
           cr.package_selected,
           cr.package_price,
           cr.urgency,
           cr.status,
           cr.consultant_assignment_status,
           cr.consultant_status_notes,
           cr.consultant_assigned_at,
           cr.consultant_follow_up_at,
           cr.consultant_last_contacted_at,
           cr.assigned_oxsteed_cut_bps,
           cr.assigned_consultant_cut_bps,
           cr.estimated_total_price_cents,
           cr.estimated_oxsteed_share_cents,
           cr.estimated_consultant_share_cents,
           cr.updated_at,
           (SELECT log.metadata->>'previous_status'
              FROM consulting_request_referral_log log
             WHERE log.request_id = cr.id
               AND log.metadata->>'new_status' = 'paused'
             ORDER BY log.created_at DESC LIMIT 1) AS paused_from_status
         FROM consulting_requests cr
         WHERE cr.consultant_assigned_id = $1
         ORDER BY COALESCE(cr.consultant_follow_up_at, cr.updated_at) ASC, cr.created_at DESC`,
        [req.user.id]
      ),
      db.query(
        `SELECT log.id, log.request_id, log.event_type, log.note_text, log.metadata, log.created_at
         FROM consulting_request_referral_log log
         JOIN consulting_requests cr ON cr.id = log.request_id AND cr.consultant_assigned_id = $1
         WHERE log.actor_id = $1
         ORDER BY log.created_at DESC
         LIMIT 15`,
        [req.user.id]
      ),
      consultantEnforcement() === 'enforce' ? getPayingReferralAccess(req.user) : null,
      computeReadiness(req.user.id),
      // G10-1: consultant payout status (pending / paid / parked / failed
      // with reason) for completed engagements. A missing payouts table
      // (pre-migration) must not break the dashboard: the payout leg is
      // additive, so a lookup failure degrades to an empty list.
      listPayoutsForConsultant(req.user.id).catch((err) => {
        logger.warn('getMyConsultantDashboard payouts lookup failed', { err: err.message });
        return [];
      }),
      // G10-1 manual settlement leg (D-1449): session payouts settle
      // manually by an admin; same degrade-to-empty as the Credit leg.
      listSessionPayoutsForConsultant(req.user.id).catch((err) => {
        logger.warn('getMyConsultantDashboard session payouts lookup failed', { err: err.message });
        return [];
      }),
      getCutFloorBps(),
      getPendingCutRequest(db, req.user.id),
      getMinPackagePriceFloorCents(),
      getActiveReferralLimitCap(),
    ]);

    return res.json({
      profile: {
        ...profile,
        coverage_countries: profile.coverage_countries || [],
        coverage_regions: profile.coverage_regions || [],
        languages: profile.languages || [],
        specialties: profile.specialties || [],
      },
      readiness,
      pricingSummary: pricingSummaryForOwner(profile, cutFloorBps, pendingCutRequest, { minPackagePriceFloorCents, activeReferralLimitCap }),
      summary: summaryRows[0] || {},
      referrals: referralRows,
      activity: activityRows,
      payouts,
      sessionPayouts,
      referralStatuses: REFERRAL_STATUSES,
      referralTransitions: REFERRAL_TRANSITIONS,
      ...(payingReferralAccess && { payingReferralAccess }),
    });
  } catch (err) {
    logger.error('getMyConsultantDashboard error', { err });
    return res.status(500).json({ error: 'Failed to load consultant dashboard.' });
  }
};

// Group 10 item 510: the consultant's own pricing summary. The public
// profile only ever sees the minimum package price; the OxSteed cut is an
// internal split and is only returned to the owner (dashboard) and admins.
// G10-8 (D-938, D-963): the summary also carries the cut floor, the
// effective cut the money path pays on, and any pending below-floor
// request, so the client never computes the floor itself.
// G10-8 residual (item 13, D-1417): the summary also carries the price
// floor and referral cap the upsert clamps to, so the dashboard can show
// the consultant why a saved value moved.
// D-2291: the currency is the one stored beside the amount, chosen by
// the consultant from the platform registry. It is never derived from
// the home country: that derivation labelled a USD-enforced amount in
// another currency. The floor setting stays denominated in USD and is
// labelled as such. A consultant whose home-country currency is not
// USD but whose stored minimum is USD gets the re-set notice: their
// amount was backfilled as USD because that is what the gate enforced,
// and if they meant the old home-currency label they must re-set it.
function pricingSummaryForOwner(profile, floorBps = null, pendingCutRequest = null, floors = null) {
  const stored = profile.default_oxsteed_cut_bps ?? defaultCutBps();
  const minimumCurrency = normalizePlatformCurrency(profile.minimum_package_price_currency) || 'USD';
  return {
    minimum_package_price_cents: profile.minimum_package_price_cents ?? 0,
    minimum_package_price_currency: minimumCurrency,
    supported_currencies: PLATFORM_CURRENCIES,
    minimum_currency_notice: Number(profile.minimum_package_price_cents || 0) > 0
      && minimumCurrency === 'USD'
      && getDefaultCurrency(profile.home_country) !== 'USD',
    default_oxsteed_cut_bps: stored,
    cut_floor_bps: floorBps,
    cut_below_floor_approved_bps: profile.cut_below_floor_approved_bps ?? null,
    effective_cut_bps: floorBps == null
      ? stored
      : effectiveCutBps(stored, floorBps, profile.cut_below_floor_approved_bps),
    pending_cut_request: pendingCutRequest
      ? {
          id: String(pendingCutRequest.id),
          requested_cut_bps: Number(pendingCutRequest.requested_cut_bps),
          reason: pendingCutRequest.reason,
          created_at: pendingCutRequest.created_at,
        }
      : null,
    active_referral_limit: profile.active_referral_limit ?? 12,
    accepts_new_referrals: profile.accepts_new_referrals !== false,
    min_package_price_floor_cents: floors?.minPackagePriceFloorCents ?? null,
    min_package_price_floor_currency: 'USD',
    active_referral_limit_cap: floors?.activeReferralLimitCap ?? null,
    currency: minimumCurrency,
  };
}

function pricingSummaryForPublic(profile) {
  const minimumCurrency = normalizePlatformCurrency(profile.minimum_package_price_currency) || 'USD';
  return {
    minimum_package_price_cents: profile.minimum_package_price_cents ?? 0,
    minimum_package_price_currency: minimumCurrency,
    accepts_new_referrals: profile.accepts_new_referrals !== false,
    currency: minimumCurrency,
  };
}

// Group 10 item 505: engagement readiness, computed server-side from the
// stored profile, recurring availability, pricing, and approval state.
// Ready means every item is met; the client renders the item list as the
// checklist and must not compute readiness itself.
async function computeReadiness(userId) {
  const { rows } = await db.query(
    `SELECT
       p.headline,
       p.bio,
       p.coverage_countries,
       p.coverage_regions,
       p.languages,
       p.specialties,
       p.minimum_package_price_cents,
         p.minimum_package_price_currency,
       p.approval_status,
       EXISTS (
         SELECT 1 FROM consultant_availability ca
         WHERE ca.consultant_id = $1 AND ca.is_active = TRUE
       ) AS has_availability
     FROM consultant_contractor_profiles p
     WHERE p.user_id = $1`,
    [userId]
  );
  const profile = rows[0];
  const hasProfile = Boolean(profile);
  const specialties = profile?.specialties || [];
  const coverageCountries = profile?.coverage_countries || [];
  const coverageRegions = profile?.coverage_regions || [];
  const languages = profile?.languages || [];
  const items = [
    {
      key: 'profile_complete',
      met: hasProfile
        && Boolean(profile.headline?.trim())
        && Boolean(profile.bio?.trim())
        && specialties.length > 0
        && (coverageCountries.length > 0 || coverageRegions.length > 0)
        && languages.length > 0,
    },
    { key: 'specialties_declared', met: hasProfile && specialties.length > 0 },
    { key: 'availability_set', met: hasProfile && profile.has_availability === true },
    {
      key: 'pricing_set',
      met: hasProfile && Number(profile.minimum_package_price_cents || 0) > 0,
    },
    {
      key: 'profile_approved',
      met: hasProfile && profile.approval_status === 'approved',
    },
  ];
  return { hasProfile, items, ready: items.every((item) => item.met) };
}

function isUuid(value) {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function sanitizePortfolioInput(body) {
  const title = String(body.title || '').trim();
  const description = body.description == null ? null : String(body.description).trim() || null;
  const linkUrl = body.link_url == null ? null : String(body.link_url).trim() || null;
  const imageUrl = body.image_url == null ? null : String(body.image_url).trim() || null;
  const visibility = body.visibility == null ? 'hidden' : String(body.visibility).trim();
  const sortOrder = body.sort_order == null ? 0 : parseInt(body.sort_order, 10);
  return { title, description, linkUrl, imageUrl, visibility, sortOrder };
}

function validatePortfolioInput(input) {
  if (!input.title || input.title.length > 180) {
    return 'A portfolio title of 1-180 characters is required.';
  }
  if (input.description != null && input.description.length > 2000) {
    return 'Portfolio description must be 2000 characters or fewer.';
  }
  for (const url of [input.linkUrl, input.imageUrl]) {
    if (url != null && (url.length > 500 || !/^https?:\/\//i.test(url))) {
      return 'Portfolio links must be http(s) URLs of 500 characters or fewer.';
    }
  }
  if (!['public', 'hidden'].includes(input.visibility)) {
    return 'Portfolio visibility must be public or hidden.';
  }
  if (!Number.isInteger(input.sortOrder) || input.sortOrder < 0 || input.sortOrder > 1000) {
    return 'Portfolio sort order must be an integer between 0 and 1000.';
  }
  return null;
}

// Group 10 item 509: portfolio items on the contractor profile. The owner
// sees every item; the public profile (506) only ever receives public ones.
exports.listMyPortfolio = async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, user_id, title, description, link_url, image_url, visibility,
              sort_order, created_at, updated_at
       FROM consultant_portfolio_items
       WHERE user_id = $1
       ORDER BY sort_order ASC, created_at ASC`,
      [req.user.id]
    );
    return res.json({ portfolio: rows });
  } catch (err) {
    logger.error('listMyPortfolio error', { err });
    return res.status(500).json({ error: 'Failed to load portfolio.' });
  }
};

exports.createPortfolioItem = async (req, res) => {
  try {
    const input = sanitizePortfolioInput(req.body);
    const error = validatePortfolioInput(input);
    if (error) return res.status(400).json({ error });
    const { rows } = await db.query(
      `INSERT INTO consultant_portfolio_items
         (user_id, title, description, link_url, image_url, visibility, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [req.user.id, input.title, input.description, input.linkUrl, input.imageUrl, input.visibility, input.sortOrder]
    );
    return res.status(201).json({ item: rows[0] });
  } catch (err) {
    logger.error('createPortfolioItem error', { err });
    return res.status(500).json({ error: 'Failed to add portfolio item.' });
  }
};

exports.updatePortfolioItem = async (req, res) => {
  try {
    if (!isUuid(req.params.itemId)) return res.status(404).json({ error: 'Portfolio item not found.' });
    const input = sanitizePortfolioInput(req.body);
    const error = validatePortfolioInput(input);
    if (error) return res.status(400).json({ error });
    const { rows } = await db.query(
      `UPDATE consultant_portfolio_items
       SET title = $2, description = $3, link_url = $4, image_url = $5,
           visibility = $6, sort_order = $7, updated_at = NOW()
       WHERE id = $1 AND user_id = $8
       RETURNING *`,
      [req.params.itemId, input.title, input.description, input.linkUrl, input.imageUrl, input.visibility, input.sortOrder, req.user.id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Portfolio item not found.' });
    return res.json({ item: rows[0] });
  } catch (err) {
    logger.error('updatePortfolioItem error', { err });
    return res.status(500).json({ error: 'Failed to update portfolio item.' });
  }
};

exports.deletePortfolioItem = async (req, res) => {
  try {
    if (!isUuid(req.params.itemId)) return res.status(404).json({ error: 'Portfolio item not found.' });
    const { rowCount } = await db.query(
      'DELETE FROM consultant_portfolio_items WHERE id = $1 AND user_id = $2',
      [req.params.itemId, req.user.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Portfolio item not found.' });
    return res.json({ deleted: true });
  } catch (err) {
    logger.error('deletePortfolioItem error', { err });
    return res.status(500).json({ error: 'Failed to remove portfolio item.' });
  }
};

// G10-40 (item 22, D-1424): public consultant directory for the
// consulting intake page. Same gate as the single public profile:
// approved + active profiles only, unapproved/inactive never listed, and
// email + the OxSteed cut never leave the server. G10-10 (2026-12-12
// audit finding 8): the paying-client grant predicate is copied from
// the single-profile path, so a grant-revoked consultant is never
// listed here linking to a profile that 404s.
// 2026-12-16 consultant slice (D-2286): the directory is a publish
// surface, so it also carries the eligibility ban/suspension
// predicate (copied from consultantEligibility.js) and the readiness
// and capacity gates: a banned or suspended consultant, one not
// accepting referrals, one whose profile is not engagement-ready
// (computeReadiness: headline, bio, specialties, coverage, languages,
// availability, pricing, approval), or one already at their active
// referral limit is not listed as bookable. The direct profile stays
// reachable for a not-ready or not-accepting consultant and shows
// that state honestly; banned and suspended profiles 404 there too.
exports.listPublicConsultants = async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query?.limit, 10) || 50, 1), 100);
    const { rows } = await db.query(
      `SELECT
         u.id AS user_id,
         u.first_name,
         u.last_name,
         p.headline,
         p.bio,
         p.home_country,
         p.home_region,
         p.home_city,
         p.languages,
         p.specialties,
         p.years_experience,
         p.minimum_package_price_cents,
         p.minimum_package_price_currency,
         p.accepts_new_referrals,
         p.accepts_virtual_consulting,
         p.timezone
       FROM users u
       JOIN consultant_contractor_profiles p ON p.user_id = u.id
       WHERE p.approval_status = 'approved'
         AND p.is_active = TRUE
         AND u.is_active = TRUE
         AND u.deleted_at IS NULL
         AND NOT COALESCE(u.is_banned, FALSE)
         AND (NOT COALESCE(u.is_suspended, FALSE) OR u.suspended_until <= NOW())
         AND COALESCE(p.accepts_new_referrals, TRUE) = TRUE
         AND COALESCE(TRIM(p.headline), '') <> ''
         AND COALESCE(TRIM(p.bio), '') <> ''
         AND COALESCE(cardinality(p.specialties), 0) > 0
         AND (COALESCE(cardinality(p.coverage_countries), 0) > 0
              OR COALESCE(cardinality(p.coverage_regions), 0) > 0)
         AND COALESCE(cardinality(p.languages), 0) > 0
         AND COALESCE(p.minimum_package_price_cents, 0) > 0
         AND EXISTS (
           SELECT 1 FROM consultant_availability ca
           WHERE ca.consultant_id = p.user_id AND ca.is_active = TRUE
         )
         AND (
           COALESCE(p.active_referral_limit, 12) < 0
           OR (
             SELECT COUNT(*) FROM consulting_requests cr
             WHERE cr.consultant_assigned_id = p.user_id
               AND cr.consultant_assignment_status NOT IN ('unassigned', 'lost', 'completed', 'declined')
           ) < COALESCE(p.active_referral_limit, 12)
         )
         AND EXISTS (
           SELECT 1 FROM access_grants ag
           WHERE ag.user_id = p.user_id
             AND ag.capability = 'consultant.accept_paying_clients'
             AND ag.subject_key = 'self' AND ag.status = 'active'
             AND (ag.expires_at IS NULL OR ag.expires_at > NOW())
         )
       ORDER BY p.updated_at DESC NULLS LAST, u.first_name ASC, u.last_name ASC
       LIMIT $1`,
      [limit]
    );
    return res.json({
      consultants: rows.map((profile) => ({
        ...profile,
        languages: profile.languages || [],
        specialties: profile.specialties || [],
        pricingSummary: pricingSummaryForPublic(profile),
      })),
    });
  } catch (err) {
    logger.error('listPublicConsultants error', { err });
    return res.status(500).json({ error: 'Failed to load consultants.' });
  }
};

// Group 10 item 506: public consultant / specialty profile. Only approved,
// active profiles are visible; unapproved, declined, and inactive profiles
// 404 exactly like a missing profile so approval state is not leaked.
// Email and the OxSteed cut are never public.
// G10-10 (Dec 6 slice A, D-1399): the paying-client grant is a second,
// unconditional gate. A grant revoked or expired after profile approval
// hides the profile in every enforcement mode, so the public page can
// never advertise a consultant the platform no longer lets take paying
// work. Legacy-approved consultants hold their grant from the 2026-11-30
// backfill, so the unconditional check does not strand them.
exports.getPublicConsultantProfile = async (req, res) => {
  try {
    if (!isUuid(req.params.userId)) return res.status(404).json({ error: 'Consultant not found.' });
    const { rows } = await db.query(
      `SELECT
         u.id AS user_id,
         u.first_name,
         u.last_name,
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
         p.minimum_package_price_cents,
         p.minimum_package_price_currency,
         p.accepts_new_referrals,
         p.accepts_virtual_consulting,
         p.timezone
       FROM users u
       JOIN consultant_contractor_profiles p ON p.user_id = u.id
       WHERE u.id = $1
         AND p.approval_status = 'approved'
         AND p.is_active = TRUE
         AND u.is_active = TRUE
         AND u.deleted_at IS NULL
         AND NOT COALESCE(u.is_banned, FALSE)
         AND (NOT COALESCE(u.is_suspended, FALSE) OR u.suspended_until <= NOW())
         AND EXISTS (
           SELECT 1 FROM access_grants ag
           WHERE ag.user_id = p.user_id
             AND ag.capability = 'consultant.accept_paying_clients'
             AND ag.subject_key = 'self' AND ag.status = 'active'
             AND (ag.expires_at IS NULL OR ag.expires_at > NOW())
         )`,
      [req.params.userId]
    );
    const profile = rows[0];
    if (!profile) return res.status(404).json({ error: 'Consultant not found.' });
    const { rows: portfolio } = await db.query(
      `SELECT id, title, description, link_url, image_url, sort_order, created_at
       FROM consultant_portfolio_items
       WHERE user_id = $1 AND visibility = 'public'
       ORDER BY sort_order ASC, created_at ASC`,
      [req.params.userId]
    );
    return res.json({
      profile: {
        ...profile,
        coverage_countries: profile.coverage_countries || [],
        coverage_regions: profile.coverage_regions || [],
        languages: profile.languages || [],
        specialties: profile.specialties || [],
        pricingSummary: pricingSummaryForPublic(profile),
        portfolio,
      },
    });
  } catch (err) {
    logger.error('getPublicConsultantProfile error', { err });
    return res.status(500).json({ error: 'Failed to load consultant profile.' });
  }
};

// Group 10 item 504: admin approval workflow for contractor profiles.
exports.listConsultantProfilesForReview = async (req, res) => {
  try {
    const status = String(req.query.status || 'pending').trim();
    if (!['pending', 'approved', 'declined', 'all'].includes(status)) {
      return res.status(400).json({ error: 'Invalid approval status filter.' });
    }
    const { rows } = await db.query(
      `SELECT
         u.id AS user_id,
         u.first_name,
         u.last_name,
         ${contactRead.encrypted ? contactRead.projectJoined(PROFILE_CONTACT) : 'u.email'},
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
         p.minimum_package_price_cents,
         p.minimum_package_price_currency,
         p.accepts_new_referrals,
         p.accepts_virtual_consulting,
         p.is_active,
         p.timezone,
         p.approval_status,
         p.approval_decided_at,
         p.approval_note,
         p.updated_at
       FROM consultant_contractor_profiles p
       JOIN users u ON u.id = p.user_id
       WHERE ($1::text = 'all' OR p.approval_status = $1)
       ORDER BY p.updated_at DESC`,
      [status]
    );
    return res.json({ profiles: rows.map(row => contactRead.hydrateJoined(row, PROFILE_CONTACT)) });
  } catch (err) {
    logger.error('listConsultantProfilesForReview error', { err });
    return res.status(500).json({ error: 'Failed to load consultant profiles.' });
  }
};

exports.decideConsultantProfileApproval = async (req, res) => {
  try {
    if (!isUuid(req.params.userId)) return res.status(404).json({ error: 'Consultant profile not found.' });
    const action = String(req.body?.action || '').trim();
    if (!['approve', 'decline', 'revoke'].includes(action)) {
      return res.status(400).json({ error: 'Action must be approve, decline, or revoke.' });
    }
    const note = req.body?.note == null ? null : String(req.body.note).trim().slice(0, 1000) || null;
    const status = action === 'approve' ? 'approved' : 'declined';
    // Finding 7: revoking a live approval is a serious step, so it
    // always carries the reason the consultant is told.
    if (action === 'revoke' && !note) {
      return res.status(400).json({
        error: 'Revoking an approved consultant profile needs a reason.',
        code: 'revoke_reason_required',
      });
    }
    // Finding 4: an admin who is also a consultant never decides their
    // own profile, in any direction. Mirrors the cut self-decision
    // block (G10-A1); there is no lone-admin bypass here.
    if (String(req.user.id) === String(req.params.userId)) {
      await logAdminAction({
        adminId: req.user.id,
        action: 'consultant_profile_self_decision_blocked',
        targetType: 'consultant',
        targetId: req.params.userId,
        description: `Admin ${req.user.id} attempted to ${action} their own consultant profile`,
        before: {},
        after: { blocked: 'self_decision', attempted_action: action },
        req,
      });
      return res.status(409).json({
        error: 'You cannot decide your own consultant profile. Another admin must review it.',
        code: 'consultant_profile_self_decision',
      });
    }

    // G10-19 (Dec 6 Group 10 audit): the decision plus its audit row
    // commit together, so an unaudited approval is a 500, never a
    // silent state change. The row is locked so two admins cannot
    // decide the same profile concurrently. Finding 7: approve and
    // decline decide a pending profile; revoke takes an approved
    // profile back to declined (the schema has no separate revoked
    // state), with audit and notice. A declined profile returns only
    // through the consultant reapplying with a material edit.
    const requiredStatus = action === 'revoke' ? 'approved' : 'pending';
    const outcome = await withTransaction(db, async (client) => {
      const { rows: [current] } = await client.query(
        `SELECT approval_status FROM consultant_contractor_profiles WHERE user_id = $1 FOR UPDATE`,
        [req.params.userId]
      );
      if (!current) return { notFound: true };
      if (current.approval_status !== requiredStatus) {
        return { conflict: true, status: current.approval_status };
      }
      const { rows } = await client.query(
        `UPDATE consultant_contractor_profiles
           SET approval_status = $2,
               approval_decided_at = NOW(),
               approval_decided_by = $3,
               approval_note = $4,
               updated_at = NOW()
         WHERE user_id = $1
         RETURNING *`,
        [req.params.userId, status, req.user.id, note]
      );
      await logAdminAction({
        adminId: req.user.id,
        action: action === 'approve'
          ? 'consultant_profile_approved'
          : action === 'revoke'
            ? 'consultant_profile_revoked'
            : 'consultant_profile_declined',
        targetType: 'consultant',
        targetId: req.params.userId,
        description: action === 'approve'
          ? `Approved consultant profile for ${req.params.userId}`
          : action === 'revoke'
            ? `Revoked consultant profile approval for ${req.params.userId}`
            : `Declined consultant profile for ${req.params.userId}`,
        before: { approval_status: requiredStatus },
        after: { approval_status: status, note },
        req,
        client,
        throwOnError: true,
      });
      return { profile: rows[0] };
    });

    if (outcome.notFound) return res.status(404).json({ error: 'Consultant profile not found.' });
    if (outcome.conflict) return res.status(409).json({ error: `Consultant profile is already ${outcome.status}.` });

    // Notify after the transaction commits: the consultant hears the
    // decision in-app and by email, with the admin's note when present.
    // The decided-at stamp scopes the idempotency key to this decision,
    // so a later decision after a reapply is not deduped away.
    const contact = await loadConsultantContact(req.params.userId);
    const type = action === 'approve' ? 'consultant_profile_approved' : 'consultant_profile_declined';
    const decidedAt = outcome.profile?.approval_decided_at
      ? `:${new Date(outcome.profile.approval_decided_at).toISOString()}`
      : '';
    await notifyConsultantOfDecision({
      userId: req.params.userId,
      type,
      data: {
        approval_status: status,
        ...(action === 'revoke' ? { revoked: true } : {}),
        ...(note ? { decision_note: note } : {}),
      },
      actionUrl: consultantDashboardUrl(),
      idempotencyKey: `consultant-profile-${action}:${req.params.userId}${decidedAt}`,
    });
    await emailConsultantOfDecision({
      email: contact?.email,
      firstName: contact?.first_name,
      subject: action === 'approve'
        ? 'Your consultant profile was approved'
        : action === 'revoke'
          ? 'Your consultant profile approval was revoked'
          : 'Your consultant profile was declined',
      intro: action === 'approve'
        ? `Hi ${contact?.first_name || 'there'}, your OxSteed consultant profile was approved. You can now be matched to paying referrals.`
        : action === 'revoke'
          ? `Hi ${contact?.first_name || 'there'}, your OxSteed consultant profile approval was revoked, so you are no longer matched to paying referrals. See the note below, then update your profile and apply again if you want to return.`
          : `Hi ${contact?.first_name || 'there'}, your OxSteed consultant profile was declined. See the note below for what to change, then update your profile and apply again.`,
      lines: [
        { label: 'Decision', value: action === 'approve' ? 'Approved' : action === 'revoke' ? 'Approval revoked' : 'Declined' },
        ...(note ? [{ label: 'Note from OxSteed', value: note }] : []),
      ],
    });
    return res.json({ profile: outcome.profile });
  } catch (err) {
    logger.error('decideConsultantProfileApproval error', { err });
    return res.status(500).json({ error: 'Failed to decide consultant profile.' });
  }
};

// G10-8 (D-938, D-963): admin queue for below-floor cut requests.
exports.listPendingCutRequests = async (req, res) => {
  try {
    const requests = await listPendingCutRequestsFromDb(db);
    return res.json({ requests });
  } catch (err) {
    logger.error('listPendingCutRequests error', { err });
    return res.status(500).json({ error: 'Failed to load cut requests.' });
  }
};

exports.decideCutRequest = async (req, res) => {
  try {
    const requestId = req.params.requestId;
    if (!/^\d+$/.test(String(requestId || ''))) {
      return res.status(404).json({ error: 'Cut request not found.' });
    }
    const action = String(req.body?.action || '').trim();
    if (!['approve', 'deny'].includes(action)) {
      return res.status(400).json({ error: 'Action must be approve or deny.' });
    }
    const note = req.body?.note == null ? null : String(req.body.note).trim().slice(0, 1000) || null;
    const status = action === 'approve' ? 'approved' : 'denied';

    const result = await withTransaction(db, async (client) => {
      const { rows: [request] } = await client.query(
        `SELECT * FROM consultant_cut_requests WHERE id = $1 FOR UPDATE`,
        [requestId]
      );
      if (!request) return { notFound: true };
      // G10-A1 (Dec 6 Group 10 audit): an admin who is also a consultant
      // cannot approve or deny their own below-floor cut request. A
      // self-granted 0 bps cut would pay 0% OxSteed share on every future
      // referral, single-party and invisible in the trail (D-1407).
      if (String(request.consultant_id) === String(req.user.id)) {
        return { selfDecision: true, consultantId: request.consultant_id };
      }
      if (request.status !== 'pending') {
        return { conflict: true, status: request.status };
      }
      const { rows: [profile] } = await client.query(
        `SELECT default_oxsteed_cut_bps, cut_below_floor_approved_bps
           FROM consultant_contractor_profiles WHERE user_id = $1 FOR UPDATE`,
        [request.consultant_id]
      );
      if (!profile) return { notFound: true };
      const previousCut = profile.default_oxsteed_cut_bps ?? defaultCutBps();

      const { rows: [decided] } = await client.query(
        `UPDATE consultant_cut_requests
            SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4, updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [requestId, status, req.user.id, note]
      );

      let updatedProfile = null;
      if (action === 'approve') {
        // The approved cut becomes the stored cut and the approved
        // below-floor value, so the money path pays it instead of
        // clamping back up to the floor.
        const { rows: [p] } = await client.query(
          `UPDATE consultant_contractor_profiles
              SET default_oxsteed_cut_bps = $2,
                  cut_below_floor_approved_bps = $2,
                  updated_at = NOW()
            WHERE user_id = $1 RETURNING *`,
          [request.consultant_id, request.requested_cut_bps]
        );
        updatedProfile = p;
      }
      await logCutChange(client, {
        consultantId: request.consultant_id,
        actorId: req.user.id,
        actorRole: 'admin',
        action: action === 'approve' ? 'cut_approved' : 'cut_denied',
        previousBps: previousCut,
        newBps: action === 'approve' ? request.requested_cut_bps : previousCut,
        note,
      });
      await logAdminAction({
        adminId: req.user.id,
        action: action === 'approve' ? 'consultant_cut_approved' : 'consultant_cut_denied',
        targetType: 'consultant',
        targetId: request.consultant_id,
        targetBigint: Number(requestId),
        description: action === 'approve'
          ? `Approved below-floor OxSteed cut ${request.requested_cut_bps} bps`
          : `Denied below-floor OxSteed cut ${request.requested_cut_bps} bps`,
        before: { cut_bps: previousCut },
        after: action === 'approve' ? { cut_bps: request.requested_cut_bps } : { cut_bps: previousCut },
        req,
        client,
        throwOnError: true,
      });
      return { decided, updatedProfile };
    });

    if (result.notFound) return res.status(404).json({ error: 'Cut request not found.' });
    if (result.selfDecision) {
      // The blocked attempt is audit-visible even though no decision
      // happened: best-effort row, never blocks the 409 itself.
      await logAdminAction({
        adminId: req.user.id,
        action: 'consultant_cut_self_decision_blocked',
        targetType: 'consultant',
        targetId: result.consultantId,
        targetBigint: Number(requestId),
        description: `Admin ${req.user.id} attempted to decide their own below-floor cut request ${requestId}`,
        before: { status: 'pending' },
        after: { status: 'pending', blocked: 'self_decision' },
        req,
      });
      return res.status(409).json({ error: 'You cannot decide your own cut request.', code: 'cut_self_decision' });
    }
    if (result.conflict) return res.status(409).json({ error: `Cut request already ${result.status}.` });

    // G10-A2 (Dec 6 Group 10 audit): notify the consultant after the
    // transaction commits, with the decision and the admin's note.
    const contact = await loadConsultantContact(result.decided.consultant_id);
    const cutType = action === 'approve' ? 'consultant_cut_approved' : 'consultant_cut_denied';
    await notifyConsultantOfDecision({
      userId: result.decided.consultant_id,
      type: cutType,
      data: {
        request_id: Number(requestId),
        requested_cut_bps: result.decided.requested_cut_bps,
        ...(note ? { decision_note: note } : {}),
      },
      actionUrl: consultantDashboardUrl(),
      idempotencyKey: `consultant-cut-${action}:${requestId}`,
    });
    const requestedPct = ((Number(result.decided.requested_cut_bps) || 0) / 100).toFixed(2);
    await emailConsultantOfDecision({
      email: contact?.email,
      firstName: contact?.first_name,
      subject: action === 'approve'
        ? 'Your below-floor cut request was approved'
        : 'Your below-floor cut request was denied',
      intro: action === 'approve'
        ? `Hi ${contact?.first_name || 'there'}, your request for a ${requestedPct}% OxSteed cut was approved. It now applies to your future referrals.`
        : `Hi ${contact?.first_name || 'there'}, your request for a ${requestedPct}% OxSteed cut was denied. Your current cut stays in place.`,
      lines: [
        { label: 'Decision', value: action === 'approve' ? 'Approved' : 'Denied' },
        { label: 'Requested cut', value: `${requestedPct}%` },
        ...(note ? [{ label: 'Note from OxSteed', value: note }] : []),
      ],
    });
    return res.json({ request: result.decided, profile: result.updatedProfile || undefined });
  } catch (err) {
    logger.error('decideCutRequest error', { err });
    return res.status(500).json({ error: 'Failed to decide cut request.' });
  }
};

async function getPayingReferralAccess(user) {
  const canApply = requestsEnabled(user.id);
  if (isAdmin(user)) return { allowed: true, canApply };
  try {
    const decision = await checkPayingAccess(user.id);
    return { allowed: decision.allowed, canApply };
  } catch (error) {
    logger.warn('consultant referral access unavailable', { code: error.code });
    return { allowed: false, canApply: false, unavailable: true };
  }
}

exports.updateMyReferral = async (req, res) => {
  try {
    const { requestId } = req.params;
    const {
      consultant_assignment_status,
      consultant_status_notes,
      consultant_follow_up_at,
      mark_contacted,
    } = req.body;

    if (!REFERRAL_STATUSES.includes(consultant_assignment_status)) {
      return res.status(400).json({ error: 'Invalid referral status.' });
    }
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)) {
      return res.status(404).json({ error: 'Referral not found.' });
    }
    if (consultant_status_notes != null && typeof consultant_status_notes !== 'string') {
      return res.status(400).json({ error: 'Invalid referral notes.' });
    }
    if (consultant_follow_up_at && (typeof consultant_follow_up_at !== 'string' || !Number.isFinite(Date.parse(consultant_follow_up_at)))) {
      return res.status(400).json({ error: 'Invalid referral follow-up date.' });
    }

    const outcome = await withTransaction(db, async (client) => {
      const { rows: [existing] } = await client.query(
        `SELECT consultant_assignment_status FROM consulting_requests
         WHERE id = $1 AND consultant_assigned_id = $2 FOR UPDATE`,
        [requestId, req.user.id],
      );
      if (!existing) return { status: 404, body: { error: 'Referral not found.' } };

      const currentStatus = existing.consultant_assignment_status;
      const nextStatus = consultant_assignment_status;

      // Finding 1: the transition allowlist. Declining stays an
      // assigned-only refusal (D-106); proposal_sent and engaged are
      // reached only through proposal send and client approval, never
      // by the consultant editing the status; terminal states are
      // final. Same-status saves (notes, follow-up) always pass.
      if (nextStatus !== currentStatus) {
        let allowed = REFERRAL_TRANSITIONS[currentStatus] || [];
        if (currentStatus === 'paused') {
          // Resume only to the stage the referral paused from, read
          // back from the referral log, so pause cannot launder a
          // skip to a later stage.
          const { rows: [pausedFrom] } = await client.query(
            `SELECT metadata->>'previous_status' AS previous_status
               FROM consulting_request_referral_log
              WHERE request_id = $1 AND metadata->>'new_status' = 'paused'
              ORDER BY created_at DESC LIMIT 1`,
            [requestId],
          );
          const resumeTo = pausedFrom?.previous_status;
          allowed = [...allowed, ...(resumeTo && resumeTo !== 'paused' ? [resumeTo] : ['intro_pending'])];
        }
        if (!allowed.includes(nextStatus)) {
          return { status: 409, body: {
            error: nextStatus === 'declined'
              ? 'Only an unaccepted referral can be declined.'
              : `A referral cannot move from ${currentStatus} to ${nextStatus}.`,
            code: 'invalid_referral_transition',
            current_status: currentStatus,
            allowed_statuses: [...new Set([currentStatus, ...allowed])],
          } };
        }
      }

      // D-2065 (finding 5): forward moves need a conflict declaration
      // on file with no open conflict, fail-closed. Declining,
      // pausing, losing, and same-status saves are not forward moves.
      if (nextStatus !== currentStatus) {
        const { requireClearConflictDeclaration, FORWARD_STATUSES } = require('./consultantScreeningController');
        if (FORWARD_STATUSES.has(nextStatus)) {
          const gate = await requireClearConflictDeclaration(client, requestId, req.user.id);
          if (!gate.ok) {
            return { status: gate.status, body: { error: gate.error, code: gate.code } };
          }
        }
      }

      if (PAYING_STATUSES.has(consultant_assignment_status) && !isAdmin(req.user)) {
        let decision;
        try {
          decision = await checkPayingAccess(req.user.id, { client, lockGrant: true });
        } catch (error) {
          logger.error('consultant referral access unavailable', { code: error.code });
          return { status: 503, body: {
            error: 'platform_approval_unavailable', mode: 'consultant', action: 'accept_paying_booking', retryable: true,
          } };
        }
        if (!decision.allowed) {
          const { code, capability, mode, action, current_status, policy } = decision;
          const body = capability
            ? { error: 'This needs approved access.', code, capability, canApply: requestsEnabled(req.user.id) }
            : { error: code, mode, action, current_status, policy };
          return { status: 403, body };
        }
      }

      const note = consultant_status_notes?.trim() || null;
      const followUpAt = consultant_follow_up_at || null;
      // Finding 1: a decline fully releases the referral in the same
      // write. The assignment, the estimated shares, and the assigned
      // cuts clear, so nothing downstream still prices or counts this
      // consultant on a referral they refused, and re-routing starts
      // from a clean row.
      const declining = consultant_assignment_status === 'declined'
        && existing.consultant_assignment_status !== 'declined';
      const { rows: [referral] } = await client.query(
        `UPDATE consulting_requests
         SET consultant_assignment_status = $1::varchar,
             consultant_status_notes = $2,
             consultant_follow_up_at = CASE WHEN $7::boolean THEN NULL ELSE $3::timestamptz END,
             consultant_last_contacted_at = CASE WHEN $4::boolean THEN NOW() ELSE consultant_last_contacted_at END,
             consultant_intro_sent_at = CASE
               WHEN $7::boolean THEN NULL
               WHEN $1::varchar IN ('intro_pending', 'intro_sent') AND consultant_intro_sent_at IS NULL THEN NOW()
               ELSE consultant_intro_sent_at
             END,
             consultant_assigned_id = CASE WHEN $7::boolean THEN NULL ELSE consultant_assigned_id END,
             consultant_assigned_at = CASE WHEN $7::boolean THEN NULL ELSE consultant_assigned_at END,
             assigned_oxsteed_cut_bps = CASE WHEN $7::boolean THEN 0 ELSE assigned_oxsteed_cut_bps END,
             assigned_consultant_cut_bps = CASE WHEN $7::boolean THEN 10000 ELSE assigned_consultant_cut_bps END,
             estimated_total_price_cents = CASE WHEN $7::boolean THEN NULL ELSE estimated_total_price_cents END,
             estimated_oxsteed_share_cents = CASE WHEN $7::boolean THEN NULL ELSE estimated_oxsteed_share_cents END,
             estimated_consultant_share_cents = CASE WHEN $7::boolean THEN NULL ELSE estimated_consultant_share_cents END,
             updated_at = NOW()
         WHERE id = $5 AND consultant_assigned_id = $6
         RETURNING id, consultant_assigned_id, consultant_assignment_status, consultant_status_notes,
                   consultant_follow_up_at, consultant_last_contacted_at, consultant_intro_sent_at, updated_at`,
        [consultant_assignment_status, note, followUpAt, mark_contacted === true, requestId, req.user.id, declining],
      );

      await logReferralEvent(client, {
        requestId,
        actorId: req.user.id,
        eventType: 'consultant_status_updated',
        noteText: note,
        metadata: {
          previous_status: existing.consultant_assignment_status,
          new_status: consultant_assignment_status,
          follow_up_at: followUpAt,
        },
      });

      // Group 10 Slice E (G10-31 residual, D-1428): the client
      // introduction is sent on acceptance, not at assignment. The
      // consultant accepts by moving the referral to intro_pending; only
      // then does the client learn who was matched, so a decline can
      // never strand an already-introduced client. The intro data rides
      // out of the transaction and the email is sent after COMMIT, never
      // inside it.
      let intro = null;
      let declineClient = null;
      if (declining) {
        const { rows: [request] } = await client.query(
          `SELECT email, first_name, last_name FROM consulting_requests WHERE id = $1`,
          [requestId],
        );
        if (request?.email) declineClient = request;
      }
      if (consultant_assignment_status === 'intro_pending'
        && existing.consultant_assignment_status === 'assigned') {
        const { rows: [request] } = await client.query(
          `SELECT email, first_name, last_name FROM consulting_requests WHERE id = $1`,
          [requestId],
        );
        const { rows: [profile] } = await client.query(
          `SELECT p.home_city, p.specialties, u.first_name, u.last_name
             FROM consultant_contractor_profiles p
             JOIN users u ON u.id = p.user_id
            WHERE p.user_id = $1`,
          [req.user.id],
        );
        if (request?.email && profile) intro = { request, profile };
      }
      return { status: 200, body: { referral, intro, declineClient } };
    }, 'consultant_referral_update');
    // Group 10 Slice B (514): a decline frees the referral for
    // reassignment and tells support staff, who re-route it. After the
    // transaction commits, never inside it.
    if (outcome.status === 200 && consultant_assignment_status === 'declined') {
      // The client is told OxSteed is re-matching them. The declining
      // consultant is never named: the intro had not happened yet.
      const declineClient = outcome.body.declineClient;
      delete outcome.body.declineClient;
      if (declineClient?.email) {
        try {
          await sendEmail({
            to: declineClient.email,
            subject: 'We are matching you with a consultant',
            html: `
              <p>Hi ${escapeHtml(declineClient.first_name)},</p>
              <p>Thanks for your business-launch request. The consultant we first lined up is not available, so we are matching you with another consultant and will introduce them shortly.</p>
              <p>You do not need to do anything. Your request stays open with OxSteed.</p>
            `,
          });
        } catch (e) {
          logger.warn('Failed to email client about referral decline', { requestId, error: e.message });
        }
      }
      try {
        await notifySupportStaff({
          type: 'consulting_referral_declined',
          title: 'Consultant declined a referral',
          body: 'A consultant declined a business-launch referral before the client was introduced. The referral needs re-routing.',
          data: { requestId },
          action_url: '/admin/consulting',
          idempotencyKeyPrefix: `consulting-referral-declined-${requestId}`,
        });
      } catch (e) {
        logger.warn('Failed to notify staff of referral decline', { requestId, error: e.message });
      }
    }
    if (outcome.body) delete outcome.body.declineClient;
    // Group 10 Slice E (G10-31 residual, D-1428): the client intro email
    // goes out on acceptance (assigned -> intro_pending), after the
    // transaction commits, never inside it. A failure to send is logged
    // but never fails the acceptance: the referral state is the record,
    // and the intro can be re-sent from the referral.
    if (outcome.status === 200 && outcome.body.intro) {
      const { request, profile } = outcome.body.intro;
      try {
        await sendEmail({
          to: request.email,
          subject: 'OxSteed matched you with a local consultant',
          html: `
            <p>Hi ${escapeHtml(request.first_name)},</p>
            <p>OxSteed has matched your business-launch request with ${escapeHtml(profile.first_name)} ${escapeHtml(profile.last_name)}${profile.home_city ? ` in ${escapeHtml(profile.home_city)}` : ''}.</p>
            <p>Your consultant will continue the introduction and next-step planning through the platform.</p>
            <p><strong>Consultant:</strong> ${escapeHtml(profile.first_name)} ${escapeHtml(profile.last_name)}</p>
            <p><strong>Specialties:</strong> ${escapeHtml((profile.specialties || []).join(', ') || 'Business launch support')}</p>
          `,
        });
      } catch (e) {
        logger.warn('Failed to send client consultant intro email', { requestId, error: e.message });
      }
      delete outcome.body.intro;
    }
    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    logger.error('updateMyReferral error', { err });
    return res.status(500).json({ error: 'Failed to update referral.' });
  }
};

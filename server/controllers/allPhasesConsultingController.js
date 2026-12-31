const { userContactRead: contactRead } = require('../security/userContactRead');
const CONSULTANT_LIST_CONTACT = [{ alias: 'u', prefix: 'contact', fields: { email: 'email' }, deleted: 'null' }];
const CONSULTANT_PORTAL_CONTACT = [{ alias: 'u', prefix: 'contact', fields: { email: 'consultant_email' }, deleted: 'null' }];
const logger = require('../utils/logger');
const { sendEmail } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { AppError } = require('../utils/apiError');
const db = require('../db');
const { checkLegacyConsultantEligibility } = require('../services/consultantEligibility');

function requireConsultingPaymentIntent(intent) {
  const id = typeof intent?.id === 'string' ? intent.id.trim() : '';
  const clientSecret = typeof intent?.client_secret === 'string' ? intent.client_secret.trim() : '';
  if (!id || !clientSecret) {
    throw new AppError(
      'Consulting payment is temporarily unavailable',
      503,
      'consulting_payment_intent_unavailable'
    );
  }
  return { id, clientSecret };
}

// PHASE 1: Consultant Management
exports.createConsultant = async (req, res) => {
  const { user_id, role, bio, expertise_areas, rate_per_hour, client_limit } = req.body;
  try {
    const result = await db.query(
      `INSERT INTO consultants (user_id, role, bio, expertise_areas, rate_per_hour, client_limit)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [user_id, role, bio, expertise_areas || [], rate_per_hour || 0, client_limit || 10]
    );
    res.json(result.rows[0]);
  } catch (err) {
    logger.error('Error creating consultant', { error: err.message });
    res.status(500).json({ error: 'Failed to create consultant' });
  }
};

exports.getConsultants = async (req, res) => {
  try {
    const result = await db.query(
      `SELECT c.*, u.first_name, u.last_name, ${contactRead.encrypted ? contactRead.projectJoined(CONSULTANT_LIST_CONTACT) : 'u.email'} FROM consultants c
       LEFT JOIN users u ON c.user_id = u.id WHERE c.status = 'active' ORDER BY c.created_at DESC`
    );
    res.json(result.rows.map(row => contactRead.hydrateJoined(row, CONSULTANT_LIST_CONTACT)));
  } catch (err) {
    logger.error('Error fetching consultants', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch consultants' });
  }
};

exports.updateConsultant = async (req, res) => {
  const { id } = req.params;
  const { bio, expertise_areas, rate_per_hour, client_limit, status } = req.body;
  try {
    const result = await db.query(
      `UPDATE consultants SET bio=$1, expertise_areas=$2, rate_per_hour=$3, client_limit=$4, status=$5, updated_at=NOW()
       WHERE id=$6 RETURNING *`,
      [bio, expertise_areas, rate_per_hour, client_limit, status, id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    logger.error('Error updating consultant', { error: err.message });
    res.status(500).json({ error: 'Failed to update consultant' });
  }
};

// PHASE 1: Consultant Availability
exports.setConsultantAvailability = async (req, res) => {
  const { consultant_id, schedule } = req.body || {};
  const validTime = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value);
  const seconds = value => value.split(':').reduce((total, part, i) => total + Number(part) * [3600, 60, 1][i], 0);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(consultant_id)) ||
      !Array.isArray(schedule) || schedule.length > 7 ||
      schedule.some(slot => !slot || !Number.isInteger(slot.day_of_week) || slot.day_of_week < 0 || slot.day_of_week > 6 ||
        !validTime(slot.start_time) || !validTime(slot.end_time) || seconds(slot.end_time) <= seconds(slot.start_time)) ||
      new Set(schedule.map(slot => slot.day_of_week)).size !== schedule.length) {
    return res.status(400).json({ error: 'Invalid consultant availability schedule' });
  }
  try {
    const saved = await require('../utils/transaction').withTransaction(db, async client => {
      const { rows } = await client.query('SELECT u.id FROM users u JOIN consultants c ON c.user_id = u.id WHERE u.id = $1 AND u.deleted_at IS NULL FOR UPDATE OF u', [consultant_id]);
      if (!rows.length) return false;
      await client.query('DELETE FROM consultant_availability WHERE consultant_id = $1', [consultant_id]);
      for (const slot of schedule) {
        await client.query(
          `INSERT INTO consultant_availability (consultant_id, day_of_week, start_time, end_time)
           VALUES ($1, $2, $3, $4)`, [consultant_id, slot.day_of_week, slot.start_time, slot.end_time]);
      }
      return true;
    }, 'replace_consultant_availability');
    if (!saved) return res.status(404).json({ error: 'Consultant not found' });
    res.json({ message: 'Availability updated' });
  } catch (err) {
    logger.error('Error setting availability', { error: err.message });
    res.status(500).json({ error: 'Failed to set availability' });
  }
};

// PHASE 1: Session Assignment
exports.assignConsultant = async (req, res) => {
  const { session_id, consultant_id } = req.body;
  try {
    // F1b (2026-12-12 audit): this door assigned any legacy consultant
    // row with no eligibility check at all. The shared gate requires an
    // approved, active profile plus the paying-client grant in enforce
    // mode, same as every other assignment write.
    const eligibility = await checkLegacyConsultantEligibility(db, consultant_id);
    if (!eligibility.eligible) {
      const status = eligibility.code === 'consultant_not_found' ? 404 : 409;
      return res.status(status).json({
        error: 'This consultant is not eligible for a new assignment.',
        code: eligibility.code,
      });
    }
    const result = await db.query(
      `UPDATE consulting_sessions SET consultant_id=$1, assigned_at=NOW() WHERE id=$2 RETURNING *`,
      [consultant_id, session_id]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Session not found' });
    logger.info('Consultant assigned', { session_id, consultant_id });
    res.json(result.rows[0]);
  } catch (err) {
    logger.error('Error assigning consultant', { error: err.message });
    res.status(500).json({ error: 'Failed to assign consultant' });
  }
};

// PHASE 2: Schedule Session
exports.scheduleSession = async (req, res) => {
  const { session_id, scheduled_date, scheduled_time, duration_minutes, meeting_type } = req.body;
  try {
    const result = await db.query(
      `INSERT INTO consulting_sessions_scheduled (session_id, scheduled_date, scheduled_time, duration_minutes, meeting_type, status)
       VALUES ($1, $2, $3, $4, $5, 'confirmed') RETURNING *`,
      [session_id, scheduled_date, scheduled_time, duration_minutes || 120, meeting_type || 'zoom']
    );
    const scheduled = result.rows[0];

    // Generate meeting URL placeholder
    const meetingUrl = `https://zoom.us/j/session${session_id}`;
    await db.query('UPDATE consulting_sessions_scheduled SET meeting_url=$1 WHERE id=$2', [meetingUrl, scheduled.id]);

    // Fetch customer details and send scheduling confirmation email
    const sessionData = await db.query(
      'SELECT email, first_name FROM consulting_sessions WHERE id = $1',
      [session_id]
    );

    if (sessionData.rows.length > 0) {
      const { email, first_name } = sessionData.rows[0];
      const dateObj = new Date(`${scheduled_date}T${scheduled_time}`);
      const formattedDate = dateObj.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
      const formattedTime = dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

      // Send confirmation email to customer. Non-blocking, but a failed
      // send is logged loudly: sendEmail resolves { success: false }
      // instead of throwing (review P3-844), so the result is checked.
      try {
        const rendered = renderOxSteedEmail({
          language: 'en',
          preheader: 'Your OxSteed consulting session is scheduled',
          eyebrow: 'OXSTEED CONSULTING',
          title: 'Your session is scheduled',
          intro: `Hi ${first_name || 'there'}, your consulting session with OxSteed has been scheduled! Please use the meeting link 5 minutes before the scheduled time. If you need to reschedule or have any questions, please contact our team.`,
          details: [
            { label: 'Date', value: formattedDate },
            { label: 'Time', value: `${formattedTime} (${duration_minutes || 120} minutes)` },
            { label: 'Type', value: meeting_type || 'zoom' },
          ],
          cta: { url: meetingUrl, label: 'Join the meeting' },
          footerText: 'The OxSteed Consulting Team',
        });
        const delivery = await sendEmail({
          to: email,
          subject: 'Your OxSteed Consulting Session is Scheduled',
          html: rendered.html,
          text: rendered.text,
        });
        if (delivery?.success !== true) {
          logger.warn('Failed to send scheduling confirmation email', { error: delivery?.error || 'unknown', session_id });
        }
      } catch (emailErr) {
        logger.warn('Failed to send scheduling confirmation email', { error: emailErr.message, session_id });
      }
    }

    logger.info('Session scheduled', { session_id, scheduled_date });
    res.json({ ...scheduled, meeting_url: meetingUrl });
  } catch (err) {
    logger.error('Error scheduling session', { error: err.message });
    res.status(500).json({ error: 'Failed to schedule session' });
  }
};

// PHASE 2: Add Session Notes
exports.addSessionNote = async (req, res) => {
  const { session_id, note_type, content, is_internal } = req.body;
  try {
    const result = await db.query(
      `INSERT INTO consulting_session_notes (session_id, note_type, content, is_internal, created_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [session_id, note_type, content, is_internal || false, req.user?.id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    logger.error('Error adding session note', { error: err.message });
    res.status(500).json({ error: 'Failed to add note' });
  }
};

// Group 10 Slice E (G10-B2, D-1431): the legacy admin addDeliverable
// endpoint is deleted (see consultingAllPhases.js) — it bypassed the Slice E
// deliverable flow with no proposal link, no notification, and no history
// row. (G10-39 residual, D-1430): updateSessionPhase is deleted too — the
// phase integer is superseded by the milestone board. Both had zero UI callers.

// PHASE 3: Add Action Item
exports.addActionItem = async (req, res) => {
  // Weekly self-audit 2026-11-04 item 4: this is the only POST
  // /sessions/:sessionId/action-items handler (the shadowed twin in
  // consultingActionItems.js is deleted). The web client posts the session
  // in the URL and camelCase fields, while this handler used to read a
  // snake_case session_id from the body and ignore the rest, so a bare
  // deletion would have broken creates on launch day. Accept both shapes;
  // the URL session wins and the body session_id is a fallback.
  const session_id = req.params.sessionId || req.body.session_id;
  const { title, description } = req.body;
  const assigned_to_type = req.body.assigned_to_type || req.body.assignedToType;
  const due_date = req.body.due_date || req.body.dueDate;
  const { priority } = req.body;
  const client_visible = req.body.client_visible ?? req.body.clientVisible ?? true;

  // Validate assigned_to_type
  const validAssignedTypes = ['client', 'consultant'];
  if (assigned_to_type && !validAssignedTypes.includes(assigned_to_type.toLowerCase())) {
    return res.status(400).json({ error: 'Invalid assignment type' });
  }

  try {
    const result = await db.query(
      `INSERT INTO consulting_action_items (session_id, title, description, assigned_to_type, due_date, priority, client_visible)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [session_id, title, description, assigned_to_type?.toLowerCase() || 'client', due_date, priority?.toLowerCase() || 'medium', client_visible]
    );
    res.json(result.rows[0]);
  } catch (err) {
    logger.error('Error adding action item', { error: err.message });
    res.status(500).json({ error: 'Failed to add action item' });
  }
};

// PHASE 4: Get/Create Packages
exports.getPackages = async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM consulting_packages WHERE is_active=true ORDER BY price_cents');
    res.json(result.rows);
  } catch (err) {
    logger.error('Error fetching packages', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch packages' });
  }
};

// Review P3-1071: package purchases are paid through Stripe. This creates a
// pending purchase plus a PaymentIntent; the payment_intent.succeeded webhook
// (services/consultingPaymentService) completes it after checking the amount.
exports.purchasePackage = async (req, res) => {
  const packageId = Number(req.body?.packageId ?? req.body?.package_id);
  if (!Number.isInteger(packageId) || packageId <= 0) {
    return res.status(400).json({ error: 'packageId required' });
  }
  try {
    const { rows: pkgs } = await db.query(
      `SELECT id, COALESCE(base_price, price_cents) AS price_cents, COALESCE(package_name, name) AS name
       FROM consulting_packages WHERE id = $1 AND COALESCE(is_active, TRUE) = TRUE`,
      [packageId]
    );
    const pkg = pkgs[0];
    if (!pkg) return res.status(404).json({ error: 'Package not found' });
    const amount = Number(pkg.price_cents);
    if (!Number.isInteger(amount) || amount <= 0) return res.status(409).json({ error: 'Package has no price' });

    const { rows: pending } = await db.query(
      `SELECT id, payment_intent_id FROM consulting_purchases
       WHERE user_id = $1 AND package_id = $2 AND status = 'pending' AND payment_intent_id IS NOT NULL
       ORDER BY created_at DESC LIMIT 1`,
      [req.user.id, packageId]
    );
    const stripe = require('../practice/stripeClient.js').getStripeClient();
    if (pending[0]) {
      const pi = await stripe.paymentIntents.retrieve(pending[0].payment_intent_id);
      if (['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(pi.status)) {
        try {
          const handoff = requireConsultingPaymentIntent(pi);
          return res.json({ purchaseId: pending[0].id, clientSecret: handoff.clientSecret, amountCents: amount, resumed: true });
        } catch (replayError) {
          const providerId = typeof pi?.id === 'string' && pi.id.trim()
            ? pi.id.trim()
            : pending[0].payment_intent_id;
          if (providerId && typeof stripe.paymentIntents.cancel === 'function') {
            await stripe.paymentIntents.cancel(providerId).catch((cancelError) => logger.error('Failed to cancel unusable consulting PaymentIntent replay', {
              purchaseId: pending[0].id,
              paymentIntentId: providerId,
              error: cancelError.message,
            }));
          }
          await db.query(
            `UPDATE consulting_purchases SET status = 'cancelled', updated_at = NOW()
             WHERE id = $1 AND status = 'pending'`,
            [pending[0].id]
          ).catch((cleanupError) => logger.error('Failed to cancel consulting purchase replay', {
            purchaseId: pending[0].id,
            error: cleanupError.message,
          }));
          throw replayError;
        }
      }
    }

    const { rows: created } = await db.query(
      `INSERT INTO consulting_purchases (user_id, package_id, status, total_cost_cents, purchase_date)
       VALUES ($1, $2, 'pending', $3, NOW()) RETURNING id`,
      [req.user.id, packageId, amount]
    );
    const purchaseId = created[0].id;
    let pi;
    try {
      pi = await stripe.paymentIntents.create({
        amount,
        currency: 'usd',
        metadata: { consulting_purchase_id: String(purchaseId), userId: String(req.user.id), packageId: String(packageId) },
      }, { idempotencyKey: `consulting-purchase-${purchaseId}` });
    } catch (providerError) {
      await db.query(
        `UPDATE consulting_purchases SET status = 'cancelled', updated_at = NOW()
         WHERE id = $1 AND status = 'pending'`,
        [purchaseId]
      ).catch((cleanupError) => logger.error('Failed to cancel consulting purchase after Stripe error', {
        purchaseId,
        error: cleanupError.message,
      }));
      throw providerError;
    }
    let handoff;
    try {
      handoff = requireConsultingPaymentIntent(pi);
      const linked = await db.query(
        `UPDATE consulting_purchases
         SET payment_intent_id = $2, updated_at = NOW()
         WHERE id = $1 AND payment_intent_id IS NULL
         RETURNING id`,
        [purchaseId, handoff.id]
      );
      if (!linked.rows[0]) {
        throw new Error('Consulting purchase was not linked to its payment intent');
      }
    } catch (linkError) {
      // Do not leave a chargeable Stripe intent with no database owner. The
      // idempotency key protects retries, while cancellation compensates for
      // a database failure after Stripe has already accepted the create.
      if ((handoff?.id || pi?.id) && typeof stripe.paymentIntents.cancel === 'function') {
        try {
          await stripe.paymentIntents.cancel(handoff?.id || pi.id);
        } catch (cancelError) {
          logger.error('Failed to cancel orphaned consulting PaymentIntent', {
            purchaseId,
            paymentIntentId: handoff?.id || pi.id,
            error: cancelError.message,
          });
        }
      }
      await db.query(
        `UPDATE consulting_purchases SET status = 'cancelled', updated_at = NOW()
         WHERE id = $1 AND status = 'pending'`,
        [purchaseId]
      ).catch((cleanupError) => logger.error('Failed to cancel consulting purchase after link error', {
        purchaseId,
        error: cleanupError.message,
      }));
      throw linkError;
    }
    return res.status(201).json({ purchaseId, clientSecret: handoff.clientSecret, amountCents: amount });
  } catch (err) {
    logger.error('purchasePackage error', { error: err.message });
    if (err instanceof AppError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return res.status(500).json({ error: 'Failed to start purchase' });
  }
};

// PHASE 5: Client Portal
exports.getPortalDashboard = async (req, res) => {
  try {
    const sessions = await db.query(
      `SELECT cs.*, csp.current_phase, csp.progress_pct,
              css.id AS scheduled_id, css.status AS scheduled_status,
              css.scheduled_date, css.scheduled_time, css.meeting_link, css.timezone,
              TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))) AS consultant_name,
              ${contactRead.encrypted ? contactRead.projectJoined(CONSULTANT_PORTAL_CONTACT) : 'u.email AS consultant_email'},
              EXISTS (
                SELECT 1 FROM consulting_payments cp
                WHERE cp.session_scheduled_id = css.id AND cp.status = 'completed'
              ) AS is_paid
       FROM consulting_sessions cs
       LEFT JOIN consulting_session_phases csp ON cs.id = csp.session_id
       LEFT JOIN consulting_sessions_scheduled css ON cs.id = css.session_id
       LEFT JOIN users u ON u.id = cs.consultant_assigned_id
       WHERE cs.user_id = $1 ORDER BY cs.created_at DESC`,
      [req.user.id]
    );

    const purchases = await db.query(
      `SELECT cp.*, pkg.name, pkg.tier FROM consulting_purchases cp
       JOIN consulting_packages pkg ON cp.package_id = pkg.id
       WHERE cp.user_id = $1 AND cp.status = 'completed'`,
      [req.user.id]
    );

    res.json({ sessions: sessions.rows.map(row => contactRead.hydrateJoined(row, CONSULTANT_PORTAL_CONTACT)), purchases: purchases.rows });
  } catch (err) {
    logger.error('Error fetching portal dashboard', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch dashboard' });
  }
};

// PHASE 6: Record Feedback
exports.submitSessionFeedback = async (req, res) => {
  const { session_id, nps_score, feedback_text, session_quality_rating } = req.body;
  try {
    const result = await db.query(
      `INSERT INTO consulting_session_feedback (session_id, user_id, nps_score, feedback_text, session_quality_rating)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [session_id, req.user.id, nps_score, feedback_text, session_quality_rating]
    );
    logger.info('Session feedback submitted', { session_id, nps_score });
    res.json(result.rows[0]);
  } catch (err) {
    logger.error('Error submitting feedback', { error: err.message });
    res.status(500).json({ error: 'Failed to submit feedback' });
  }
};

// PHASE 7: Referral Program
exports.createReferralLink = async (req, res) => {
  const { referred_email } = req.body;
  try {
    const result = await db.query(
      `INSERT INTO consulting_referrals (referrer_id, status) VALUES ($1, 'pending')
       RETURNING id, created_at`,
      [req.user.id]
    );
    const referralLink = `${process.env.CLIENT_URL || 'http://localhost:3000'}/consulting?ref=${result.rows[0].id}`;
    res.json({ referral_link: referralLink, referral_id: result.rows[0].id });
  } catch (err) {
    logger.error('Error creating referral', { error: err.message });
    res.status(500).json({ error: 'Failed to create referral' });
  }
};

// PHASE 7: Get Analytics
exports.getAnalytics = async (req, res) => {
  try {
    const metrics = await db.query(
      `SELECT metric_type, AVG(current_value) as avg_value, COUNT(*) as count
       FROM consulting_metrics GROUP BY metric_type`
    );

    const feedback = await db.query(
      `SELECT AVG(nps_score) as avg_nps, AVG(session_quality_rating) as avg_quality, COUNT(*) as responses
       FROM consulting_session_feedback`
    );

    res.json({ metrics: metrics.rows, feedback: feedback.rows[0] });
  } catch (err) {
    logger.error('Error fetching analytics', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch analytics' });
  }
};

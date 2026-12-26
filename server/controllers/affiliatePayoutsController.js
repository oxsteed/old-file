const stripe = process.env.STRIPE_SECRET_KEY ? require('stripe')(process.env.STRIPE_SECRET_KEY) : null;
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const logger = require('../utils/logger');
const { sendError, sendValidationError } = require('../utils/apiError');
const { AppError } = require('../middleware/errorHandler');
const { listAdminsWithGlobalGrant } = require('../services/adminGrantFanout');
const { logAdminAction } = require('../services/auditService');
const { isDiditVerificationFresh } = require('../utils/diditGate');
const { assertSanctionsClear } = require('../services/sanctionsScreeningService');
const { assertCreditRailEnabled } = require('../services/oxsteedCreditService');
const { affiliatePayableCents } = require('../utils/affiliatePayableCents');
const payoutRails = require('../services/payoutRails');
const {
  PARTNER_PROGRAM_TERMS_VERSION,
  PAYABLE_PROGRAM_TYPES,
  getCallerFacts,
  attachReadiness,
  evaluateEligibility,
} = require('../services/affiliateProgramReadiness');
const {
  generateReferralLinkCode,
  isValidReferralLinkCode,
  isValidReferralLinkLabel,
  buildReferralLinkUrl,
  serializeReferralLink,
  resolveReferralLink,
  countLinkAttributions,
  listReferralAttributions: listReferralAttributionsFromDb,
  serializeReferralAttribution,
  referralPerformance,
  claimExistingCustomerAttribution,
} = require('../services/affiliateReferralLinks');
const { issueStepupChallenge } = require('../services/stepupChallengeService');
const { sendNotification } = require('../services/notificationService');
const { ADJUSTMENT_KINDS, listEarningsAdjustments } = require('../services/affiliateEarningsHistory');
const { detectAffiliateeFraud } = require('../services/affiliateAntiFraudService');
const { csvRow } = require('../utils/csv');
const {
  SUPPLIER_ORDER_STATUSES,
  ESCALATION_REASONS,
  listSupplierOrders: listSupplierOrdersFromDb,
  getSupplierOrderDetail: getSupplierOrderDetailFromDb,
  decideSupplierOrder: decideSupplierOrderInDb,
  shipSupplierOrder: shipSupplierOrderInDb,
  fulfillSupplierOrderLines: fulfillSupplierOrderLinesInDb,
  raiseSupplierOrderDelay: raiseSupplierOrderDelayInDb,
  resolveSupplierOrderDelay: resolveSupplierOrderDelayInDb,
  raiseSupplierOrderEscalation: raiseSupplierOrderEscalationInDb,
  listSupplierOrderEscalations: listSupplierOrderEscalationsFromDb,
  listAdminSupplierOrderEscalations: listAdminSupplierOrderEscalationsFromDb,
  serializeEscalation,
} = require('../services/affiliateSupplierOrders');
const {
  createKit: createKitInDb,
  listKits: listKitsFromDb,
  getKitDetail: getKitDetailFromDb,
  updateKit: updateKitInDb,
  setKitStatus: setKitStatusInDb,
  setKitPaused: setKitPausedInDb,
  addKitItem: addKitItemInDb,
  updateKitItem: updateKitItemInDb,
  removeKitItem: removeKitItemInDb,
  recordSubstitution: recordSubstitutionInDb,
  supersedeSubstitution: supersedeSubstitutionInDb,
  getKitInventory: getKitInventoryFromDb,
  getKitPreview: getKitPreviewFromDb,
  addKitToCart: addKitToCartInDb,
} = require('../services/affiliateSupplierKits');
const {
  getItemProfile: getCatalogItemProfileFromDb,
  listCatalogItems: listCatalogItemsFromDb,
  setStock: setCatalogItemStockInDb,
  setLeadTime: setCatalogItemLeadTimeInDb,
  setItemPaused: setCatalogItemPausedInDb,
  getCatalogQuality: getCatalogQualityFromDb,
} = require('../services/affiliateSupplierCatalog');
const {
  RETURN_STATUSES,
  listSupplierReturns: listSupplierReturnsFromDb,
  getSupplierReturnDetail: getSupplierReturnDetailFromDb,
  decideSupplierReturn: decideSupplierReturnInDb,
  receiveSupplierReturn: receiveSupplierReturnInDb,
  recordReplacement: recordReplacementInDb,
  shipReplacement: shipReplacementInDb,
  deliverReplacement: deliverReplacementInDb,
} = require('../services/affiliateSupplierReturns');
const {
  getOffboardingChecklist: getOffboardingChecklistFromDb,
  getClosureReceipt: getClosureReceiptFromDb,
  closeProgram: closeProgramInDb,
} = require('../services/affiliateProgramOffboarding');

// G15-N3/N4: the affiliate admin queues (correction requests,
// statement disputes, supplier-order escalations) list for
// view_financials but resolve only for super_admin /
// manage_financials (routes/affiliatePayouts.js grant split). Intake
// and escalation notices go to the resolvers, never to a grant that
// cannot act on the queue (the escalation notice previously went to
// manage_operations, and correction/dispute intake notified nobody).
// Best-effort after the row commits: a notify failure is logged and
// never fails the intake that already succeeded.
async function notifyAffiliateQueueResolvers({ type, title, body, data, idempotencyKeyPrefix, logLabel }) {
  try {
    // Grant predicate in SQL (D-1952 fan-out helper): per-admin grant
    // lookups over every admin row made intake hang as the admin
    // table grew. The helper pages internally and returns ALL
    // eligible resolvers (no oldest-100 starvation); sends go out in
    // bounded-concurrency chunks.
    const eligibleAdmins = await listAdminsWithGlobalGrant('manage_financials', { runner: pool });
    if (eligibleAdmins.truncated) {
      logger.warn('Affiliate queue resolver fan-out truncated at safety ceiling', { logLabel });
    }
    for (let i = 0; i < eligibleAdmins.length; i += 20) {
      await Promise.allSettled(eligibleAdmins.slice(i, i + 20).map((admin) => sendNotification({
        userId: admin.id,
        type,
        title,
        body,
        data,
        action_url: '/admin/super/affiliate-queues',
        idempotencyKey: `${idempotencyKeyPrefix}:admin:${admin.id}`,
      })));
    }
  } catch (err) {
    logger.warn(logLabel, { error: err.message });
  }
}

async function getAffiliateProgram(req, res) {
  try {
    const userId = req.user?.id;
    const { programId } = req.params;

    if (!userId) return sendError(res, 401, 'Unauthorized');

    const program = await pool.query(
      'SELECT * FROM affiliate_programs WHERE id = $1 AND helper_id = $2',
      [programId, userId]
    );

    if (!program.rows.length) return sendError(res, 404, 'Program not found');

    // Slice 6a (D-814): provisioning status and terms receipt ride the
    // program payload, derived from live facts.
    const facts = await getCallerFacts(pool, userId);
    res.json({
      success: true,
      data: attachReadiness(program.rows[0], facts)
    });
  } catch (error) {
    logger.error('Error fetching affiliate program', { error });
    sendError(res, 500, 'Failed to fetch program');
  }
}

async function getAffiliatePrograms(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');

    const programs = await pool.query(
      'SELECT * FROM affiliate_programs WHERE helper_id = $1 ORDER BY created_at DESC',
      [userId]
    );

    // Slice 6a (D-814): one facts read serves the whole list.
    const facts = await getCallerFacts(pool, userId);
    res.json({
      success: true,
      data: programs.rows.map((row) => attachReadiness(row, facts))
    });
  } catch (error) {
    logger.error('Error fetching affiliate programs', { error });
    sendError(res, 500, 'Failed to fetch programs');
  }
}

async function createAffiliateProgram(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');

    const { program_type, affiliate_id, termsAccepted, termsVersion } = req.body;

    if (!program_type) return sendValidationError(res, { program_type: 'Required' });
    // G15-A2 + G15-A19 (D-899): only the types the nightly batch can
    // pay are enrollable. Anything else is refused at enrollment
    // instead of becoming a dead program that shows Ready and never
    // earns. The allowlist is the payable set, not the old four-type
    // UI list.
    if (!PAYABLE_PROGRAM_TYPES.has(String(program_type))) {
      return sendError(res, 400, 'Program type is not payable through the commission batch; only custom and home_depot are offered', 'program_type_not_payable');
    }
    // G15-A1 (D-898): the enrollee never sets their own rate. A
    // client-supplied commission_rate is ignored entirely — the rate
    // comes from the admin-configured per-type table, and enrollment
    // for a type with no configured rate fails closed until an admin
    // sets one. No rate is ever invented here.
    const rateRow = await pool.query(
      'SELECT commission_rate FROM affiliate_program_rate_configs WHERE program_type = $1',
      [program_type]
    );
    if (!rateRow.rows.length || rateRow.rows[0].commission_rate == null) {
      return sendError(res, 400, 'No commission rate is configured for this program type yet; ask an admin to set one', 'commission_rate_not_configured');
    }
    const commission_rate = rateRow.rows[0].commission_rate;

    // Slice 6a (D-812/D-815): enrollment requires accepting the current
    // program terms; the receipt is stamped in the same insert.
    if (termsAccepted !== true) {
      return sendValidationError(res, { terms_accepted: 'Program terms must be accepted' });
    }
    if (termsVersion !== PARTNER_PROGRAM_TERMS_VERSION) {
      return sendValidationError(res, { terms_version: 'Program terms version is out of date' });
    }

    // Check if program already exists
    const existing = await pool.query(
      'SELECT * FROM affiliate_programs WHERE helper_id = $1 AND program_type = $2',
      [userId, program_type]
    );

    if (existing.rows.length) {
      // G15-B10 (D-923): a closed row is not "already exists" — the
      // closure is irreversible by design (D-882), so name the closed
      // status and point at /affiliate, where the closure receipt and
      // the retained statements live.
      if (existing.rows[0].status === 'closed') {
        return sendError(res, 409, 'This program is closed. Your closure receipt and statements are kept on the affiliate dashboard at /affiliate.', 'program_closed');
      }
      return sendError(res, 400, 'Program already exists for this type');
    }

    const program = await pool.query(
      `INSERT INTO affiliate_programs
       (helper_id, program_type, affiliate_id, commission_rate, status, terms_accepted_at, terms_version)
       VALUES ($1, $2, $3, $4, $5, NOW(), $6)
       RETURNING *`,
      [userId, program_type, affiliate_id || null, commission_rate, 'active', PARTNER_PROGRAM_TERMS_VERSION]
    );

    logger.info('Affiliate program created', { programId: program.rows[0].id, program_type });

    // G-2/G-23: creating a program completes the partner handoff for a
    // helper-holder (the owning page is /affiliate).
    try {
      const signupIntent = require('../services/access/signupIntent');
      await signupIntent.consumeIntent(userId, 'join_partner');
    } catch (_consumeErr) { /* consumption never fails the create */ }

    const facts = await getCallerFacts(pool, userId);
    res.json({
      success: true,
      data: attachReadiness(program.rows[0], facts)
    });
  } catch (error) {
    // G15-N5: a concurrent enroll lost the race to the
    // UNIQUE (helper_id, program_type) index. The program exists, so
    // answer 409 instead of 500ing (G15-A10 precedent).
    if (error?.code === '23505') {
      return sendError(res, 409, 'Program already exists for this type');
    }
    logger.error('Error creating affiliate program', { error });
    sendError(res, 500, 'Failed to create program');
  }
}

// Slice 6a (D-813): pre-enrollment eligibility evaluation. Read-only:
// the caller steps are the same predicates the payout path enforces, and
// the affiliate-ID / terms requirements are reported, not evaluated, since
// both are supplied at enrollment.
async function getEligibility(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');

    const programType =
      typeof req.query?.program_type === 'string' ? req.query.program_type : null;
    const facts = await getCallerFacts(pool, userId);
    // G15-A1 (D-898): the eligibility read shows the rate the enrollee
    // would actually get, so the create form never invents one. Null
    // means no rate is configured and enrollment will refuse.
    let commissionRate = null;
    if (programType && PAYABLE_PROGRAM_TYPES.has(programType)) {
      const { rows: [rateRow] } = await pool.query(
        'SELECT commission_rate FROM affiliate_program_rate_configs WHERE program_type = $1',
        [programType]
      );
      commissionRate = rateRow ? rateRow.commission_rate : null;
    }
    res.json({
      success: true,
      data: {
        program_type: programType,
        ...evaluateEligibility({ programType, facts, commissionRate }),
      },
    });
  } catch (error) {
    logger.error('Error evaluating affiliate eligibility', { error });
    sendError(res, 500, 'Failed to evaluate program eligibility');
  }
}

// Slice 6a (D-815): accept (or re-accept a newer version of) the program
// terms for an existing program. Same-version re-accept is a no-op 200
// that keeps the original receipt timestamp.
async function acceptTerms(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');

    const { programId } = req.params;
    const { accepted, version } = req.body || {};
    if (accepted !== true) {
      return sendValidationError(res, { accepted: 'Program terms must be accepted' });
    }
    if (version !== PARTNER_PROGRAM_TERMS_VERSION) {
      return sendValidationError(res, { version: 'Program terms version is out of date' });
    }

    const program = await pool.query(
      'SELECT * FROM affiliate_programs WHERE id = $1 AND helper_id = $2',
      [programId, userId]
    );
    if (!program.rows.length) return sendError(res, 404, 'Program not found');

    const updated = await pool.query(
      `UPDATE affiliate_programs
          SET terms_accepted_at = CASE
                WHEN terms_version = $1 AND terms_accepted_at IS NOT NULL THEN terms_accepted_at
                ELSE NOW()
              END,
              terms_version = $1,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $2 AND helper_id = $3
        RETURNING *`,
      [PARTNER_PROGRAM_TERMS_VERSION, programId, userId]
    );

    const facts = await getCallerFacts(pool, userId);
    res.json({
      success: true,
      data: attachReadiness(updated.rows[0], facts)
    });
  } catch (error) {
    logger.error('Error accepting affiliate program terms', { error });
    sendError(res, 500, 'Failed to accept program terms');
  }
}

// Slice 6a (D-816): set the external affiliate ID on an existing program
// so the checklist step is actionable after enrollment, not only at it.
async function setAffiliateId(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');

    const { programId } = req.params;
    const { affiliateId } = req.body || {};
    if (typeof affiliateId !== 'string' || !affiliateId.trim() || affiliateId.trim().length > 255) {
      return sendValidationError(res, { affiliateId: 'A valid affiliate ID is required' });
    }

    const program = await pool.query(
      'SELECT * FROM affiliate_programs WHERE id = $1 AND helper_id = $2',
      [programId, userId]
    );
    if (!program.rows.length) return sendError(res, 404, 'Program not found');

    const updated = await pool.query(
      `UPDATE affiliate_programs
          SET affiliate_id = $1, updated_at = CURRENT_TIMESTAMP
        WHERE id = $2 AND helper_id = $3
        RETURNING *`,
      [affiliateId.trim(), programId, userId]
    );

    const facts = await getCallerFacts(pool, userId);
    res.json({
      success: true,
      data: attachReadiness(updated.rows[0], facts)
    });
  } catch (error) {
    logger.error('Error setting affiliate program ID', { error });
    sendError(res, 500, 'Failed to set affiliate ID');
  }
}

// ── Commission rates (G15-A1, D-898) ─────────────────────────────────
// The enrollee never sets their own rate: the rate comes from the
// admin-configured per-type table. These are the admin legs — list,
// set per type, and set a single program's stored rate (the override
// an admin needs for an existing program, including a program flagged
// commission_rate_missing_at). Every write is audit-logged. The rate
// validator is the batch's own rule (affiliateCommissionBatch.js):
// a non-negative percent with at most two decimals, 0 to 100.
function isValidCommissionRate(value) {
  const text = String(value ?? '').trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return false;
  const numeric = Number(text);
  return Number.isFinite(numeric) && numeric >= 0 && numeric <= 100;
}

async function listRateConfigs(req, res) {
  try {
    const { rows } = await pool.query(
      'SELECT program_type, commission_rate, set_by, updated_at FROM affiliate_program_rate_configs ORDER BY program_type ASC'
    );
    const configured = new Map(rows.map((r) => [r.program_type, r]));
    res.json({
      success: true,
      data: [...PAYABLE_PROGRAM_TYPES].sort().map((programType) => {
        const row = configured.get(programType);
        return {
          program_type: programType,
          commission_rate: row ? row.commission_rate : null,
          set_by: row ? row.set_by : null,
          updated_at: row ? row.updated_at : null,
        };
      }),
    });
  } catch (error) {
    logger.error('Error listing affiliate rate configs', { error });
    sendError(res, 500, 'Failed to list rate configs');
  }
}

async function setRateConfig(req, res) {
  try {
    const adminId = req.user?.id;
    if (!adminId) return sendError(res, 401, 'Unauthorized');
    const { programType } = req.params;
    const { commission_rate } = req.body || {};
    if (!PAYABLE_PROGRAM_TYPES.has(String(programType))) {
      return sendValidationError(res, { program_type: 'Program type must be custom or home_depot' });
    }
    if (!isValidCommissionRate(commission_rate)) {
      return sendValidationError(res, { commission_rate: 'Rate must be a percent between 0 and 100 with at most two decimals' });
    }
    const { rows: [before] } = await pool.query(
      'SELECT commission_rate FROM affiliate_program_rate_configs WHERE program_type = $1',
      [programType]
    );
    const { rows: [row] } = await pool.query(
      `INSERT INTO affiliate_program_rate_configs (program_type, commission_rate, set_by, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (program_type) DO UPDATE
         SET commission_rate = EXCLUDED.commission_rate, set_by = EXCLUDED.set_by, updated_at = NOW()
       RETURNING *`,
      [programType, String(commission_rate).trim(), adminId]
    );
    await logAdminAction({
      adminId,
      action: 'affiliate_commission_rate_set',
      targetType: 'affiliate_program_rate_config',
      targetKey: programType,
      description: `Commission rate for ${programType} set to ${commission_rate}%`,
      before: { commission_rate: before ? before.commission_rate : null },
      after: { commission_rate: row.commission_rate },
      req,
    });
    res.json({ success: true, data: row });
  } catch (error) {
    logger.error('Error setting affiliate rate config', { error });
    sendError(res, 500, 'Failed to set rate config');
  }
}

async function setProgramRate(req, res) {
  try {
    const adminId = req.user?.id;
    if (!adminId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const { commission_rate } = req.body || {};
    if (!isValidCommissionRate(commission_rate)) {
      return sendValidationError(res, { commission_rate: 'Rate must be a percent between 0 and 100 with at most two decimals' });
    }
    const { rows: [program] } = await pool.query(
      'SELECT * FROM affiliate_programs WHERE id = $1',
      [programId]
    );
    if (!program) return sendError(res, 404, 'Program not found');
    const { rows: [updated] } = await pool.query(
      `UPDATE affiliate_programs
          SET commission_rate = $1, commission_rate_missing_at = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = $2
        RETURNING *`,
      [String(commission_rate).trim(), programId]
    );
    await logAdminAction({
      adminId,
      action: 'affiliate_program_rate_set',
      targetType: 'affiliate_program',
      targetBigint: program.id,
      description: `Commission rate for program ${program.id} (${program.program_type}) set to ${commission_rate}%`,
      before: { commission_rate: program.commission_rate },
      after: { commission_rate: updated.commission_rate },
      req,
    });
    res.json({ success: true, data: updated });
  } catch (error) {
    logger.error('Error setting affiliate program rate', { error });
    sendError(res, 500, 'Failed to set program rate');
  }
}

// ── Offboarding (Group 15 Slice 7b, D-878..D-882) ─────────────────────
// 796: the offboarding checklist derives live on read. 800: the close
// is an explicit, confirmed action. The write guard below is what
// makes the retained view (799) read-only: every owner write under
// /:programId passes through it, while reads and the admin backstop
// legs (which live outside /:programId) are untouched.
async function rejectClosedProgramWrites(req, res, next) {
  try {
    if (!['POST', 'PATCH', 'DELETE', 'PUT'].includes(req.method)) return next();
    // The close itself is the transition into 'closed', not a write
    // on a closed program. originalUrl carries the query string, so
    // strip it before the suffix check: POST /:programId/close?x=1
    // is still the close, and must not 409 against its own program.
    // G15-A13 (D-914): the guard fails closed — a guard error answers
    // 503 instead of letting the write proceed unverified.
    const path = String(req.originalUrl || '').split('?')[0];
    if (req.method === 'POST' && path.endsWith('/close')) return next();
    const userId = req.user?.id;
    if (!userId) return next();
    const { programId } = req.params || {};
    if (!programId) return next();
    const program = await loadOwnedProgram(programId, userId);
    // Unknown or stranger program: leave the 404 to the handler, so
    // the guard never leaks existence.
    if (!program || program.status !== 'closed') return next();
    return sendError(res, 409, 'This program is closed');
  } catch (error) {
    logger.error('Error checking closed program guard', { error });
    return sendError(res, 503, 'Could not verify the program status; try again');
  }
}

async function getOffboardingChecklist(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    if (program.status === 'closed') {
      const closure = await getClosureReceiptFromDb(pool, program.id);
      return res.json({
        success: true,
        data: {
          programId: Number(program.id),
          status: 'closed',
          generatedAt: closure ? closure.closedAt : null,
          summary: { total: (closure?.openItems || []).length, openAttention: 0, open: 0 },
          canClose: false,
          acknowledgementRequired: false,
          checks: closure ? closure.openItems : [],
          closure,
        },
      });
    }
    const checklist = await getOffboardingChecklistFromDb(pool, program);
    res.json({
      success: true,
      data: { ...checklist, closure: null },
    });
  } catch (error) {
    logger.error('Error fetching offboarding checklist', { error });
    sendError(res, 500, 'Failed to fetch offboarding checklist');
  }
}

async function closeAffiliateProgram(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const { reason, acknowledgeOpenItems } = req.body || {};
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const closed = await closeProgramInDb(pool, {
      program,
      userId,
      reason,
      acknowledgeOpenItems,
    });
    const facts = await getCallerFacts(pool, userId);
    res.json({
      success: true,
      data: {
        program: attachReadiness(closed.program, facts),
        closure: closed.closure,
        checklist: closed.checklist,
        retiredLinkCount: closed.retiredLinkCount,
        handoffCount: closed.handoffCount,
      },
    });
    // Slice 7b (800, D-882): the partner hears the closure now, after
    // commit, through the closure notice. A notify failure is logged
    // (and incidented) and never fails the close, which already
    // committed. The idempotency key names the program: one closure
    // per program, so a re-send can never double-notify.
    try {
      const result = await sendNotification({
        userId,
        type: 'affiliate_program_closed',
        data: { program_id: programId },
        action_url: '/affiliate',
        idempotencyKey: `affiliate-program-closed:${programId}`,
      });
      if (result && result.success !== true) {
        logger.warn('Failed to notify partner of program closure', { programId, error: result.error || 'send_failed' });
        try {
          await require('../services/incidentStore').recordIncident({
            type: 'affiliate_program_closure_notice_failed',
            severity: 'medium',
            message: `Affiliate program ${programId} closure notice failed`,
            dedupeKey: `affiliate-program-closure-notify:${programId}`,
            details: { programId, error: result.error || 'send_failed' },
          });
        } catch (incidentError) {
          logger.warn('Affiliate program closure notice incident failed', { programId, error: incidentError.message });
        }
      }
    } catch (err) {
      logger.warn('Failed to notify partner of program closure', { programId, error: err.message });
    }
  } catch (error) {
    if (error?.code === 'open_items_require_acknowledgement') {
      return res.status(400).json({
        success: false,
        error: error.message,
        code: error.code,
        data: { checklist: error.checklist },
      });
    }
    returnServiceError(res, error, 'Error closing affiliate program', 'Failed to close program');
  }
}

// ── Referral links (Group 15 Slice 6b, D-817..D-822) ────────────────────
// Managed per-program links: one row per link, labelled by campaign
// (757), archived rather than deleted (759). Managed links are the only
// affiliate links that attribute, via /join?ref=<owner code>&aff=<code>;
// the legacy derived marketplace link was deleted in D-2471.
async function loadOwnedProgram(programId, userId) {
  const { rows } = await pool.query(
    'SELECT * FROM affiliate_programs WHERE id = $1 AND helper_id = $2',
    [programId, userId]
  );
  return rows[0] || null;
}

async function loadOwnedLink(linkId, programId, userId) {
  const program = await loadOwnedProgram(programId, userId);
  if (!program) return { program: null, link: null };
  const { rows } = await pool.query(
    `SELECT * FROM affiliate_referral_links
      WHERE id = $1 AND affiliate_program_id = $2`,
    [linkId, programId]
  );
  return { program, link: rows[0] || null };
}

async function ownerReferralCode(userId) {
  const { rows } = await pool.query(
    'SELECT referral_code FROM users WHERE id = $1',
    [userId]
  );
  return rows[0]?.referral_code || null;
}

// G15-A15 (D-916): the owner lists share the statements list's page
// shape — default 50, max 200 — so no list ever returns a whole history
// in one response.
function parseOwnerListPage(query) {
  const limit = Math.min(Math.max(parseInt(query?.limit ?? 50, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(query?.offset ?? 0, 10) || 0, 0);
  return { limit, offset };
}

async function listReferralLinks(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const includeArchived = req.query?.includeArchived === '1' || req.query?.includeArchived === 'true';
    const { limit, offset } = parseOwnerListPage(req.query);
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { rows } = await pool.query(
      `SELECT * FROM affiliate_referral_links
        WHERE affiliate_program_id = $1
          AND ($2 OR status = 'active')
        ORDER BY created_at DESC
        LIMIT $3 OFFSET $4`,
      [programId, includeArchived, limit, offset]
    );
    const referralCode = await ownerReferralCode(userId);
    res.json({
      success: true,
      data: rows.map((row) => serializeReferralLink(row, { referralCode })),
    });
  } catch (error) {
    logger.error('Error listing affiliate referral links', { error });
    sendError(res, 500, 'Failed to list referral links');
  }
}

async function createReferralLink(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const { label } = req.body || {};
    if (!isValidReferralLinkLabel(label)) {
      return sendValidationError(res, { label: 'A campaign label of 1-80 characters is required' });
    }
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const trimmedLabel = label.trim();
    const existing = await pool.query(
      `SELECT id FROM affiliate_referral_links
        WHERE affiliate_program_id = $1 AND label = $2`,
      [programId, trimmedLabel]
    );
    if (existing.rows.length) {
      return sendError(res, 409, 'A referral link with this label already exists for this program');
    }
    // Retry on the (vanishingly unlikely) code collision; the UNIQUE
    // constraint is the backstop.
    let inserted = null;
    for (let attempt = 0; attempt < 5 && !inserted; attempt += 1) {
      try {
        const { rows } = await pool.query(
          `INSERT INTO affiliate_referral_links
               (affiliate_program_id, owner_id, code, label, status)
             VALUES ($1, $2, $3, $4, 'active')
             RETURNING *`,
          [programId, userId, generateReferralLinkCode(), trimmedLabel]
        );
        inserted = rows[0];
      } catch (err) {
        // G15-N5: only a code collision is worth a retry with a fresh
        // code. A label race (UNIQUE affiliate_program_id + label)
        // will collide on every attempt, so it goes straight to the
        // 409 below instead of burning the retries into a 500.
        const isLabelRace = typeof err?.constraint === 'string'
          && err.constraint.includes('label');
        if (err?.code !== '23505' || isLabelRace || attempt === 4) throw err;
      }
    }
    const referralCode = await ownerReferralCode(userId);
    res.status(201).json({
      success: true,
      data: serializeReferralLink(inserted, { referralCode }),
    });
  } catch (error) {
    // G15-N5: a concurrent create with the same label lost the race
    // to the UNIQUE (affiliate_program_id, label) index; answer the
    // 409 the pre-check returns instead of 500ing (G15-A10 precedent).
    if (error?.code === '23505') {
      return sendError(res, 409, 'A referral link with this label already exists for this program');
    }
    logger.error('Error creating affiliate referral link', { error });
    sendError(res, 500, 'Failed to create referral link');
  }
}

async function renameReferralLink(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, linkId } = req.params;
    const { label } = req.body || {};
    if (!isValidReferralLinkLabel(label)) {
      return sendValidationError(res, { label: 'A campaign label of 1-80 characters is required' });
    }
    const { program, link } = await loadOwnedLink(linkId, programId, userId);
    if (!program || !link) return sendError(res, 404, 'Referral link not found');
    const trimmedLabel = label.trim();
    const clash = await pool.query(
      `SELECT id FROM affiliate_referral_links
        WHERE affiliate_program_id = $1 AND label = $2 AND id <> $3`,
      [programId, trimmedLabel, linkId]
    );
    if (clash.rows.length) {
      return sendError(res, 409, 'A referral link with this label already exists for this program');
    }
    const { rows } = await pool.query(
      `UPDATE affiliate_referral_links
          SET label = $1, updated_at = CURRENT_TIMESTAMP
        WHERE id = $2 RETURNING *`,
      [trimmedLabel, linkId]
    );
    const referralCode = await ownerReferralCode(userId);
    res.json({ success: true, data: serializeReferralLink(rows[0], { referralCode }) });
  } catch (error) {
    // G15-N5: a concurrent rename/create took the label first and
    // this update lost the race to the UNIQUE (affiliate_program_id,
    // label) index; answer the 409 the pre-check returns instead of
    // 500ing (G15-A10 precedent).
    if (error?.code === '23505') {
      return sendError(res, 409, 'A referral link with this label already exists for this program');
    }
    logger.error('Error renaming affiliate referral link', { error });
    sendError(res, 500, 'Failed to rename referral link');
  }
}

async function archiveReferralLink(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, linkId } = req.params;
    const { program, link } = await loadOwnedLink(linkId, programId, userId);
    if (!program || !link) return sendError(res, 404, 'Referral link not found');
    if (link.status === 'archived') {
      const referralCode = await ownerReferralCode(userId);
      return res.json({ success: true, data: serializeReferralLink(link, { referralCode }) });
    }
    const { rows } = await pool.query(
      `UPDATE affiliate_referral_links
          SET status = 'archived', archived_at = NOW(), updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 RETURNING *`,
      [linkId]
    );
    const referralCode = await ownerReferralCode(userId);
    res.json({ success: true, data: serializeReferralLink(rows[0], { referralCode }) });
  } catch (error) {
    logger.error('Error archiving affiliate referral link', { error });
    sendError(res, 500, 'Failed to archive referral link');
  }
}

async function restoreReferralLink(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, linkId } = req.params;
    const { program, link } = await loadOwnedLink(linkId, programId, userId);
    if (!program || !link) return sendError(res, 404, 'Referral link not found');
    if (link.status === 'active') {
      const referralCode = await ownerReferralCode(userId);
      return res.json({ success: true, data: serializeReferralLink(link, { referralCode }) });
    }
    const { rows } = await pool.query(
      `UPDATE affiliate_referral_links
          SET status = 'active', archived_at = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 RETURNING *`,
      [linkId]
    );
    const referralCode = await ownerReferralCode(userId);
    res.json({ success: true, data: serializeReferralLink(rows[0], { referralCode }) });
  } catch (error) {
    logger.error('Error restoring affiliate referral link', { error });
    sendError(res, 500, 'Failed to restore referral link');
  }
}

// Owner attribution preview (758): what this link attributes, right now.
// Display-only: the counts come from stored attribution rows, and the
// payable state is the live provisioning derivation (D-814), so the
// preview can never promise a commission the payout path would refuse.
async function previewReferralLink(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, linkId } = req.params;
    const { program, link } = await loadOwnedLink(linkId, programId, userId);
    if (!program || !link) return sendError(res, 404, 'Referral link not found');
    const facts = await getCallerFacts(pool, userId);
    const withReadiness = attachReadiness(program, facts);
    const referralCode = await ownerReferralCode(userId);
    const counts = await countLinkAttributions(pool, link.id);
    const { rows: [referrer] } = await pool.query(
      'SELECT first_name FROM users WHERE id = $1',
      [userId]
    );
    res.json({
      success: true,
      data: {
        link: serializeReferralLink(link, { referralCode }),
        program: {
          id: program.id,
          programType: program.program_type,
          commissionRate: program.commission_rate,
          status: program.status,
          termsReceipt: withReadiness.termsReceipt,
          provisioningStatus: withReadiness.provisioning.status,
        },
        referrerFirstName: referrer?.first_name || null,
        // A link attributes only while it is active, its program is
        // active, and the program is provisioned; otherwise the preview
        // says so instead of promising attribution.
        attributes: link.status === 'active'
          && program.status === 'active'
          && withReadiness.provisioning.status === 'ready',
        attributions: counts,
      },
    });
  } catch (error) {
    logger.error('Error previewing affiliate referral link', { error });
    sendError(res, 500, 'Failed to preview referral link');
  }
}

// Public attribution preview (758/760): what a visitor arriving through
// a referral link sees on the join page. Minimal fields only — referrer
// first name, program type, commission rate, terms version — and an
// unknown or archived code answers the same 404 as a missing one, so
// codes cannot be probed for ownership or existence.
async function previewReferralLinkPublic(req, res) {
  try {
    const code = typeof req.query?.code === 'string' ? req.query.code : '';
    if (!isValidReferralLinkCode(code)) return sendError(res, 404, 'Referral link not found');
    const link = await resolveReferralLink(pool, { code });
    if (!link) return sendError(res, 404, 'Referral link not found');
    const { rows: [referrer] } = await pool.query(
      'SELECT first_name, referral_code FROM users WHERE id = $1',
      [link.helper_id]
    );
    res.json({
      success: true,
      data: {
        referrerFirstName: referrer?.first_name || null,
        programType: link.program_type,
        commissionRate: link.commission_rate,
        termsVersion: link.terms_version || null,
        url: buildReferralLinkUrl({ referralCode: referrer?.referral_code || '', linkCode: link.code }),
      },
    });
  } catch (error) {
    logger.error('Error previewing public affiliate referral link', { error });
    sendError(res, 500, 'Failed to preview referral link');
  }
}

// ── Referral outcomes (Group 15 Slice 6c, D-823..D-824) ───────────────
// Owner attribution list (762) and per-link outcomes (761). Pending
// rows carry their age and never read as paid or payable; a confirmed
// row carries the referred helper's first commission (the conversion
// event), and "earned" is commissions earned BY the referred helper,
// never money owed to the owner.
const REFERRAL_ATTRIBUTION_STATUSES = ['pending', 'confirmed', 'reversed'];

async function listReferralAttributions(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const { status, linkId } = req.query || {};
    if (status && !REFERRAL_ATTRIBUTION_STATUSES.includes(status)) {
      return sendValidationError(res, { status: 'Status must be pending, confirmed, or reversed' });
    }
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    if (linkId) {
      const { rows: [link] } = await pool.query(
        `SELECT id FROM affiliate_referral_links
          WHERE id = $1 AND affiliate_program_id = $2`,
        [linkId, programId]
      );
      if (!link) return sendError(res, 404, 'Referral link not found');
    }
    const { limit, offset } = parseOwnerListPage(req.query);
    res.json({
      success: true,
      data: await listReferralAttributionsFromDb(pool, {
        programId,
        linkId: linkId || null,
        status: status || null,
        limit,
        offset,
      }),
    });
  } catch (error) {
    logger.error('Error listing affiliate referral attributions', { error });
    sendError(res, 500, 'Failed to list referral attributions');
  }
}

async function getReferralLinkOutcomes(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, linkId } = req.params;
    const { program, link } = await loadOwnedLink(linkId, programId, userId);
    if (!program || !link) return sendError(res, 404, 'Referral link not found');
    const referralCode = await ownerReferralCode(userId);
    const attributions = await listReferralAttributionsFromDb(pool, { programId, linkId });
    const counts = await countLinkAttributions(pool, link.id);
    const performance = await referralPerformance(pool, programId);
    const linkPerformance = performance.links.find((row) => String(row.linkId) === String(link.id))
      || { signups: 0, pending: 0, confirmed: 0, reversed: 0, earnedCents: 0 };
    res.json({
      success: true,
      data: {
        link: serializeReferralLink(link, { referralCode }),
        attributions,
        counts,
        earnedCents: linkPerformance.earnedCents,
      },
    });
  } catch (error) {
    logger.error('Error fetching affiliate referral link outcomes', { error });
    sendError(res, 500, 'Failed to fetch referral outcomes');
  }
}

// ── Referral correction + reversal (Group 15 Slice 6c, D-825..D-826) ──
// A correction request never silently rewrites history: the original
// attribution row stays until an admin decides, and the request row
// records the previous link, the action, the reason, and the decision.
// A reversal is a status with a stored reason, idempotent, and audited
// on the attribution row itself plus (for admin decisions) the admin
// audit log. Reversed attributions never count toward outcomes or
// commissions: the summary only sums confirmed rows.
const CORRECTION_ACTIONS = ['reverse', 'reassign'];
const CORRECTION_STATUSES = ['pending', 'approved', 'declined', 'withdrawn'];

function isValidCorrectionReason(value) {
  return typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= 500;
}

function isValidDecisionNote(value) {
  return value == null || (typeof value === 'string' && value.trim().length <= 500);
}

function serializeCorrectionRequest(row) {
  return {
    id: row.id,
    attributionId: row.attribution_id,
    affiliateProgramId: row.affiliate_program_id,
    requestedBy: row.requested_by,
    requestedAction: row.requested_action,
    targetLinkId: row.target_link_id || null,
    previousLinkId: row.previous_link_id,
    reason: row.reason,
    status: row.status,
    decidedBy: row.decided_by || null,
    decidedAt: row.decided_at || null,
    decisionNote: row.decision_note || null,
    referredUserId: row.referred_user_id || null,
    referredFirstName: row.referred_first_name || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadOwnedAttribution(attributionId, programId, userId) {
  const program = await loadOwnedProgram(programId, userId);
  if (!program) return { program: null, attribution: null };
  const { rows } = await pool.query(
    `SELECT * FROM affiliate_referral_attributions
      WHERE id = $1 AND affiliate_program_id = $2`,
    [attributionId, programId]
  );
  return { program, attribution: rows[0] || null };
}

async function reverseReferralAttribution(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, attributionId } = req.params;
    const { reason } = req.body || {};
    if (!isValidCorrectionReason(reason)) {
      return sendValidationError(res, { reason: 'A reversal reason of 1-500 characters is required' });
    }
    const { program, attribution } = await loadOwnedAttribution(attributionId, programId, userId);
    if (!program || !attribution) return sendError(res, 404, 'Referral attribution not found');
    // Idempotent: reversing an already-reversed row returns its current
    // state instead of erroring, so a retried request is safe.
    if (attribution.status === 'reversed') {
      const { rows: [named] } = await pool.query(
        `SELECT a.*, u.first_name AS referred_first_name,
                fc.commission_cents AS first_commission_cents
           FROM affiliate_referral_attributions a
           JOIN users u ON u.id = a.referred_user_id
           LEFT JOIN affiliate_commissions fc ON fc.id = a.first_commission_id
          WHERE a.id = $1`,
        [attribution.id]
      );
      return res.json({ success: true, data: serializeReferralAttribution(named) });
    }
    const { rows: [updated] } = await pool.query(
      `UPDATE affiliate_referral_attributions
          SET status = 'reversed', reversed_at = NOW(),
              reversal_reason = $1, reversed_by = $2
        WHERE id = $3
        RETURNING *`,
      [reason.trim(), userId, attribution.id]
    );
    const { rows: [named] } = await pool.query(
      `SELECT a.*, u.first_name AS referred_first_name,
              fc.commission_cents AS first_commission_cents
         FROM affiliate_referral_attributions a
         JOIN users u ON u.id = a.referred_user_id
         LEFT JOIN affiliate_commissions fc ON fc.id = a.first_commission_id
        WHERE a.id = $1`,
      [updated.id]
    );
    res.json({ success: true, data: serializeReferralAttribution(named) });
  } catch (error) {
    logger.error('Error reversing affiliate referral attribution', { error });
    sendError(res, 500, 'Failed to reverse referral attribution');
  }
}

async function createCorrectionRequest(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, attributionId } = req.params;
    const { requestedAction, targetLinkId, reason } = req.body || {};
    if (!CORRECTION_ACTIONS.includes(requestedAction)) {
      return sendValidationError(res, { requestedAction: 'Requested action must be reverse or reassign' });
    }
    if (!isValidCorrectionReason(reason)) {
      return sendValidationError(res, { reason: 'A correction reason of 1-500 characters is required' });
    }
    const { program, attribution } = await loadOwnedAttribution(attributionId, programId, userId);
    if (!program || !attribution) return sendError(res, 404, 'Referral attribution not found');
    let targetLink = null;
    if (requestedAction === 'reassign') {
      if (!targetLinkId) {
        return sendValidationError(res, { targetLinkId: 'A target link is required to reassign an attribution' });
      }
      const { rows } = await pool.query(
        `SELECT * FROM affiliate_referral_links
          WHERE id = $1 AND affiliate_program_id = $2`,
        [targetLinkId, programId]
      );
      targetLink = rows[0] || null;
      if (!targetLink) return sendError(res, 404, 'Target referral link not found');
      if (String(targetLink.id) === String(attribution.referral_link_id)) {
        return sendValidationError(res, { targetLinkId: 'The target link is already the attribution’s link' });
      }
    } else if (targetLinkId) {
      return sendValidationError(res, { targetLinkId: 'A reverse request takes no target link' });
    }
    // One open request per attribution: a second request while one is
    // pending would queue two decisions over the same row.
    const { rows: [open] } = await pool.query(
      `SELECT id FROM affiliate_referral_correction_requests
        WHERE attribution_id = $1 AND status = 'pending'`,
      [attribution.id]
    );
    if (open) return sendError(res, 409, 'A correction request is already open for this attribution');
    const { rows: [inserted] } = await pool.query(
      `INSERT INTO affiliate_referral_correction_requests
           (attribution_id, affiliate_program_id, requested_by, requested_action,
            target_link_id, previous_link_id, reason, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
         RETURNING *`,
      [
        attribution.id, programId, userId, requestedAction,
        targetLink ? targetLink.id : null,
        attribution.referral_link_id, reason.trim(),
      ]
    );
    res.status(201).json({ success: true, data: serializeCorrectionRequest(inserted) });
    // G15-N4: intake notified no admin, so a request could sit pending
    // unseen. Notify the resolvers after commit; failure never fails
    // the intake.
    await notifyAffiliateQueueResolvers({
      type: 'affiliate_correction_request_created',
      title: 'Correction request needs review',
      body: 'A partner filed a referral correction request. Open the affiliate queues to review it.',
      data: {
        correction_request_id: inserted.id,
        attribution_id: attribution.id,
        affiliate_program_id: programId,
        requested_action: requestedAction,
      },
      idempotencyKeyPrefix: `affiliate-correction-created:${inserted.id}`,
      logLabel: 'Failed to notify admins of correction request intake',
    });
  } catch (error) {
    // G15-A10 (D-911): a concurrent first create lost the race to the
    // partial unique index on open requests. The open row exists, so
    // answer the 409 the pre-check returns instead of 500ing.
    if (error?.code === '23505') {
      return sendError(res, 409, 'A correction request is already open for this attribution');
    }
    logger.error('Error creating affiliate referral correction request', { error });
    sendError(res, 500, 'Failed to create correction request');
  }
}

async function listCorrectionRequests(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const { status } = req.query || {};
    if (status && !CORRECTION_STATUSES.includes(status)) {
      return sendValidationError(res, { status: 'Status must be pending, approved, or declined' });
    }
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const params = [programId];
    let query = `
      SELECT r.*, a.referred_user_id, u.first_name AS referred_first_name
        FROM affiliate_referral_correction_requests r
        JOIN affiliate_referral_attributions a ON a.id = r.attribution_id
        JOIN users u ON u.id = a.referred_user_id
       WHERE r.affiliate_program_id = $1`;
    if (status) {
      params.push(status);
      query += ` AND r.status = $${params.length}`;
    }
    const { limit, offset } = parseOwnerListPage(req.query);
    query += ` ORDER BY r.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);
    const { rows } = await pool.query(query, params);
    res.json({ success: true, data: rows.map((row) => serializeCorrectionRequest(row)) });
  } catch (error) {
    logger.error('Error listing affiliate referral correction requests', { error });
    sendError(res, 500, 'Failed to list correction requests');
  }
}

async function listAdminCorrectionRequests(req, res) {
  try {
    const { status } = req.query || {};
    if (status && !CORRECTION_STATUSES.includes(status)) {
      return sendValidationError(res, { status: 'Status must be pending, approved, or declined' });
    }
    const params = [];
    let query = `
      SELECT r.*, a.referred_user_id, u.first_name AS referred_first_name
        FROM affiliate_referral_correction_requests r
        JOIN affiliate_referral_attributions a ON a.id = r.attribution_id
        JOIN users u ON u.id = a.referred_user_id
       WHERE 1 = 1`;
    if (status) {
      params.push(status);
      query += ` AND r.status = $${params.length}`;
    }
    query += ' ORDER BY r.created_at DESC LIMIT 200';
    const { rows } = await pool.query(query, params);
    res.json({ success: true, data: rows.map((row) => serializeCorrectionRequest(row)) });
  } catch (error) {
    logger.error('Error listing admin affiliate referral correction requests', { error });
    sendError(res, 500, 'Failed to list correction requests');
  }
}

async function decideCorrectionRequest(req, res) {
  const adminId = req.user?.id;
  if (!adminId) return sendError(res, 401, 'Unauthorized');
  const { requestId } = req.params;
  const { decision, note } = req.body || {};
  if (!['approved', 'declined'].includes(decision)) {
    return sendValidationError(res, { decision: 'Decision must be approved or declined' });
  }
  if (!isValidDecisionNote(note)) {
    return sendValidationError(res, { note: 'A decision note is at most 500 characters' });
  }
  try {
    const decided = await withTransaction(pool, async (client) => {
      const { rows: [request] } = await client.query(
        `SELECT * FROM affiliate_referral_correction_requests WHERE id = $1 FOR UPDATE`,
        [requestId]
      );
      if (!request) {
        const err = new Error('Correction request not found');
        err.statusCode = 404;
        throw err;
      }
      if (request.status !== 'pending') {
        const err = new Error('Correction request already decided');
        err.statusCode = 409;
        throw err;
      }
      const { rows: [attribution] } = await client.query(
        `SELECT * FROM affiliate_referral_attributions WHERE id = $1 FOR UPDATE`,
        [request.attribution_id]
      );
      if (!attribution) {
        const err = new Error('Referral attribution not found');
        err.statusCode = 404;
        throw err;
      }
      if (decision === 'approved') {
        if (request.requested_action === 'reverse') {
          // Already reversed is a no-op on the row: the request is still
          // approved, and the row keeps its original reversal record.
          if (attribution.status !== 'reversed') {
            await client.query(
              `UPDATE affiliate_referral_attributions
                  SET status = 'reversed', reversed_at = NOW(),
                      reversal_reason = $1, reversed_by = $2
                WHERE id = $3`,
              [
                `Correction #${request.id}: ${request.reason}`.slice(0, 500),
                adminId,
                attribution.id,
              ]
            );
          }
        } else {
          // Reassign: the referred user must not already have an
          // attribution on the target link, or the unique pair would
          // break. A conflict leaves the request pending for the admin
          // to decline or the owner to withdraw it (withdraw endpoint).
          const { rows: [clash] } = await client.query(
            `SELECT id FROM affiliate_referral_attributions
              WHERE referred_user_id = $1 AND referral_link_id = $2 AND id <> $3`,
            [attribution.referred_user_id, request.target_link_id, attribution.id]
          );
          if (clash) {
            const err = new Error('The referred user already has an attribution on the target link');
            err.statusCode = 409;
            throw err;
          }
          await client.query(
            `UPDATE affiliate_referral_attributions
                SET referral_link_id = $1
              WHERE id = $2`,
            [request.target_link_id, attribution.id]
          );
        }
      }
      const { rows: [updatedRequest] } = await client.query(
        `UPDATE affiliate_referral_correction_requests
            SET status = $1, decided_by = $2, decided_at = NOW(),
                decision_note = $3, updated_at = CURRENT_TIMESTAMP
          WHERE id = $4
          RETURNING *`,
        [decision, adminId, note ? note.trim() : null, request.id]
      );
      await logAdminAction({
        client,
        adminId,
        action: 'affiliate_referral_correction_decided',
        targetType: 'affiliate_referral_correction_request',
        targetBigint: request.id,
        description: `Referral correction request ${request.id} ${decision} (${request.requested_action})`,
        before: { status: 'pending', requestedAction: request.requested_action },
        after: { status: decision, note: note ? note.trim() : null },
        req,
        throwOnError: true,
      });
      return updatedRequest;
    }, 'affiliate_referral_correction_decide');
    const { rows: [named] } = await pool.query(
      `SELECT r.*, a.referred_user_id, u.first_name AS referred_first_name
         FROM affiliate_referral_correction_requests r
         JOIN affiliate_referral_attributions a ON a.id = r.attribution_id
         JOIN users u ON u.id = a.referred_user_id
        WHERE r.id = $1`,
      [decided.id]
    );
    res.json({ success: true, data: serializeCorrectionRequest(named) });
    // G15-A7 (D-904): the requester hears the decision after commit,
    // through the 6e decide-handler pattern; a notify failure is logged
    // (and incidented) and never fails the decision.
    if (decided.requested_by) {
      try {
        const result = await sendNotification({
          userId: decided.requested_by,
          type: 'affiliate_correction_request_decided',
          data: {
            request_id: decided.id,
            decision,
            params: { decision: decision === 'approved' ? 'approved' : 'denied' },
          },
          action_url: '/affiliate',
          idempotencyKey: `affiliate-correction-decided:${decided.id}`,
        });
        if (result && result.success !== true) {
          logger.warn('Failed to notify requester of correction decision', { requestId: decided.id, error: result.error || 'send_failed' });
          try {
            await require('../services/incidentStore').recordIncident({
              type: 'affiliate_correction_decision_notice_failed',
              severity: 'medium',
              message: `Correction request ${decided.id} decision notice failed`,
              dedupeKey: `affiliate-correction-decision-notify:${decided.id}`,
              details: { requestId: decided.id, error: result.error || 'send_failed' },
            });
          } catch (incidentError) {
            logger.warn('Correction decision notice incident failed', { requestId: decided.id, error: incidentError.message });
          }
        }
      } catch (err) {
        logger.warn('Failed to notify requester of correction decision', { requestId: decided.id, error: err.message });
      }
    }
  } catch (error) {
    if (error?.statusCode === 404) return sendError(res, 404, error.message);
    if (error?.statusCode === 409) return sendError(res, 409, error.message);
    logger.error('Error deciding affiliate referral correction request', { error });
    sendError(res, 500, 'Failed to decide correction request');
  }
}

// G15-A11 (D-912): the owner withdraws their own pending correction
// request. Pending-only: a decided or already-withdrawn row answers
// 409, a stranger's row answers 404. The row lands in the terminal
// 'withdrawn' status, so the admin decide guard can never decide it
// afterwards. No notice: the requester is the owner.
async function withdrawCorrectionRequest(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, requestId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { rows: [withdrawn] } = await pool.query(
      `UPDATE affiliate_referral_correction_requests
          SET status = 'withdrawn', decided_by = $1, decided_at = NOW(), updated_at = NOW()
        WHERE id = $2 AND affiliate_program_id = $3 AND requested_by = $1 AND status = 'pending'
        RETURNING *`,
      [userId, requestId, programId]
    );
    if (!withdrawn) {
      const { rows: [row] } = await pool.query(
        `SELECT status FROM affiliate_referral_correction_requests
          WHERE id = $1 AND affiliate_program_id = $2 AND requested_by = $3`,
        [requestId, programId, userId]
      );
      if (!row) return sendError(res, 404, 'Correction request not found');
      return sendError(res, 409, `Correction request is already ${row.status}`);
    }
    res.json({ success: true, data: serializeCorrectionRequest(withdrawn) });
  } catch (error) {
    logger.error('Error withdrawing affiliate referral correction request', { error });
    sendError(res, 500, 'Failed to withdraw correction request');
  }
}

// Campaign performance (765): per-link aggregates derived on read.
// Earned is commissions earned BY referred helpers, never money owed
// to the owner; the UI labels it that way.
async function getReferralPerformance(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    res.json({ success: true, data: await referralPerformance(pool, programId) });
  } catch (error) {
    logger.error('Error fetching affiliate referral performance', { error });
    sendError(res, 500, 'Failed to fetch referral performance');
  }
}

// Group 15 Slice 6d (D-828, D-829): partner statement archive (766) +
// payment status (768).
//
// Verify-first: statement_snapshots and the Group 14 archive surfaces are
// credit statements and never touch affiliates (no "affiliate" in
// services/statement*.js). The partner's own statement record is the
// affiliate_payouts row (migration 131): period, total, commission count,
// status, payout reference, method, failed reason, sent/received dates.
// GET /affiliate/schedule already lists payouts cross-program (limit 100,
// no pagination, no filter, no detail); the archive below is per-program,
// paginated, filterable, and carries a detail view with the payout's
// commissions. Read-only over payout rows: nothing here moves money.
const STATEMENT_STATUSES = new Set(['pending', 'processing', 'completed', 'failed', 'reversed']);

function serializeStatement(row) {
  return {
    ...row,
    payable_cents: affiliatePayableCents(row),
  };
}

async function listStatements(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const { status, limit = 50, offset = 0 } = req.query;
    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
    const parsedOffset = Math.max(parseInt(offset, 10) || 0, 0);
    if (status && !STATEMENT_STATUSES.has(status)) {
      return sendValidationError(res, { status: 'Unknown status' });
    }
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');

    const params = [programId];
    let query = `SELECT * FROM affiliate_payouts WHERE affiliate_program_id = $1`;
    if (status) {
      params.push(status);
      query += ` AND status = $${params.length}`;
    }
    query += ` ORDER BY period_start DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parsedLimit, parsedOffset);
    const { rows } = await pool.query(query, params);

    const countParams = [programId];
    let countQuery = `SELECT COUNT(*)::int AS total FROM affiliate_payouts WHERE affiliate_program_id = $1`;
    if (status) {
      countParams.push(status);
      countQuery += ` AND status = $2`;
    }
    const { rows: [countRow] } = await pool.query(countQuery, countParams);

    res.json({
      success: true,
      data: rows.map((row) => serializeStatement(row)),
      pagination: { limit: parsedLimit, offset: parsedOffset, total: countRow ? countRow.total : rows.length },
    });
  } catch (error) {
    logger.error('Error listing affiliate statements', { error });
    sendError(res, 500, 'Failed to list statements');
  }
}

async function getStatementDetail(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, payoutId } = req.params;
    const { limit = 100, offset = 0 } = req.query;
    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 200);
    const parsedOffset = Math.max(parseInt(offset, 10) || 0, 0);
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { rows: [payout] } = await pool.query(
      `SELECT * FROM affiliate_payouts WHERE id = $1 AND affiliate_program_id = $2`,
      [payoutId, programId]
    );
    if (!payout) return sendError(res, 404, 'Statement not found');

    // The payout row is the source of truth for its total. Claimed
    // commission rows keep their stored commission_cents even when the
    // payout total was pro-rated for a partial refund (Q2), so a total
    // below the non-void stored sum is a pro-rate, not an error: surface
    // it instead of hiding the gap. Voided rows keep their payout_id,
    // so they are counted separately and never feed the pro-rate math.
    const { rows: [sums] } = await pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN status <> 'void' THEN commission_cents ELSE 0 END), 0)::bigint AS stored_cents,
         COALESCE(SUM(CASE WHEN status = 'void' THEN commission_cents ELSE 0 END), 0)::bigint AS voided_cents,
         COUNT(*) FILTER (WHERE status = 'void')::int AS voided_count,
         COUNT(*)::int AS total_count
         FROM affiliate_commissions WHERE payout_id = $1`,
      [payoutId]
    );
    const { rows: commissions } = await pool.query(
      `SELECT ac.*, mp.name AS product_name
         FROM affiliate_commissions ac
         JOIN marketplace_products mp ON ac.product_id = mp.id
        WHERE ac.payout_id = $1
        ORDER BY ac.created_at DESC
        LIMIT $2 OFFSET $3`,
      [payoutId, parsedLimit, parsedOffset]
    );
    const storedCents = Number(sums.stored_cents) || 0;
    const proratedCents = Math.max(storedCents - Number(payout.total_commission_cents || 0), 0);
    res.json({
      success: true,
      data: {
        statement: serializeStatement(payout),
        commissions,
        commissionPagination: {
          limit: parsedLimit,
          offset: parsedOffset,
          total: sums.total_count,
        },
        storedCommissionCents: storedCents,
        voidedCents: Number(sums.voided_cents) || 0,
        voidedCount: sums.voided_count,
        prorated: proratedCents > 0,
        proratedCents,
      },
    });
  } catch (error) {
    logger.error('Error fetching affiliate statement detail', { error });
    sendError(res, 500, 'Failed to fetch statement');
  }
}

// Group 15 Slice 6d (D-830): earnings adjustment history (767), derived
// on read by services/affiliateEarningsHistory.js. No new writes: voids,
// payout failures, attribution reversals, and correction decisions are
// the stored events that changed the partner's earnings figures.
async function listAdjustments(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const { kind, limit, offset } = req.query;
    if (kind && !ADJUSTMENT_KINDS.has(kind)) {
      return sendValidationError(res, { kind: 'Unknown adjustment kind' });
    }
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { entries, pagination } = await listEarningsAdjustments(pool, programId, { kind, limit, offset });
    res.json({ success: true, data: entries, pagination });
  } catch (error) {
    logger.error('Error listing affiliate earnings adjustments', { error });
    sendError(res, 500, 'Failed to list earnings adjustments');
  }
}

// Group 15 Slice 6d (D-831, D-832): statement dispute intake (769) +
// approved earnings export (770).
//
// Verify-first: the `disputes` table is job-bound (job_id NOT NULL), so a
// statement dispute cannot live there, and no statement-dispute intake
// exists anywhere else. This follows the D-825 correction-request shape:
// an owner asks, an admin decides in one transaction (FOR UPDATE lock,
// 409 on a second decision, admin-audit row in-transaction), and the
// dispute never changes the statement — deciding one writes only the
// dispute row. The export (770) is approved earnings only: commissions
// in status confirmed|paid. Pending commissions are not approved yet,
// void and disputed commissions never are.
const DISPUTE_REASONS = ['wrong_total', 'missing_commission', 'wrong_period', 'other'];
const DISPUTE_STATUSES = ['open', 'resolved', 'declined', 'withdrawn'];

function isValidDisputeDescription(value) {
  return typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= 2000;
}

function serializeStatementDispute(row) {
  return { ...row };
}

async function loadOwnedPayout(payoutId, programId, userId) {
  const program = await loadOwnedProgram(programId, userId);
  if (!program) return null;
  const { rows: [payout] } = await pool.query(
    `SELECT * FROM affiliate_payouts WHERE id = $1 AND affiliate_program_id = $2`,
    [payoutId, programId]
  );
  return payout || null;
}

// Group 15 Slice 6e checkpoint 1 (771, 773; D-833, D-835): supplier
// order inbox + order detail. The inbox is derived on read from the
// commission-batch attribution rule (service), never from a stored
// supplier column — marketplace_orders has none. A stranger gets the
// same 404 as a missing order, never another program's rows.
async function listSupplierOrders(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const { status, limit = 50, offset = 0 } = req.query;
    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
    const parsedOffset = Math.max(parseInt(offset, 10) || 0, 0);
    if (status && !SUPPLIER_ORDER_STATUSES.has(status)) {
      return sendValidationError(res, { status: 'Unknown status' });
    }
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { rows, total } = await listSupplierOrdersFromDb(pool, program, {
      status: status || null,
      limit: parsedLimit,
      offset: parsedOffset,
    });
    res.json({
      success: true,
      data: rows,
      pagination: { limit: parsedLimit, offset: parsedOffset, total },
    });
  } catch (error) {
    logger.error('Error listing supplier orders', { error });
    sendError(res, 500, 'Failed to list supplier orders');
  }
}

async function getSupplierOrderDetail(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, orderId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const detail = await getSupplierOrderDetailFromDb(pool, program, orderId);
    if (!detail) return sendError(res, 404, 'Order not found');
    const { buyerId: _internalBuyerId, ...publicDetail } = detail;
    res.json({ success: true, data: publicDetail });
  } catch (error) {
    logger.error('Error fetching supplier order', { error });
    sendError(res, 500, 'Failed to fetch supplier order');
  }
}

// Skill kit builder (781, D-860): supplier-built kits. Owner-scoped
// exactly like the supplier-order inbox — loadOwnedProgram first, and
// a kit from another program is a 404, never a peek at its contents.
// Prices are never stored on kit rows; every read re-resolves against
// the live catalog in the service, so a kit can never show a stale or
// invented price.
function kitServiceError(res, error, logMessage, fallbackMessage) {
  if (error?.statusCode === 400) return sendValidationError(res, { error: error.message });
  if (error?.statusCode === 404) return sendError(res, 404, error.message);
  if (error?.statusCode === 409) return sendError(res, 409, error.message);
  if (error?.statusCode === 422) return sendError(res, 422, error.message);
  logger.error(logMessage, { error });
  return sendError(res, 500, fallbackMessage);
}

async function createSupplierKit(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const kit = await createKitInDb({ programId, ownerId: userId, ...(req.body || {}) });
    res.status(201).json({ success: true, data: kit });
  } catch (error) {
    kitServiceError(res, error, 'Error creating supplier kit', 'Failed to create kit');
  }
}

async function listSupplierKits(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const includeArchived = req.query?.includeArchived === '1' || req.query?.includeArchived === 'true';
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const kits = await listKitsFromDb(programId, { includeArchived });
    res.json({ success: true, data: kits });
  } catch (error) {
    kitServiceError(res, error, 'Error listing supplier kits', 'Failed to list kits');
  }
}

async function getSupplierKitDetail(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, kitId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const kit = await getKitDetailFromDb(kitId, programId);
    if (!kit) return sendError(res, 404, 'Kit not found');
    res.json({ success: true, data: kit });
  } catch (error) {
    kitServiceError(res, error, 'Error fetching supplier kit', 'Failed to fetch kit');
  }
}

async function updateSupplierKit(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, kitId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const kit = await updateKitInDb(kitId, programId, req.body || {});
    if (!kit) return sendError(res, 404, 'Kit not found');
    res.json({ success: true, data: kit });
  } catch (error) {
    kitServiceError(res, error, 'Error updating supplier kit', 'Failed to update kit');
  }
}

function setSupplierKitStatusHandler(status) {
  return async function setSupplierKitStatus(req, res) {
    try {
      const userId = req.user?.id;
      if (!userId) return sendError(res, 401, 'Unauthorized');
      const { programId, kitId } = req.params;
      const program = await loadOwnedProgram(programId, userId);
      if (!program) return sendError(res, 404, 'Program not found');
      const kit = await setKitStatusInDb(kitId, programId, status);
      if (!kit) return sendError(res, 404, 'Kit not found');
      res.json({ success: true, data: kit });
    } catch (error) {
      kitServiceError(res, error, 'Error changing supplier kit status', 'Failed to change kit status');
    }
  };
}

const archiveSupplierKit = setSupplierKitStatusHandler('archived');
const restoreSupplierKit = setSupplierKitStatusHandler('active');

async function addSupplierKitItem(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, kitId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const kit = await addKitItemInDb(kitId, programId, req.body || {});
    if (!kit) return sendError(res, 404, 'Kit not found');
    res.status(201).json({ success: true, data: kit });
  } catch (error) {
    kitServiceError(res, error, 'Error adding supplier kit item', 'Failed to add kit item');
  }
}

async function updateSupplierKitItem(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, kitId, itemId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const kit = await updateKitItemInDb(kitId, programId, itemId, req.body || {});
    if (!kit) return sendError(res, 404, 'Kit not found');
    res.json({ success: true, data: kit });
  } catch (error) {
    kitServiceError(res, error, 'Error updating supplier kit item', 'Failed to update kit item');
  }
}

async function removeSupplierKitItem(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, kitId, itemId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const kit = await removeKitItemInDb(kitId, programId, itemId);
    if (!kit) return sendError(res, 404, 'Kit not found');
    res.json({ success: true, data: kit });
  } catch (error) {
    kitServiceError(res, error, 'Error removing supplier kit item', 'Failed to remove kit item');
  }
}

// 782 (D-861): record an available-item substitution for one kit
// item. A second active substitution is a 409 — supersede the old one
// first, so the swap history stays explicit and never silent.
async function recordSupplierKitSubstitution(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, kitId, itemId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const kit = await recordSubstitutionInDb(kitId, programId, itemId, { ...(req.body || {}), actorId: userId });
    if (!kit) return sendError(res, 404, 'Kit not found');
    res.status(201).json({ success: true, data: kit });
  } catch (error) {
    kitServiceError(res, error, 'Error recording supplier kit substitution', 'Failed to record substitution');
  }
}

async function supersedeSupplierKitSubstitution(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, kitId, itemId, substitutionId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const kit = await supersedeSubstitutionInDb(kitId, programId, itemId, substitutionId);
    if (!kit) return sendError(res, 404, 'Kit not found');
    res.json({ success: true, data: kit });
  } catch (error) {
    kitServiceError(res, error, 'Error superseding supplier kit substitution', 'Failed to supersede substitution');
  }
}

// 784 (D-863): per-kit inventory, derived live from the catalog.
// Read-only: stock is never stored and nothing here edits a line.
async function getSupplierKitInventory(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, kitId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const inventory = await getKitInventoryFromDb(kitId, programId);
    if (!inventory) return sendError(res, 404, 'Kit not found');
    res.json({ success: true, data: inventory });
  } catch (error) {
    kitServiceError(res, error, 'Error fetching supplier kit inventory', 'Failed to fetch kit inventory');
  }
}

// 785 (D-864): public kit preview. No auth — a buyer previews a kit
// the same way they browse products. Archived and unknown kits are
// 404; the service shape carries no owner or program internals.
async function previewSupplierKitPublic(req, res) {
  try {
    const { kitId } = req.params;
    const preview = await getKitPreviewFromDb(kitId);
    if (!preview) return sendError(res, 404, 'Kit not found');
    res.json({ success: true, data: preview });
  } catch (error) {
    kitServiceError(res, error, 'Error previewing supplier kit', 'Failed to preview kit');
  }
}

// G15-B12 (D-938): buy a kit — resolve its live lines into a draft cart
// the buyer checks out through the existing cart checkout.
async function addKitToCart(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const result = await addKitToCartInDb({ kitId: req.params.kitId, buyerId: userId });
    res.status(201).json({ success: true, data: result });
  } catch (error) {
    kitServiceError(res, error, 'Error adding kit to cart', 'Failed to add kit to cart');
  }
}

// ── Supplier catalog (Group 15 Slice 7a, D-872) ───────────────────────
// 791: per-item profile and catalog list. Owner-scoped like the kit
// reads: a stranger's program is a 404, never a leak. The profile
// exists for any marketplace product (live facts + the program's
// stored facts, null when unset); only an unknown product id is 404.
async function listSupplierCatalogItems(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const list = await listCatalogItemsFromDb(programId, {
      limit: req.query?.limit,
      offset: req.query?.offset,
    });
    res.json({ success: true, data: list });
  } catch (error) {
    kitServiceError(res, error, 'Error listing supplier catalog items', 'Failed to list catalog items');
  }
}

async function getSupplierCatalogItemProfile(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, productId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const profile = await getCatalogItemProfileFromDb(programId, productId);
    if (!profile) return sendError(res, 404, 'Product not found');
    res.json({ success: true, data: profile });
  } catch (error) {
    kitServiceError(res, error, 'Error fetching supplier catalog item', 'Failed to fetch catalog item');
  }
}

// 792 (D-874): record a stock change for one program item. The count
// is the supplier's own on-hand number; the shared marketplace row is
// never written. A re-submit of the same value is an idempotent 200.
async function setSupplierCatalogItemStock(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, productId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { profile, alreadySet } = await setCatalogItemStockInDb(programId, productId, {
      stockQuantity: req.body?.stockQuantity,
      actorId: userId,
    });
    res.json({ success: true, data: profile, alreadySet });
  } catch (error) {
    kitServiceError(res, error, 'Error updating supplier catalog stock', 'Failed to update stock');
  }
}

// 793 (D-875): set or clear a lead time for one program item, in
// whole days. An unset lead time renders as unset, never as a
// default. Same idempotent shape as the stock endpoint.
async function setSupplierCatalogItemLeadTime(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, productId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { profile, alreadySet } = await setCatalogItemLeadTimeInDb(programId, productId, {
      leadTimeDays: req.body?.leadTimeDays,
      actorId: userId,
    });
    res.json({ success: true, data: profile, alreadySet });
  } catch (error) {
    kitServiceError(res, error, 'Error updating supplier catalog lead time', 'Failed to update lead time');
  }
}

// 794 (D-876): pause or resume one program item. Pause needs a
// reason; resume does not. Both are idempotent re-submits.
async function setSupplierCatalogItemPaused(req, res, paused) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, productId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { profile, alreadySet } = await setCatalogItemPausedInDb(programId, productId, {
      paused,
      reason: req.body?.reason,
      actorId: userId,
    });
    res.json({ success: true, data: profile, alreadySet });
  } catch (error) {
    kitServiceError(res, error, 'Error changing supplier catalog pause', 'Failed to change pause state');
  }
}

// 795 (D-877): read-only catalog quality checklist, derived live.
// No admin leg: the checklist is the owner's own catalog hygiene.
async function getSupplierCatalogQuality(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const quality = await getCatalogQualityFromDb(programId);
    res.json({ success: true, data: quality });
  } catch (error) {
    kitServiceError(res, error, 'Error fetching supplier catalog quality', 'Failed to fetch catalog quality');
  }
}

async function pauseSupplierCatalogItem(req, res) {
  return setSupplierCatalogItemPaused(req, res, true);
}

async function resumeSupplierCatalogItem(req, res) {
  return setSupplierCatalogItemPaused(req, res, false);
}

// 794 (D-876): pause or resume a whole kit. The kit stays visible to
// the owner; the pause gates every line at read time.
function setSupplierKitPausedHandler(paused) {
  return async function setSupplierKitPaused(req, res) {
    try {
      const userId = req.user?.id;
      if (!userId) return sendError(res, 401, 'Unauthorized');
      const { programId, kitId } = req.params;
      const program = await loadOwnedProgram(programId, userId);
      if (!program) return sendError(res, 404, 'Program not found');
      const kit = await setKitPausedInDb(kitId, programId, {
        paused,
        reason: req.body?.reason,
        actorId: userId,
      });
      if (!kit) return sendError(res, 404, 'Kit not found');
      res.json({ success: true, data: kit });
    } catch (error) {
      kitServiceError(res, error, 'Error changing supplier kit pause', 'Failed to change kit pause state');
    }
  };
}

const pauseSupplierKit = setSupplierKitPausedHandler(true);
const resumeSupplierKit = setSupplierKitPausedHandler(false);

// Order acceptance (772, D-834): separate accept and decline endpoints,
// mirroring archive/restore. The decision row is the audit record; the
// order row is never mutated. Same decision twice is an idempotent 200;
// the other decision is a 409. The buyer is notified after the decision
// commits, through the shared sendNotification path; a notify failure is
// logged (and incidented) and never fails the decision.
function decideSupplierOrderHandler(decision) {
  return async function decideSupplierOrder(req, res) {
    try {
      const userId = req.user?.id;
      if (!userId) return sendError(res, 401, 'Unauthorized');
      const { programId, orderId } = req.params;
      const { reason } = req.body || {};
      const program = await loadOwnedProgram(programId, userId);
      if (!program) return sendError(res, 404, 'Program not found');
      const { decision: decided, alreadyDecided, buyerId } = await decideSupplierOrderInDb({
        pool,
        program,
        orderId,
        userId,
        decision,
        reason,
      });
      res.json({ success: true, data: decided, alreadyDecided });
      if (!alreadyDecided && buyerId) {
        // N3: the type is a literal ternary at the call site (not a
        // variable), so the catalog-sync test classifies both branches.
        try {
          const result = await sendNotification({
            userId: buyerId,
            type: decision === 'accepted' ? 'supplier_order_accepted' : 'supplier_order_declined',
            data: { order_id: orderId, reason: decided.reason || undefined, params: { orderId } },
            action_url: `/marketplace/orders/${orderId}`,
            idempotencyKey: `supplier-order:${decision}:${programId}:${orderId}`,
          });
          if (result && result.success !== true) {
            logger.warn('Failed to notify buyer of supplier order decision', { orderId, decision, error: result.error || 'send_failed' });
            try {
              await require('../services/incidentStore').recordIncident({
                type: 'supplier_order_decision_notice_failed',
                severity: 'medium',
                message: `Supplier order ${decision} notice failed for order ${orderId}`,
                dedupeKey: `supplier-order-decision-notify:${decision}:${orderId}`,
                details: { orderId, decision, error: result.error || 'send_failed' },
              });
            } catch (incidentError) {
              logger.warn('Supplier order decision notice incident failed', { orderId, error: incidentError.message });
            }
          }
        } catch (err) {
          logger.warn('Failed to notify buyer of supplier order decision', { orderId, decision, error: err.message });
        }
      }
    } catch (error) {
      if (error?.statusCode === 400) return sendValidationError(res, { reason: error.message });
      if (error?.statusCode === 404) return sendError(res, 404, error.message);
      if (error?.statusCode === 409) return sendError(res, 409, error.message);
      logger.error('Error deciding supplier order', { error });
      sendError(res, 500, 'Failed to decide supplier order');
    }
  };
}

const acceptSupplierOrder = decideSupplierOrderHandler('accepted');
const declineSupplierOrder = decideSupplierOrderHandler('declined');

// Shipment status (776, D-838) + tracking update (777, D-839): the
// supplier leg of the admin mark-shipped endpoint. The buyer is
// notified after the shipment commits, through the shared
// sendNotification path; a notify failure is logged (and incidented)
// and never fails the shipment. The idempotency key carries the
// tracking number, so a re-ship with a new number re-notifies the
// buyer with the new number instead of being deduped away.
async function shipSupplierOrder(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, orderId } = req.params;
    const { trackingNumber, carrier } = req.body || {};
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { shipment, alreadyShipped, buyerId } = await shipSupplierOrderInDb({
      pool,
      program,
      orderId,
      userId,
      trackingNumber,
      carrier,
    });
    res.json({ success: true, data: shipment, alreadyShipped });
    if (buyerId) {
      try {
        const isPickup = shipment.fulfillment_method === 'pickup';
        const result = await sendNotification({
          userId: buyerId,
          type: isPickup ? 'supplier_order_ready' : 'supplier_order_shipped',
          data: { order_id: orderId, trackingNumber: isPickup ? undefined : (shipment.tracking_number || undefined), params: { orderId } },
          action_url: `/marketplace/orders/${orderId}`,
          idempotencyKey: isPickup
            ? `supplier-order:ready:${programId}:${orderId}`
            : `supplier-order:shipped:${programId}:${orderId}:${shipment.tracking_number || 'none'}`,
        });
        if (result && result.success !== true) {
          logger.warn('Failed to notify buyer of supplier order shipment', { orderId, error: result.error || 'send_failed' });
          try {
            await require('../services/incidentStore').recordIncident({
              type: 'supplier_order_shipment_notice_failed',
              severity: 'medium',
              message: `Supplier order shipped notice failed for order ${orderId}`,
              dedupeKey: `supplier-order-shipment-notify:${orderId}:${shipment.tracking_number || 'none'}`,
              details: { orderId, error: result.error || 'send_failed' },
            });
          } catch (incidentError) {
            logger.warn('Supplier order shipment notice incident failed', { orderId, error: incidentError.message });
          }
        }
      } catch (err) {
        logger.warn('Failed to notify buyer of supplier order shipment', { orderId, error: err.message });
      }
    }
  } catch (error) {
    if (error?.statusCode === 400) return sendValidationError(res, { reason: error.message });
    if (error?.statusCode === 404) return sendError(res, 404, error.message);
    if (error?.statusCode === 409) return sendError(res, 409, error.message);
    logger.error('Error shipping supplier order', { error });
    sendError(res, 500, 'Failed to mark order as shipped');
  }
}

// Partial fulfillment (778, D-840): the supplier fulfills some lines
// or some quantities of an accepted order. No buyer notice: the
// fulfilled state is visible on the supplier detail and the buyer
// order page, and the ship notice is the buyer ping. The order status
// never moves here; the response carries the updated lines, the
// derived fulfillment summary, and the unchanged order status.
async function fulfillSupplierOrderLines(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, orderId } = req.params;
    const { lines } = req.body || {};
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const result = await fulfillSupplierOrderLinesInDb({
      pool,
      program,
      orderId,
      userId,
      lines,
    });
    res.json({ success: true, data: result });
  } catch (error) {
    if (error?.statusCode === 400) return sendValidationError(res, { reason: error.message });
    if (error?.statusCode === 404) return sendError(res, 404, error.message);
    if (error?.statusCode === 409) return sendError(res, 409, error.message);
    logger.error('Error fulfilling supplier order lines', { error });
    sendError(res, 500, 'Failed to fulfill order lines');
  }
}

// Delay notice (779, D-841): the supplier flags a delay on an accepted
// order. The delay row is the record (one open per order+program); the
// buyer is notified after the row commits, through the shared
// sendNotification path with a literal type (the N3 catalog-sync rule).
// A notify failure is warned and incidented and never fails the raise.
// Resolving notifies nobody (matches the 6c/6d decide pattern); the
// supplier sees the resolved state in the detail.
async function raiseSupplierOrderDelay(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, orderId } = req.params;
    const { reason, message } = req.body || {};
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { delay, buyerId } = await raiseSupplierOrderDelayInDb({
      pool, program, orderId, userId, reason, message,
    });
    res.json({ success: true, data: delay });
    if (buyerId) {
      try {
        const result = await sendNotification({
          userId: buyerId,
          type: 'supplier_order_delayed',
          data: { order_id: orderId, delay_id: delay.id, reason, params: { orderId } },
          action_url: `/marketplace/orders/${orderId}`,
          idempotencyKey: `supplier-order:delayed:${programId}:${orderId}:${delay.id}`,
        });
        if (result && result.success !== true) {
          logger.warn('Failed to notify buyer of supplier order delay', { orderId, error: result.error || 'send_failed' });
          try {
            await require('../services/incidentStore').recordIncident({
              type: 'supplier_order_delay_notice_failed',
              severity: 'medium',
              message: `Supplier order delay notice failed for order ${orderId}`,
              dedupeKey: `supplier-order-delay-notify:${orderId}:${delay.id}`,
              details: { orderId, error: result.error || 'send_failed' },
            });
          } catch (incidentError) {
            logger.warn('Supplier order delay notice incident failed', { orderId, error: incidentError.message });
          }
        }
      } catch (err) {
        logger.warn('Failed to notify buyer of supplier order delay', { orderId, error: err.message });
      }
    }
  } catch (error) {
    if (error?.statusCode === 400) return sendValidationError(res, { reason: error.message });
    if (error?.statusCode === 404) return sendError(res, 404, error.message);
    if (error?.statusCode === 409) return sendError(res, 409, error.message);
    logger.error('Error raising supplier order delay', { error });
    sendError(res, 500, 'Failed to raise supplier order delay');
  }
}

async function resolveSupplierOrderDelay(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, orderId, delayId } = req.params;
    const { note } = req.body || {};
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const result = await resolveSupplierOrderDelayInDb({
      pool, program, orderId, delayId, userId, note,
    });
    res.json({ success: true, data: result.delay });
  } catch (error) {
    if (error?.statusCode === 400) return sendValidationError(res, { reason: error.message });
    if (error?.statusCode === 404) return sendError(res, 404, error.message);
    if (error?.statusCode === 409) return sendError(res, 409, error.message);
    logger.error('Error resolving supplier order delay', { error });
    sendError(res, 500, 'Failed to resolve supplier order delay');
  }
}

// Supplier contact escalation (775, D-837): the supplier escalates a
// stuck order to ops. The escalation row is the record; the admins who
// can resolve it (G15-N3: super_admin, or an admin holding the
// manage_financials grant the resolve route requires) are notified
// after the row commits, through the shared sendNotification path. A
// notify failure is logged and never fails the escalation. Resolving
// is the admin leg
// (D-831 grant split): the read-only queue keeps view_financials,
// resolving needs manage_financials and writes the admin-audit row
// in-transaction, 409 on a second resolve. No admin client page exists
// for the queue yet (same as the 6c correction-request and 6d statement
// dispute queues, which are endpoints-only); the endpoints are the
// admin surface.
async function createSupplierOrderEscalation(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, orderId } = req.params;
    const { reason, description } = req.body || {};
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const escalation = await raiseSupplierOrderEscalationInDb({
      pool, program, orderId, userId, reason, description,
    });
    res.json({ success: true, data: escalation });
    // G15-A6 (D-904): the affiliate queue page renders the escalation
    // queue; /admin/orders never had an escalation surface.
    await notifyAffiliateQueueResolvers({
      type: 'supplier_order_escalated',
      data: { order_id: orderId, escalation_id: escalation.id, reason, params: { orderId } },
      idempotencyKeyPrefix: `supplier-order-escalated:${escalation.id}`,
      logLabel: 'Failed to notify admins of supplier order escalation',
    });
  } catch (error) {
    if (error?.statusCode === 400) return sendValidationError(res, { reason: error.message });
    if (error?.statusCode === 404) return sendError(res, 404, error.message);
    if (error?.statusCode === 409) return sendError(res, 409, error.message);
    logger.error('Error raising supplier order escalation', { error });
    sendError(res, 500, 'Failed to raise supplier order escalation');
  }
}

async function listSupplierOrderEscalations(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const { status, orderId, limit = 50, offset = 0 } = req.query;
    if (status && !['open', 'resolved'].includes(status)) {
      return sendValidationError(res, { status: 'Status must be open or resolved' });
    }
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const rows = await listSupplierOrderEscalationsFromDb(pool, program, {
      status: status || null,
      orderId: orderId || null,
      limit: Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200),
      offset: Math.max(parseInt(offset, 10) || 0, 0),
    });
    res.json({ success: true, data: rows });
  } catch (error) {
    logger.error('Error listing supplier order escalations', { error });
    sendError(res, 500, 'Failed to list supplier order escalations');
  }
}

async function listAdminSupplierOrderEscalations(req, res) {
  try {
    const { status } = req.query || {};
    if (status && !['open', 'resolved'].includes(status)) {
      return sendValidationError(res, { status: 'Status must be open or resolved' });
    }
    const rows = await listAdminSupplierOrderEscalationsFromDb(pool, {
      status: status || null,
    });
    res.json({ success: true, data: rows });
  } catch (error) {
    logger.error('Error listing admin supplier order escalations', { error });
    sendError(res, 500, 'Failed to list supplier order escalations');
  }
}

// ── Supplier returns (Group 15 Slice 6h) ───────────────────────────────
// Eligibility review (787, D-867) + tracking (789, D-869) + replacement
// coordination (788, D-868) for returns on the program's orders. The
// decide leg mirrors the 6e accept/decline pair: separate approve and
// decline endpoints, first decision wins, the return row + its event
// are the audit record, the order row is never touched. A decline is
// terminal and resolves the return; the buyer hears it through the
// 790 resolution notice (CP5), not from this handler.
function returnServiceError(res, error, logMessage, fallbackMessage) {
  if (error?.statusCode === 400) return sendValidationError(res, { error: error.message });
  if (error?.statusCode === 404) return sendError(res, 404, error.message);
  if (error?.statusCode === 409) return sendError(res, 409, error.message);
  logger.error(logMessage, { error });
  return sendError(res, 500, fallbackMessage);
}

async function listSupplierReturns(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const { status, limit = 50, offset = 0 } = req.query;
    if (status && !RETURN_STATUSES.has(status)) {
      return sendValidationError(res, { status: 'Unknown status' });
    }
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { rows, total } = await listSupplierReturnsFromDb(pool, program, {
      status: status || null,
      limit: Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200),
      offset: Math.max(parseInt(offset, 10) || 0, 0),
    });
    res.json({
      success: true,
      data: rows,
      pagination: { limit: Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200), offset: Math.max(parseInt(offset, 10) || 0, 0), total },
    });
  } catch (error) {
    logger.error('Error listing supplier returns', { error });
    sendError(res, 500, 'Failed to list supplier returns');
  }
}

async function getSupplierReturnDetail(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, returnId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const detail = await getSupplierReturnDetailFromDb(pool, program, returnId);
    if (!detail) return sendError(res, 404, 'Return not found');
    const { buyerId: _internalBuyerId, ...publicDetail } = detail;
    res.json({ success: true, data: publicDetail });
  } catch (error) {
    logger.error('Error fetching supplier return', { error });
    sendError(res, 500, 'Failed to fetch supplier return');
  }
}

function decideSupplierReturnHandler(decision) {
  return async function decideSupplierReturn(req, res) {
    try {
      const userId = req.user?.id;
      if (!userId) return sendError(res, 401, 'Unauthorized');
      const { programId, returnId } = req.params;
      const { note } = req.body || {};
      const program = await loadOwnedProgram(programId, userId);
      if (!program) return sendError(res, 404, 'Program not found');
      // G15-B3 (D-906): the decision notice fires below for both outcomes
      // from the service's buyerId/orderId; the buyer hears the approval
      // (D-870 flipped) as well as the decline.
      const { return: decided, buyerId, orderId } = await decideSupplierReturnInDb({
        pool, program, returnId, userId, decision, note,
      });
      res.json({ success: true, data: decided });
      // G15-B3 (D-906): D-870 is flipped — an approval notifies the buyer
      // too, through the same resolution notice with the approved outcome
      // (the buyer must learn they can ship the item back). A decline
      // keeps its notice. A notify failure is logged (and incidented)
      // and never fails the decision.
      if (buyerId) {
        try {
          const result = await sendNotification({
            userId: buyerId,
            type: 'supplier_return_resolved',
            data: { order_id: orderId, return_id: returnId, params: { orderId, outcome: decision } },
            action_url: `/marketplace/orders/${orderId}`,
            idempotencyKey: `supplier-return-resolved:${decision}:${returnId}`,
          });
          if (result && result.success !== true) {
            logger.warn('Failed to notify buyer of supplier return decision', { orderId, returnId, decision, error: result.error || 'send_failed' });
            try {
              await require('../services/incidentStore').recordIncident({
                type: 'supplier_return_resolution_notice_failed',
                severity: 'medium',
                message: `Supplier return ${decision} notice failed for return ${returnId}`,
                dedupeKey: `supplier-return-resolution-notify:${decision}:${returnId}`,
                details: { orderId, returnId, decision, error: result.error || 'send_failed' },
              });
            } catch (incidentError) {
              logger.warn('Supplier return resolution notice incident failed', { returnId, error: incidentError.message });
            }
          }
        } catch (err) {
          logger.warn('Failed to notify buyer of supplier return decision', { orderId, returnId, decision, error: err.message });
        }
      }
    } catch (error) {
      returnServiceError(res, error, 'Error deciding supplier return', 'Failed to decide supplier return');
    }
  };
}

const approveSupplierReturn = decideSupplierReturnHandler('approved');
const declineSupplierReturn = decideSupplierReturnHandler('declined');

async function receiveSupplierReturn(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, returnId } = req.params;
    const { note } = req.body || {};
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { return: received, buyerId, orderId } = await receiveSupplierReturnInDb({
      pool, program, returnId, userId, note,
    });
    res.json({ success: true, data: received });
    // G15-B3 (D-906): the buyer hears the receipt after commit, through
    // the resolution notice with the received outcome — the receipt opens
    // the replacement/refund finish, and the buyer must know the goods
    // arrived. A notify failure is logged (and incidented) and never
    // fails the receipt.
    if (buyerId) {
      try {
        const result = await sendNotification({
          userId: buyerId,
          type: 'supplier_return_resolved',
          data: { order_id: orderId, return_id: returnId, params: { orderId, outcome: 'received' } },
          action_url: `/marketplace/orders/${orderId}`,
          idempotencyKey: `supplier-return-resolved:received:${returnId}`,
        });
        if (result && result.success !== true) {
          logger.warn('Failed to notify buyer of supplier return receipt', { orderId, returnId, error: result.error || 'send_failed' });
          try {
            await require('../services/incidentStore').recordIncident({
              type: 'supplier_return_resolution_notice_failed',
              severity: 'medium',
              message: `Supplier return received notice failed for return ${returnId}`,
              dedupeKey: `supplier-return-resolution-notify:received:${returnId}`,
              details: { orderId, returnId, error: result.error || 'send_failed' },
            });
          } catch (incidentError) {
            logger.warn('Supplier return resolution notice incident failed', { returnId, error: incidentError.message });
          }
        }
      } catch (err) {
        logger.warn('Failed to notify buyer of supplier return receipt', { orderId, returnId, error: err.message });
      }
    }
  } catch (error) {
    returnServiceError(res, error, 'Error receiving supplier return', 'Failed to receive supplier return');
  }
}

async function recordSupplierReturnReplacement(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, returnId } = req.params;
    const { type, productId, kitId, quantity } = req.body || {};
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { replacement } = await recordReplacementInDb({
      pool, program, returnId, userId, type, productId, kitId, quantity,
    });
    res.status(201).json({ success: true, data: replacement });
  } catch (error) {
    returnServiceError(res, error, 'Error recording supplier return replacement', 'Failed to record replacement');
  }
}

async function shipSupplierReturnReplacement(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, returnId, replacementId } = req.params;
    const { trackingNumber } = req.body || {};
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    // CP5 (790) wires the resolution notice here from the service's
    // buyerId/orderId; until then the ship stands alone.
    const { replacement, buyerId, orderId } = await shipReplacementInDb({
      pool, program, returnId, replacementId, userId, trackingNumber,
    });
    res.json({ success: true, data: replacement });
    // Slice 6h (790, D-870): shipping the replacement resolves the
    // return, so the buyer hears it now, after commit. A notify
    // failure is logged (and incidented) and never fails the ship.
    if (buyerId) {
      try {
        const result = await sendNotification({
          userId: buyerId,
          type: 'supplier_return_resolved',
          data: { order_id: orderId, return_id: returnId, replacement_id: replacementId, params: { orderId, outcome: 'replacement_shipped' } },
          action_url: `/marketplace/orders/${orderId}`,
          idempotencyKey: `supplier-return-resolved:replacement_shipped:${returnId}`,
        });
        if (result && result.success !== true) {
          logger.warn('Failed to notify buyer of supplier return replacement shipment', { orderId, returnId, error: result.error || 'send_failed' });
          try {
            await require('../services/incidentStore').recordIncident({
              type: 'supplier_return_resolution_notice_failed',
              severity: 'medium',
              message: `Supplier return replacement_shipped notice failed for return ${returnId}`,
              dedupeKey: `supplier-return-resolution-notify:replacement_shipped:${returnId}`,
              details: { orderId, returnId, error: result.error || 'send_failed' },
            });
          } catch (incidentError) {
            logger.warn('Supplier return resolution notice incident failed', { returnId, error: incidentError.message });
          }
        }
      } catch (err) {
        logger.warn('Failed to notify buyer of supplier return replacement shipment', { orderId, returnId, error: err.message });
      }
    }
  } catch (error) {
    returnServiceError(res, error, 'Error shipping supplier return replacement', 'Failed to ship replacement');
  }
}

async function deliverSupplierReturnReplacement(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, returnId, replacementId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { replacement } = await deliverReplacementInDb({
      pool, program, returnId, replacementId, userId,
    });
    res.json({ success: true, data: replacement });
  } catch (error) {
    returnServiceError(res, error, 'Error delivering supplier return replacement', 'Failed to deliver replacement');
  }
}

async function resolveSupplierOrderEscalation(req, res) {
  const adminId = req.user?.id;
  if (!adminId) return sendError(res, 401, 'Unauthorized');
  const { escalationId } = req.params;
  const { decision_note: note } = req.body || {};
  if (note != null && (typeof note !== 'string' || note.trim().length > 500)) {
    return sendValidationError(res, { note: 'A decision note is at most 500 characters' });
  }
  try {
    const resolved = await withTransaction(pool, async (client) => {
      const { rows: [escalation] } = await client.query(
        `SELECT * FROM affiliate_supplier_order_escalations WHERE id = $1 FOR UPDATE`,
        [escalationId]
      );
      if (!escalation) {
        const err = new Error('Escalation not found');
        err.statusCode = 404;
        throw err;
      }
      if (escalation.status !== 'open') {
        const err = new Error('Escalation already resolved');
        err.statusCode = 409;
        throw err;
      }
      // Resolving closes the episode; the order row never moves.
      const { rows: [updated] } = await client.query(
        `UPDATE affiliate_supplier_order_escalations
            SET status = 'resolved', decided_by = $1, decided_at = NOW(),
                decision_note = $2, updated_at = CURRENT_TIMESTAMP
          WHERE id = $3
          RETURNING *`,
        [adminId, note ? note.trim() : null, escalation.id]
      );
      await logAdminAction({
        client,
        adminId,
        action: 'affiliate_supplier_order_escalation_resolved',
        targetType: 'affiliate_supplier_order_escalation',
        targetBigint: escalation.id,
        description: `Supplier order escalation ${escalation.id} resolved (order ${escalation.order_id})`,
        before: { status: 'open' },
        after: { status: 'resolved', note: note ? note.trim() : null },
        req,
        throwOnError: true,
      });
      return updated;
    }, 'affiliate_supplier_order_escalation_resolve');
    res.json({ success: true, data: serializeEscalation(resolved) });
    // G15-A7 (D-904): the raiser hears the resolution after commit,
    // through the 6e decide-handler pattern; a notify failure is logged
    // (and incidented) and never fails the resolution.
    if (resolved.raised_by) {
      try {
        const result = await sendNotification({
          userId: resolved.raised_by,
          type: 'supplier_order_escalation_resolved',
          data: { escalation_id: resolved.id, order_id: resolved.order_id },
          action_url: '/affiliate',
          idempotencyKey: `supplier-escalation-resolved:${resolved.id}`,
        });
        if (result && result.success !== true) {
          logger.warn('Failed to notify raiser of escalation resolution', { escalationId: resolved.id, error: result.error || 'send_failed' });
          try {
            await require('../services/incidentStore').recordIncident({
              type: 'supplier_escalation_resolution_notice_failed',
              severity: 'medium',
              message: `Supplier escalation ${resolved.id} resolution notice failed`,
              dedupeKey: `supplier-escalation-resolution-notify:${resolved.id}`,
              details: { escalationId: resolved.id, error: result.error || 'send_failed' },
            });
          } catch (incidentError) {
            logger.warn('Escalation resolution notice incident failed', { escalationId: resolved.id, error: incidentError.message });
          }
        }
      } catch (err) {
        logger.warn('Failed to notify raiser of escalation resolution', { escalationId: resolved.id, error: err.message });
      }
    }
  } catch (error) {
    if (error?.statusCode === 404) return sendError(res, 404, error.message);
    if (error?.statusCode === 409) return sendError(res, 409, error.message);
    logger.error('Error resolving supplier order escalation', { error });
    sendError(res, 500, 'Failed to resolve supplier order escalation');
  }
}

async function createStatementDispute(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, payoutId } = req.params;
    const { reason, description } = req.body || {};
    if (!DISPUTE_REASONS.includes(reason)) {
      return sendValidationError(res, { reason: 'Reason must be wrong_total, missing_commission, wrong_period, or other' });
    }
    if (!isValidDisputeDescription(description)) {
      return sendValidationError(res, { description: 'A dispute description of 1-2000 characters is required' });
    }
    const payout = await loadOwnedPayout(payoutId, programId, userId);
    if (!payout) return sendError(res, 404, 'Statement not found');
    // One open dispute per statement: a second open dispute would queue
    // two decisions over the same payout (the D-825 one-open rule).
    const { rows: [open] } = await pool.query(
      `SELECT id FROM affiliate_statement_disputes
        WHERE payout_id = $1 AND status = 'open'`,
      [payout.id]
    );
    if (open) return sendError(res, 409, 'A dispute is already open for this statement');
    const { rows: [inserted] } = await pool.query(
      `INSERT INTO affiliate_statement_disputes
           (affiliate_program_id, payout_id, raised_by, reason, description, status)
         VALUES ($1, $2, $3, $4, $5, 'open')
         RETURNING *`,
      [programId, payout.id, userId, reason, description.trim()]
    );
    res.status(201).json({ success: true, data: serializeStatementDispute(inserted) });
    // G15-N4: intake notified no admin, so a dispute could sit open
    // unseen. Notify the resolvers after commit; failure never fails
    // the intake.
    await notifyAffiliateQueueResolvers({
      type: 'affiliate_statement_dispute_created',
      title: 'Statement dispute needs review',
      body: 'A partner disputed a payout statement. Open the affiliate queues to review it.',
      data: {
        dispute_id: inserted.id,
        payout_id: payout.id,
        affiliate_program_id: programId,
        reason,
      },
      idempotencyKeyPrefix: `affiliate-dispute-created:${inserted.id}`,
      logLabel: 'Failed to notify admins of statement dispute intake',
    });
  } catch (error) {
    // G15-A10 (D-911): a concurrent first create lost the race to the
    // partial unique index on open disputes. The open row exists, so
    // answer the 409 the pre-check returns instead of 500ing.
    if (error?.code === '23505') {
      return sendError(res, 409, 'A dispute is already open for this statement');
    }
    logger.error('Error creating affiliate statement dispute', { error });
    sendError(res, 500, 'Failed to create statement dispute');
  }
}

async function listStatementDisputes(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const { status } = req.query || {};
    if (status && !DISPUTE_STATUSES.includes(status)) {
      return sendValidationError(res, { status: 'Status must be open, resolved, or declined' });
    }
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const params = [programId];
    let query = `
      SELECT d.*, p.period_start, p.period_end, p.status AS payout_status,
             p.total_commission_cents AS payout_total_cents
        FROM affiliate_statement_disputes d
        JOIN affiliate_payouts p ON p.id = d.payout_id
       WHERE d.affiliate_program_id = $1`;
    if (status) {
      params.push(status);
      query += ` AND d.status = $${params.length}`;
    }
    const { limit, offset } = parseOwnerListPage(req.query);
    query += ` ORDER BY d.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);
    const { rows } = await pool.query(query, params);
    res.json({ success: true, data: rows.map(serializeStatementDispute) });
  } catch (error) {
    logger.error('Error listing affiliate statement disputes', { error });
    sendError(res, 500, 'Failed to list statement disputes');
  }
}

async function listAdminStatementDisputes(req, res) {
  try {
    const { status } = req.query || {};
    if (status && !DISPUTE_STATUSES.includes(status)) {
      return sendValidationError(res, { status: 'Status must be open, resolved, or declined' });
    }
    const params = [];
    let query = `
      SELECT d.*, p.period_start, p.period_end, p.status AS payout_status,
             u.first_name AS raised_by_first_name
        FROM affiliate_statement_disputes d
        JOIN affiliate_payouts p ON p.id = d.payout_id
        JOIN users u ON u.id = d.raised_by
       WHERE 1 = 1`;
    if (status) {
      params.push(status);
      query += ` AND d.status = $${params.length}`;
    }
    query += ' ORDER BY d.created_at DESC LIMIT 200';
    const { rows } = await pool.query(query, params);
    res.json({ success: true, data: rows.map(serializeStatementDispute) });
  } catch (error) {
    logger.error('Error listing admin affiliate statement disputes', { error });
    sendError(res, 500, 'Failed to list statement disputes');
  }
}

async function decideStatementDispute(req, res) {
  const adminId = req.user?.id;
  if (!adminId) return sendError(res, 401, 'Unauthorized');
  const { disputeId } = req.params;
  const { decision, note } = req.body || {};
  if (!['resolved', 'declined'].includes(decision)) {
    return sendValidationError(res, { decision: 'Decision must be resolved or declined' });
  }
  if (!isValidDecisionNote(note)) {
    return sendValidationError(res, { note: 'A decision note is at most 500 characters' });
  }
  try {
    const decided = await withTransaction(pool, async (client) => {
      const { rows: [dispute] } = await client.query(
        `SELECT * FROM affiliate_statement_disputes WHERE id = $1 FOR UPDATE`,
        [disputeId]
      );
      if (!dispute) {
        const err = new Error('Statement dispute not found');
        err.statusCode = 404;
        throw err;
      }
      if (dispute.status !== 'open') {
        const err = new Error('Statement dispute already decided');
        err.statusCode = 409;
        throw err;
      }
      // The dispute never changes the statement: only the dispute row
      // moves. No payout or commission row is written here by design.
      const { rows: [updated] } = await client.query(
        `UPDATE affiliate_statement_disputes
            SET status = $1, decided_by = $2, decided_at = NOW(),
                decision_note = $3, updated_at = CURRENT_TIMESTAMP
          WHERE id = $4
          RETURNING *`,
        [decision, adminId, note ? note.trim() : null, dispute.id]
      );
      await logAdminAction({
        client,
        adminId,
        action: 'affiliate_statement_dispute_decided',
        targetType: 'affiliate_statement_dispute',
        targetBigint: dispute.id,
        description: `Statement dispute ${dispute.id} ${decision} (payout ${dispute.payout_id})`,
        before: { status: 'open' },
        after: { status: decision, note: note ? note.trim() : null },
        req,
        throwOnError: true,
      });
      return updated;
    }, 'affiliate_statement_dispute_decide');
    res.json({ success: true, data: serializeStatementDispute(decided) });
    // G15-A7 (D-904): the raiser hears the decision after commit,
    // through the 6e decide-handler pattern; a notify failure is logged
    // (and incidented) and never fails the decision.
    if (decided.raised_by) {
      try {
        const result = await sendNotification({
          userId: decided.raised_by,
          type: 'affiliate_statement_dispute_decided',
          data: {
            dispute_id: decided.id,
            payout_id: decided.payout_id,
            decision,
            params: { decision: decision === 'resolved' ? 'resolved' : 'denied' },
          },
          action_url: '/affiliate',
          idempotencyKey: `affiliate-dispute-decided:${decided.id}`,
        });
        if (result && result.success !== true) {
          logger.warn('Failed to notify raiser of dispute decision', { disputeId: decided.id, error: result.error || 'send_failed' });
          try {
            await require('../services/incidentStore').recordIncident({
              type: 'affiliate_dispute_decision_notice_failed',
              severity: 'medium',
              message: `Statement dispute ${decided.id} decision notice failed`,
              dedupeKey: `affiliate-dispute-decision-notify:${decided.id}`,
              details: { disputeId: decided.id, error: result.error || 'send_failed' },
            });
          } catch (incidentError) {
            logger.warn('Dispute decision notice incident failed', { disputeId: decided.id, error: incidentError.message });
          }
        }
      } catch (err) {
        logger.warn('Failed to notify raiser of dispute decision', { disputeId: decided.id, error: err.message });
      }
    }
  } catch (error) {
    if (error?.statusCode === 404) return sendError(res, 404, error.message);
    if (error?.statusCode === 409) return sendError(res, 409, error.message);
    logger.error('Error deciding affiliate statement dispute', { error });
    sendError(res, 500, 'Failed to decide statement dispute');
  }
}

// G15-A11 (D-912): the owner withdraws their own open statement
// dispute. Open-only: a decided or already-withdrawn row answers 409,
// a stranger's row answers 404. The row lands in the terminal
// 'withdrawn' status, so the admin decide guard can never decide it
// afterwards. No notice: the raiser is the owner.
async function withdrawStatementDispute(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId, disputeId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { rows: [withdrawn] } = await pool.query(
      `UPDATE affiliate_statement_disputes
          SET status = 'withdrawn', decided_by = $1, decided_at = NOW(), updated_at = NOW()
        WHERE id = $2 AND affiliate_program_id = $3 AND raised_by = $1 AND status = 'open'
        RETURNING *`,
      [userId, disputeId, programId]
    );
    if (!withdrawn) {
      const { rows: [row] } = await pool.query(
        `SELECT status FROM affiliate_statement_disputes
          WHERE id = $1 AND affiliate_program_id = $2 AND raised_by = $3`,
        [disputeId, programId, userId]
      );
      if (!row) return sendError(res, 404, 'Statement dispute not found');
      return sendError(res, 409, `Statement dispute is already ${row.status}`);
    }
    res.json({ success: true, data: serializeStatementDispute(withdrawn) });
  } catch (error) {
    logger.error('Error withdrawing affiliate statement dispute', { error });
    sendError(res, 500, 'Failed to withdraw statement dispute');
  }
}

// Approved earnings export (770): confirmed|paid commissions only.
// Pending commissions are not approved yet; void and disputed
// commissions never are. The export is scoped to the owner's program
// and rate-limited by the route's creditExportLimiter (10/hour/user).
async function exportApprovedEarnings(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');
    const { programId } = req.params;
    const program = await loadOwnedProgram(programId, userId);
    if (!program) return sendError(res, 404, 'Program not found');
    const { rows } = await pool.query(
      `SELECT c.id, c.order_id, c.commission_cents, c.commission_rate,
              c.status, c.created_at, c.payout_id, c.attribution_kind,
              COALESCE(p.name, '') AS product_name,
              ap.payout_reference
         FROM affiliate_commissions c
         LEFT JOIN marketplace_products p ON p.id = c.product_id
         LEFT JOIN affiliate_payouts ap ON ap.id = c.payout_id
        WHERE c.affiliate_program_id = $1 AND c.status IN ('confirmed', 'paid')
        ORDER BY c.created_at ASC, c.id ASC`,
      [programId]
    );
    const header = ['commission_id', 'order_id', 'product_name', 'commission_cents', 'commission_rate', 'status', 'earned_at', 'payout_id', 'payout_reference', 'payable', 'not_payable_reason'];
    const lines = [csvRow(header)];
    for (const row of rows) {
      lines.push(csvRow([
        row.id,
        row.order_id,
        row.product_name,
        // Plain numbers stay numeric (csvRow allowNumeric), so the
        // amount column is a number, never a formula carrier.
        row.commission_cents,
        row.commission_rate,
        row.status,
        row.created_at ? new Date(row.created_at).toISOString() : '',
        row.payout_id == null ? '' : row.payout_id,
        row.payout_reference || '',
        // PART-A3: legacy buyer-rebate rows are history, never approved
        // earnings; label them in the export instead of implying payable.
        row.attribution_kind !== 'legacy_buyer_rebate' ? 'yes' : 'no',
        row.attribution_kind === 'legacy_buyer_rebate' ? 'legacy_buyer_rebate_not_payable' : '',
      ], { allowNumeric: true }));
    }
    const filename = `affiliate-earnings-${programId}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(lines.join('\r\n') + '\r\n');
  } catch (error) {
    logger.error('Error exporting affiliate approved earnings', { error });
    sendError(res, 500, 'Failed to export approved earnings');
  }
}

async function getAffiliateCommissions(req, res) {
  try {
    const userId = req.user?.id;
    const { programId } = req.params;
    const { status, skip = 0, limit = 50 } = req.query;

    if (!userId) return sendError(res, 401, 'Unauthorized');

    // G15-A15 (D-916): limit/skip arrive as raw query strings — a
    // non-numeric limit used to 500 the endpoint, and a huge limit
    // returned everything. Validate them strictly (400 on garbage)
    // and clamp the limit to the owner-list max of 200.
    const parsedLimit = Number(limit);
    const parsedSkip = Number(skip);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
      return sendValidationError(res, { limit: 'Limit must be a whole number between 1 and 200' });
    }
    if (!Number.isInteger(parsedSkip) || parsedSkip < 0) {
      return sendValidationError(res, { skip: 'Skip must be a whole number of 0 or more' });
    }
    const cappedLimit = Math.min(parsedLimit, 200);

    // Verify program belongs to user
    const program = await pool.query(
      'SELECT * FROM affiliate_programs WHERE id = $1 AND helper_id = $2',
      [programId, userId]
    );

    if (!program.rows.length) return sendError(res, 404, 'Program not found');

    let query = `SELECT ac.*, mp.name as product_name FROM affiliate_commissions ac
                 JOIN marketplace_products mp ON ac.product_id = mp.id
                 WHERE ac.affiliate_program_id = $1`;
    const params = [programId];

    if (status) {
      query += ` AND ac.status = $${params.length + 1}`;
      params.push(status);
    }

    query += ` ORDER BY ac.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(cappedLimit, parsedSkip);

    const commissions = await pool.query(query, params);

    res.json({
      success: true,
      // AFF-01: legacy buyer-attributed rows are rebate history.
      // They stay visible with the reason they are not payable as
      // referrer commissions instead of reading as earnings.
      data: commissions.rows.map((row) => ({
        ...row,
        attribution_kind: row.attribution_kind || null,
        payable: row.attribution_kind !== 'legacy_buyer_rebate'
          && ['pending', 'confirmed'].includes(row.status)
          && row.payout_id == null,
        not_payable_reason: row.attribution_kind === 'legacy_buyer_rebate'
          ? 'legacy_buyer_rebate'
          : null,
      })),
    });
  } catch (error) {
    logger.error('Error fetching affiliate commissions', { error });
    sendError(res, 500, 'Failed to fetch commissions');
  }
}

async function getPayoutsSchedule(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');

    const payouts = await pool.query(
      `SELECT ap.*, aprg.program_type, aprg.helper_id
       FROM affiliate_payouts ap
       JOIN affiliate_programs aprg ON ap.affiliate_program_id = aprg.id
       WHERE aprg.helper_id = $1
       ORDER BY ap.period_start DESC
       LIMIT 100`,
      [userId]
    );

    res.json({
      success: true,
      data: payouts.rows
    });
  } catch (error) {
    logger.error('Error fetching payouts schedule', { error });
    sendError(res, 500, 'Failed to fetch payouts');
  }
}

function payoutReplayConflict() {
  return new AppError('Payout calculation could not be replayed with this request key', 409, 'affiliate_payout_idempotency_conflict');
}

// The idempotency index is global, but payout data is program-scoped. A
// matching key in another program produces one all-null row (a collision),
// not the other program's payout columns. Keep the original row shape and
// bigint strings for a valid same-program replay.
async function findScopedPayoutReplay(client, idempotencyKey, ownedProgramId) {
  const prior = await client.query(
    `SELECT scoped.*
       FROM affiliate_payouts keyed
       LEFT JOIN affiliate_payouts scoped
         ON scoped.id = keyed.id AND scoped.affiliate_program_id = $2
      WHERE keyed.idempotency_key = $1`,
    [idempotencyKey, ownedProgramId]
  );
  if (!prior.rows.length) return null;
  const row = prior.rows[0];
  if (!row || row.id == null || String(row.affiliate_program_id) !== String(ownedProgramId)) {
    throw payoutReplayConflict();
  }
  return row;
}

async function calculateAndCreatePayout(req, res, next) {
  try {
    const userId = req.user?.id;
    const { programId, periodStart, periodEnd } = req.body;

    if (!userId) {
      throw new AppError('Authentication required', 401, 'no_auth');
    }
    const fields = {};
    if (!programId) fields.programId = 'Program ID is required';
    if (!periodStart) fields.periodStart = 'Period start date is required';
    if (!periodEnd) fields.periodEnd = 'Period end date is required';
    if (Object.keys(fields).length > 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', fields);
    }

    // Verify program belongs to user
    const program = await pool.query(
      'SELECT * FROM affiliate_programs WHERE id = $1 AND helper_id = $2',
      [programId, userId]
    );

    if (!program.rows.length) {
      throw new AppError('Affiliate program not found', 404, 'program_not_found');
    }

    // Idempotency key: an explicit client key wins; otherwise a deterministic
    // key per (program, period) so a concurrent double-submit replays the
    // original payout instead of creating a duplicate.
    const headerKey = typeof req.get === 'function' ? req.get('Idempotency-Key') : null;
    const idempotencyKey = String(req.body.idempotencyKey || headerKey || '').trim()
      || `affiliate-payout:${programId}:${periodStart}:${periodEnd}`;

    const { payout, replayed, fraudScreen } = await withTransaction(pool, async (client) => {
      // Row-level claim: serialize concurrent calculate calls for this program
      // so two requests cannot read the same pending commission set.
      const lockedProgram = await client.query(
        'SELECT id FROM affiliate_programs WHERE id = $1 AND helper_id = $2 FOR UPDATE',
        [programId, userId]
      );
      if (!lockedProgram.rows.length) {
        throw new AppError('Affiliate program not found', 404, 'program_not_found');
      }
      const ownedProgramId = lockedProgram.rows[0].id;

      // Replay guard: only a payout for this currently owned program can
      // be replayed. A foreign key collision stops before fraud/claim work.
      const prior = await findScopedPayoutReplay(client, idempotencyKey, ownedProgramId);
      if (prior) {
        return { payout: prior, replayed: true };
      }

      // Calculate commissions for the period inside the claim, so a concurrent
      // request cannot observe the same pending rows before they are marked.
      // Money-flows audit item 42: commissions on fully refunded orders
      // must not be claimed. The selection below carries the refund
      // exclusion and the uncomputable guard, and the claim update touches
      // only the ids the selection chose, so the row set cannot drift
      // between selection and claim the way a duplicated predicate could.
      // Decision Q2 (pro-rate): a partially refunded order contributes the
      // commission on the kept share only. Kept base = the row's product
      // sale amount minus the order's succeeded refunded amount (from
      // marketplace_transaction_refunds), recomputed with the same
      // half-up math the batch uses: (kept * rate_bps + 5000) / 10000 in
      // integer division, all values non-negative. The ::bigint cast on
      // the refund sum is load-bearing, not cosmetic: Postgres SUM over
      // bigint returns numeric, and without the cast the division would
      // go numeric and the payout total would come out fractional.
      // Rows with no succeeded
      // refund contribute their stored commission_cents unchanged. Claimed
      // rows keep their original commission_cents; the payout row carries
      // the pro-rated total actually paid. A row whose kept commission
      // cannot be computed exactly (succeeded refunds exist but the rate
      // or sale amount is NULL or negative) is left unclaimed for manual
      // handling by the shared guard below, never guessed. Note: an order
      // with several commission rows in one claim has the full order
      // refund subtracted from each row's base. That never overpays but
      // can underpay a multi-row partial refund; ops can adjust such a
      // payout, and the single-row case (the common one) is exact.
      // G15-B1 (D-901): the kept commission is recomputed from the
      // line's CURRENT fulfillment, not the sale stored at creation:
      // kept sale = the half-up fulfilled share of the line total,
      // minus succeeded refunds, floored at 0, times the rate with
      // the same half-up math the batch uses. A line fulfilled
      // further after creation pays the fuller share at claim; a line
      // still unfulfilled contributes 0. Rows whose line is gone fall
      // back to the old branches (refund pro-rate on the stored sale,
      // else stored cents). A row whose rate is NULL or negative
      // cannot be recomputed and is left unclaimed by the guard
      // below, never guessed.
      // G15-A3 + G15-A4 (D-902): the claim selects each candidate row's
      // kept commission (the same CASE as the old SUM, per row) and claims
      // only rows with kept > 0 in JS. A zero-kept row (zero fulfillment,
      // fully refunded) stays pending for a later claim instead of being
      // flipped to confirmed on a zero payout, and an empty or all-zero
      // set throws no_commissions before any payout row is written. The
      // SUM was node-pg numeric-as-string, so the old `=== 0` guard never
      // fired ("0" is truthy) and processPayout 422d the payout into a
      // pending-forever stranding; coercing to Number in JS closes it.
      // AFF-01: legacy buyer-attributed commissions are excluded
      // before the fraud screen, so they are never fraud-blocked as
      // self_purchase and never open a self fraud case. They are
      // counted and explained instead: rebate history, not payable
      // as referrer commissions. The appeal path is support.
      const { rows: legacyRows } = await client.query(
        `SELECT COUNT(*)::int AS n
           FROM affiliate_commissions ac
           JOIN affiliate_programs ap ON ap.id = ac.affiliate_program_id
           JOIN marketplace_orders mo ON mo.id = ac.order_id
          WHERE ac.affiliate_program_id = $1
            AND ac.status IN ('pending', 'confirmed')
            AND ac.payout_id IS NULL
            AND ac.created_at >= $2 AND ac.created_at < $3
            AND (ac.attribution_kind = 'legacy_buyer_rebate'
                 OR ap.helper_id = mo.customer_id)`,
        [programId, new Date(periodStart), new Date(periodEnd)]
      );
      const legacyRebateExcluded = Number(legacyRows[0]?.n || 0);

      const candidates = await client.query(
        `SELECT affiliate_commissions.id,
           affiliate_commissions.order_id,
           affiliate_commissions.disputed_decision,
           (CASE
             WHEN oi.order_id IS NULL THEN (
               CASE
                 WHEN EXISTS (
                   SELECT 1 FROM marketplace_transaction_refunds r
                   WHERE r.order_id = affiliate_commissions.order_id AND r.status = 'succeeded'
                 ) THEN (
                   GREATEST(
                     affiliate_commissions.product_sale_amount_cents - (
                       SELECT COALESCE(SUM(r2.amount_cents), 0)::bigint
                       FROM marketplace_transaction_refunds r2
                       WHERE r2.order_id = affiliate_commissions.order_id AND r2.status = 'succeeded'
                     ), 0
                   ) * (affiliate_commissions.commission_rate * 100)::bigint + 5000
                 ) / 10000
                 ELSE affiliate_commissions.commission_cents
               END
             )
             ELSE (
               GREATEST(
                 (oi.total_price_cents::bigint * oi.fulfilled_quantity::bigint * 2 + oi.quantity::bigint)
                   / (oi.quantity::bigint * 2)
                 - COALESCE((
                   SELECT SUM(r2.amount_cents)::bigint
                   FROM marketplace_transaction_refunds r2
                   WHERE r2.order_id = affiliate_commissions.order_id AND r2.status = 'succeeded'
                 ), 0),
                 0
               ) * (affiliate_commissions.commission_rate * 100)::bigint + 5000
             ) / 10000
           END) as kept_cents
         FROM affiliate_commissions
         LEFT JOIN marketplace_order_items oi
           ON oi.order_id = affiliate_commissions.order_id
          AND oi.product_id = affiliate_commissions.product_id
         JOIN affiliate_programs ap_claim
           ON ap_claim.id = affiliate_commissions.affiliate_program_id
         JOIN marketplace_orders mo_claim
           ON mo_claim.id = affiliate_commissions.order_id
         WHERE affiliate_commissions.affiliate_program_id = $1
         AND affiliate_commissions.attribution_kind IS DISTINCT FROM 'legacy_buyer_rebate'
         AND ap_claim.helper_id <> mo_claim.customer_id
         AND affiliate_commissions.status IN ($2, 'confirmed') AND affiliate_commissions.payout_id IS NULL
         AND affiliate_commissions.created_at >= $3 AND affiliate_commissions.created_at < $4
         AND NOT EXISTS (
           SELECT 1 FROM marketplace_orders mo
           WHERE mo.id = affiliate_commissions.order_id AND mo.status = 'refunded'
         )
         AND NOT (
           EXISTS (
             SELECT 1 FROM marketplace_transaction_refunds r
             WHERE r.order_id = affiliate_commissions.order_id AND r.status = 'succeeded'
           )
           AND (affiliate_commissions.commission_rate IS NULL
             OR affiliate_commissions.product_sale_amount_cents IS NULL
             OR affiliate_commissions.commission_rate < 0
             OR affiliate_commissions.product_sale_amount_cents < 0)
         )
         AND NOT EXISTS (
           SELECT 1 FROM marketplace_order_items oi2
           WHERE oi2.order_id = affiliate_commissions.order_id
             AND oi2.product_id = affiliate_commissions.product_id
             AND (affiliate_commissions.commission_rate IS NULL
               OR affiliate_commissions.commission_rate < 0)
         )`,
        [programId, 'pending', new Date(periodStart), new Date(periodEnd)]
      );

      // Kept can arrive as a numeric string (node-pg) or NULL when a row's
      // kept share cannot be computed; either way it is not claimable.
      // Number(null) is 0, so uncomputable rows fall out here too.
      const claimable = (candidates.rows || [])
        .map((row) => ({
          id: row.id,
          orderId: row.order_id,
          keptCents: Number(row.kept_cents),
          // PART-A2 (D-2322): an admin-released row carries its
          // clearance; the screen must not re-block what an admin
          // already decided, or release would be a dead end again.
          adminReleased: row.disputed_decision === 'released',
        }))
        .filter((row) => Number.isSafeInteger(row.keptCents) && row.keptCents > 0);

      // G15-A8 (D-907): the fraud screen gates the claim. Each claimable
      // row is screened with the transaction client (the detection reads
      // the order, the buyer's and affiliate's last-login IPs, and the
      // order's commissions; a fraud case opens on any flag, deduped by
      // sourceRef). A critical flag marks the row 'disputed' in this
      // transaction and excludes it from the payout — the row stays
      // visible for investigation instead of vanishing. A screen that
      // errors (null analysis) holds the row: unscreened money never
      // moves, and a later claim retries it. Non-critical flags claim
      // normally with the case already opened for review.
      const fraudScreen = { blocked: [], held: [], legacyRebateExcluded };
      const screenedClaimable = [];
      for (const row of claimable) {
        if (row.adminReleased) {
          screenedClaimable.push(row);
          continue;
        }
        let analysis = null;
        try {
          analysis = await detectAffiliateeFraud(row.orderId, userId, client);
        } catch (err) {
          logger.warn('Affiliate fraud screen failed; holding commission', { commissionId: row.id, error: err.message });
        }
        if (!analysis) {
          fraudScreen.held.push(row.id);
          continue;
        }
        if (analysis.should_block) {
          await client.query(
            `UPDATE affiliate_commissions SET status = 'disputed'
              WHERE id = $1::bigint AND status IN ('pending', 'confirmed') AND payout_id IS NULL`,
            [row.id]
          );
          fraudScreen.blocked.push(row.id);
          continue;
        }
        screenedClaimable.push(row);
      }
      const totalCommissionCents = screenedClaimable.reduce((sum, row) => sum + row.keptCents, 0);

      if (!screenedClaimable.length || totalCommissionCents === 0) {
        // AFF-04: the counts ride the error so the client can explain
        // exactly why nothing was payable, even though no payout row
        // was created. Blocked rows can be appealed through support.
        const code = legacyRebateExcluded > 0 && !claimable.length
          ? 'legacy_rebate_not_payable'
          : fraudScreen.blocked.length
            ? 'commissions_blocked_fraud_screen'
            : fraudScreen.held.length
              ? 'commissions_held_for_review'
              : 'no_commissions';
        throw new AppError(
          'No commissions to payout for this period',
          400,
          code,
          {
            fraudScreen: {
              blocked: fraudScreen.blocked.length,
              held: fraudScreen.held.length,
              legacyRebateExcluded,
            },
            appealPath: '/support',
          }
        );
      }

      const payoutResult = await client.query(
        `INSERT INTO affiliate_payouts
         (affiliate_program_id, period_start, period_end, total_commission_cents, commission_count, status, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
         RETURNING *`,
        [programId, periodStart, periodEnd, totalCommissionCents, screenedClaimable.length, 'pending', idempotencyKey]
      );

      let row = payoutResult.rows[0];
      if (!row) {
        // Another transaction inserted the same global key. Re-check the
        // scope exactly as on the early replay path; any mismatch (or a
        // vanished row) rolls back rather than exposing another payout.
        const raced = await findScopedPayoutReplay(client, idempotencyKey, ownedProgramId);
        if (!raced) throw payoutReplayConflict();
        return { payout: raced, replayed: true };
      }

      const payoutId = row.id;

      // Update commissions to reference payout, stamping each row's counted
      // kept share (G15-A3, D-902) so a later refund void subtracts exactly
      // what the payout counted. The update touches only the ids the
      // selection above chose, so the row set cannot drift from it the way
      // a duplicated predicate could (money-flows audit item 42); the
      // status/payout guard plus the row-count check fail the transaction
      // closed if a concurrent void or claim moved one of the rows first.
      const valuePlaceholders = screenedClaimable
        .map((_, i) => `($${2 + i * 2}::bigint, $${3 + i * 2}::bigint)`)
        .join(', ');
      const valueParams = screenedClaimable.flatMap((row) => [row.id, row.keptCents]);
      const claimed = await client.query(
        `UPDATE affiliate_commissions ac
         SET payout_id = $1, status = 'confirmed', claimed_kept_cents = v.kept_cents
         FROM (VALUES ${valuePlaceholders}) AS v(id, kept_cents)
         WHERE ac.id = v.id AND ac.status IN ('pending', 'confirmed') AND ac.payout_id IS NULL`,
        [payoutId, ...valueParams]
      );
      if (claimed.rowCount !== screenedClaimable.length) {
        throw new AppError('Payout claim raced with a concurrent change', 409, 'affiliate_payout_state_changed');
      }

      // Update program totals
      await client.query(
        `UPDATE affiliate_programs
         SET total_commission_cents = total_commission_cents + $1,
             pending_cents = pending_cents + $1
         WHERE id = $2`,
        [totalCommissionCents, programId]
      );

      return { payout: row, replayed: false, fraudScreen };
    });

    logger.info('Payout calculated', { payoutId: payout.id, total: payout.total_commission_cents, replayed });

    res.json({
      success: true,
      data: payout,
      replayed: Boolean(replayed),
      // G15-A8 (D-907): the claim reports what the fraud screen held
      // back, so the affiliate sees why a row is missing from the payout
      // instead of silently losing it.
      ...(fraudScreen
        ? {
            fraudScreen: {
              ...fraudScreen,
              counts: {
                blocked: fraudScreen.blocked.length,
                held: fraudScreen.held.length,
                legacyRebateExcluded: fraudScreen.legacyRebateExcluded || 0,
              },
              appealPath: '/support',
            },
          }
        : {}),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Review P3-787: affiliate payouts are an admin money move.
 *
 * - Only an admin with the financials grant can process (route guard).
 * - Money goes to the program owner's Stripe Connect account through a
 *   transfer (the platform-balance `payouts.create` call could never reach a
 *   user and was always rejected).
 * - Transfers settle synchronously, so the payout ends `completed` (and its
 *   commissions `paid`) or `failed` (commissions re-queued to `pending`).
 * - A payout stuck `processing` (crash after Stripe) can be re-run; the
 *   per-payout idempotency key returns the original transfer.
 */
const STALE_PROCESSING_MINUTES = 10;

// ADM-016: the money-movement core of processPayout, shared by the
// controller (below-threshold, single approval) and the dual-approval
// executor (above-threshold, second admin). Returns the updated payout row.
async function runAffiliatePayout({ payoutId, adminId, req, skipDualApproval = false, expectedAmountCents = null }) {
  try {
    // Prefer explicit params (dual-approval executor path); fall back to the
    // request for the direct controller path.
    const effectiveAdminId = adminId || req?.user?.id;
    const effectivePayoutId = payoutId || req?.params?.payoutId;
    if (!effectiveAdminId) {
      throw new AppError('Authentication required', 401, 'no_auth');
    }
    if (!stripe) {
      throw new AppError('Payout processing is not configured', 503, 'stripe_not_configured');
    }
    // Rebind for the rest of the function body.
    payoutId = effectivePayoutId;
    adminId = effectiveAdminId;

    const { rows: [payout] } = await pool.query(
      `SELECT ap.*, aprg.helper_id AS owner_id
         FROM affiliate_payouts ap
         JOIN affiliate_programs aprg ON ap.affiliate_program_id = aprg.id
        WHERE ap.id = $1`,
      [payoutId]
    );
    if (!payout) {
      throw new AppError('Payout not found', 404, 'payout_not_found');
    }

    // ADM-016: every payout queues for a second admin (forceQueue) instead
    // of moving money on this single approval. The executor re-runs with
    // skipDualApproval: true. The queued amount is the payable net, the
    // same figure the legacy route and the Stripe transfer use.
    const payableCents = affiliatePayableCents(payout);
    if (!skipDualApproval) {
      const { requestMoneyMovementApproval } = require('../services/dualApprovalService');
      const gate = await requestMoneyMovementApproval({
        movementType: 'affiliate_payout',
        forceQueue: true,
        referenceKey: `affiliate-payout:${payoutId}`,
        amountCents: payableCents,
        currencyCode: 'USD',
        requestedBy: adminId,
        idempotencyKey: req.get?.('Idempotency-Key') || `affiliate-payout-process-${payoutId}`,
        payload: { payoutId, makerAdminId: adminId, expectedAmountCents: payableCents },
      });
      if (gate.queued) {
        return { dualApproval: gate };
      }
    } else if (skipDualApproval && Number.isSafeInteger(expectedAmountCents)
      && expectedAmountCents !== payableCents) {
      // Pentest fix (TOCTOU): a checker must never execute a payout whose
      // payable amount changed after the maker queued it. Mirrors the
      // food-refund state-change check; the throw leaves the approval
      // pending for a safe retry instead of moving the wrong amount.
      throw new AppError('Payout amount changed since approval request', 409, 'affiliate_payout_state_changed');
    }
    if (!Number.isSafeInteger(payableCents) || payableCents <= 0) {
      throw new AppError('The payout amount is not valid.', 422, 'invalid_payout_amount');
    }

    const { rows: [connect] } = await pool.query(
      `SELECT stripe_account_id, payouts_enabled FROM connect_accounts
        WHERE user_id = $1 AND stripe_account_id IS NOT NULL
        ORDER BY updated_at DESC NULLS LAST LIMIT 1`,
      [payout.owner_id]
    );
    if (!connect?.stripe_account_id || connect.payouts_enabled !== true) {
      throw new AppError('The affiliate has no payout-ready Stripe account', 400, 'no_payout_account');
    }

    const { rows: [owner] } = await pool.query(
      `SELECT w9_completed, didit_status, didit_verified_at
         FROM users
        WHERE id = $1 AND is_active = TRUE
        LIMIT 1`,
      [payout.owner_id]
    );
    if (!owner?.w9_completed || owner.didit_status !== 'verified' || !isDiditVerificationFresh(owner.didit_verified_at)) {
      throw new AppError('The affiliate must have current tax identity and identity verification before payout', 403, 'affiliate_tax_identity_required');
    }
    await assertSanctionsClear(pool, {
      subjectType: 'customer',
      subjectId: payout.owner_id,
      context: { operation: 'affiliate_payout', payoutId: String(payoutId) },
    });

    // Claim: pending, or processing that has been stuck long enough to be a
    // crashed attempt (the idempotency key makes the re-run safe).
    // Money-flows audit: the affiliate payout entry honors the credit-rail
    // kill switch like every other fiat path (2026-10-05 policy). Fail
    // closed while the rail is off or frozen, before claiming or moving
    // money.
    await assertCreditRailEnabled(pool);
    const claim = await pool.query(
      `UPDATE affiliate_payouts
          SET status = 'processing', updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
          AND (status = 'pending'
               OR (status = 'processing' AND updated_at < NOW() - make_interval(mins => $2)))
        RETURNING *`,
      [payoutId, STALE_PROCESSING_MINUTES]
    );
    if (!claim.rows.length) {
      throw new AppError('Payout already processed or in progress', 409, 'invalid_payout_state');
    }
    const amountCents = affiliatePayableCents(claim.rows[0]);
    if (amountCents !== payableCents) {
      throw new AppError('Payout amount changed since approval request', 409, 'affiliate_payout_state_changed');
    }

    let transfer;
    try {
      // Through the payout rail registry (the only provider-transfer
      // door). Canonical per-payout idempotency key: if a processor
      // crashes after the provider accepts the transfer but before
      // commit, the stale-processing re-claim dedupes at the provider
      // instead of creating a second transfer. The rail also refuses a
      // reference-less provider response, so a successful call alone
      // never settles the payout.
      transfer = await payoutRails.executeTransfer({
        purpose: 'affiliate_payout',
        stripe,
        amountMinor: amountCents,
        currency: 'usd',
        destinationAccountId: connect.stripe_account_id,
        transferGroup: `affiliate_payout_${payoutId}`,
        metadata: { affiliate_payout_id: String(payoutId), affiliate_program_id: String(payout.affiliate_program_id) },
        idempotencyKey: `affiliate-payout:${payoutId}`,
        referenceError: { message: 'Stripe transfer response did not include a transfer id' },
      });
    } catch (stripeError) {
      logger.error('Affiliate transfer failed', { payoutId, error: stripeError.message });
      // Terminal failure: re-queue the commissions so a new payout can pick them up.
      await withTransaction(pool, async (client) => {
        await client.query(
          `UPDATE affiliate_payouts SET status = 'failed', failed_reason = $1, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2`,
          [String(stripeError.message || 'transfer_failed').slice(0, 500), payoutId]
        );
        await client.query(
          `UPDATE affiliate_commissions SET status = 'pending', payout_id = NULL
            WHERE payout_id = $1 AND status = 'confirmed'`,
          [payoutId]
        );
        await client.query(
          `UPDATE affiliate_programs SET pending_cents = GREATEST(pending_cents - $1, 0),
                  total_commission_cents = GREATEST(total_commission_cents - $1, 0)
            WHERE id = $2`,
          [amountCents, payout.affiliate_program_id]
        );
      }, 'affiliate_payout_failed');
      throw new AppError('Failed to process payout through payment processor', 502, 'stripe_error');
    }

    const updated = await withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `UPDATE affiliate_payouts
            SET status = 'completed', payout_method = 'stripe_connect_transfer', payout_reference = $1,
                payment_processor = 'stripe', sent_at = COALESCE(sent_at, CURRENT_TIMESTAMP),
                received_at = CURRENT_TIMESTAMP, net_payout_cents = $2, updated_at = CURRENT_TIMESTAMP
          WHERE id = $3 AND status = 'processing'
          RETURNING *`,
        [transfer.id, amountCents, payoutId]
      );
      if (!rows.length) return null;
      await client.query(
        `UPDATE affiliate_commissions SET status = 'paid', paid_at = CURRENT_TIMESTAMP
          WHERE payout_id = $1 AND status = 'confirmed'`,
        [payoutId]
      );
      await client.query(
        `UPDATE affiliate_programs
            SET pending_cents = GREATEST(pending_cents - $1, 0),
                total_paid_cents = total_paid_cents + $1
          WHERE id = $2`,
        [amountCents, payout.affiliate_program_id]
      );
      // Money-flows audit: record the provider movement in
      // payout_transactions like the legacy admin route does, keyed on the
      // canonical per-payout Stripe idempotency key, so the settlement
      // reconciliation sweep sees transfers from both processors.
      // completed_at is stamped here because the row is born completed;
      // the payout_transactions trigger backstops any other writer.
      await client.query(
        `INSERT INTO payout_transactions (payout_id, transaction_status, idempotency_key, external_transaction_id, completed_at)
         VALUES ($1, 'completed', $2, $3, CURRENT_TIMESTAMP)
         ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
        [payoutId, `affiliate-payout:${payoutId}`, transfer.id]
      );
      await logAdminAction({
        client,
        adminId,
        action: 'affiliate_payout_processed',
        targetType: 'affiliate_payout',
        targetId: payoutId,
        // Payout ids are bigserials, never UUIDs: without this the row
        // lands with target_id NULL and audit-by-target queries miss it.
        targetBigint: payoutId,
        description: `Affiliate payout ${payoutId} transferred via Stripe (${transfer.id})`,
        before: { status: payout.status },
        after: { status: 'completed', transferId: transfer.id, amountCents, destination: connect.stripe_account_id },
        req,
        throwOnError: true,
      });
      return rows[0];
    }, 'affiliate_payout_completed');

    logger.info('Affiliate payout transferred', { payoutId, transferId: transfer.id });
    // Notifications audit item 54: the affiliate was never told a payout
    // was processed. Notify through the shared sendNotification path
    // (in-app row + email leg via emailTypes) once the settlement is
    // durable; a notify failure is logged and never fails the payout.
    // This sits in runAffiliatePayout (not processPayout) so the
    // dual-approval executor path notifies too. A null settle (the row
    // left 'processing' concurrently) notifies nobody: nothing settled.
    if (updated) {
      try {
        const result = await sendNotification({
          userId: payout.owner_id,
          type: 'affiliate_payout_processed',
          data: {
            payout_id: payoutId,
            amount_cents: amountCents,
            transfer_id: transfer.id,
            params: { payoutId },
          },
          action_url: '/affiliate',
          idempotencyKey: `affiliate-payout:processed:${payoutId}`,
        });
        // Notifications audit item 54: the void half records an incident
        // on { success: false } (N6, affiliatePayoutVoidOnRefund.js), but
        // this half discarded the result entirely, so a failed
        // processed-payout notice was invisible. Same shape: warn, then a
        // deduped incident, so a stuck provider is visible to an operator.
        // The payout itself stays settled; only the notice failed.
        if (result && result.success !== true) {
          logger.warn('Failed to notify affiliate of processed payout', { payoutId, error: result.error || 'send_failed' });
          try {
            await require('../services/incidentStore').recordIncident({
              type: 'affiliate_payout_processed_notice_failed',
              severity: 'medium',
              message: `Affiliate processed-payout notice failed for payout ${payoutId}`,
              dedupeKey: `affiliate-processed-notify:${payoutId}`,
              details: { payoutId, error: result.error || 'send_failed' },
            });
          } catch (incidentError) {
            logger.warn('Affiliate processed notice incident failed', { payoutId, error: incidentError.message });
          }
        }
      } catch (err) {
        logger.warn('Failed to notify affiliate of processed payout', { payoutId, error: err.message });
      }
    }
    return updated;
  } catch (error) {
    // Fail closed: logAdminAction inside the settle transaction already
    // throws (throwOnError), so audit gaps roll back instead of hiding.
    throw error;
  }
}

async function processPayout(req, res, next) {
  try {
    const adminId = req.user?.id;
    const { payoutId } = req.params;
    if (!adminId) {
      throw new AppError('Authentication required', 401, 'no_auth');
    }
    if (!stripe) {
      throw new AppError('Payout processing is not configured', 503, 'stripe_not_configured');
    }
    const updated = await runAffiliatePayout({ payoutId, adminId, req });
    // ADM-016: queued for dual approval — no money moved yet.
    if (updated && updated.dualApproval) {
      const { sendMoneyMovementGateResult } = require('../utils/dualApprovalHttp');
      return sendMoneyMovementGateResult(res, updated.dualApproval);
    }
    res.json({ success: true, data: updated });
  } catch (error) {
    next(error);
  }
}

// Audit fix (auth finding 15, UI track): the maker side of affiliate payout
// processing had no admin surface at all: no list endpoint and no page, so
// payouts could only be processed via raw API calls. This admin-only list
// mirrors PayoutController.getPayouts' query shape but WITHOUT the helper
// scoping: an admin sees every program's payouts. The requireAdmin +
// view_financials guard on the route is what keeps a user-scoped caller
// from widening their own view; the handler itself trusts nothing from the
// caller beyond the validated status filter and pagination.
const ADMIN_PAYOUT_STATUSES = new Set(['pending', 'processing', 'completed', 'failed', 'reversed']);

async function listAdminPayouts(req, res) {
  try {
    const { status, limit = 20, offset = 0 } = req.query;
    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const parsedOffset = Math.max(parseInt(offset, 10) || 0, 0);
    if (status && !ADMIN_PAYOUT_STATUSES.has(status)) {
      return sendValidationError(res, { status: 'Unknown status' });
    }

    const params = [];
    let query = `
      SELECT
        ap.*,
        u.first_name AS affiliate_first_name,
        u.last_name AS affiliate_last_name
      FROM affiliate_payouts ap
      LEFT JOIN affiliate_programs apg ON apg.id = ap.affiliate_program_id
      LEFT JOIN users u ON apg.helper_id = u.id
      WHERE 1 = 1
    `;
    if (status) {
      params.push(status);
      query += ` AND ap.status = $${params.length}`;
    }
    query += ` ORDER BY ap.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(parsedLimit, parsedOffset);

    const result = await pool.query(query, params);
    const countParams = status ? [status] : [];
    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total FROM affiliate_payouts${status ? ' WHERE status = $1' : ''}`,
      countParams
    );

    // The payable figure is the same canonical amount the process routes
    // and the step-up challenge bind to (net wins, else gross minus fee).
    const payouts = result.rows.map((row) => ({ ...row, payable_cents: affiliatePayableCents(row) }));
    res.json({
      success: true,
      payouts,
      pagination: {
        limit: parsedLimit,
        offset: parsedOffset,
        total: countResult.rows[0] ? countResult.rows[0].total : payouts.length,
      },
    });
  } catch (error) {
    logger.error('Error listing affiliate payouts for admin', { error });
    sendError(res, 500, 'Failed to list payouts');
  }
}

// Audit fix (auth finding 15, issuance track): the maker step-up on the
// affiliate process route needs an issue path. Domain 6 finding 6
// (2026-11-13): affiliate_payout_process is a TOTP action now (the maker
// proof was email OTP while the checker proof is TOTP), so this
// dedicated endpoint issues a TOTP challenge with the payout's payable
// amount, the same canonical figure (utils/affiliatePayableCents) the
// process routes and the dual-approval gate use, so issue and verify
// agree by construction. A missing payout 404s; a non-positive payable
// amount fails closed inside issueStepupChallenge.
async function issueProcessStepupChallenge(req, res, next) {
  try {
    const adminId = req.user?.id;
    if (!adminId) {
      throw new AppError('Authentication required', 401, 'no_auth');
    }
    const { payoutId } = req.params;
    const { rows: [payout] } = await pool.query(
      'SELECT * FROM affiliate_payouts WHERE id = $1',
      [payoutId]
    );
    if (!payout) {
      throw new AppError('Payout not found', 404, 'payout_not_found');
    }
    const { challenge, delivery } = await issueStepupChallenge({
      actorUserId: adminId,
      actorEmail: req.user?.email,
      actionType: 'affiliate_payout_process',
      amountCents: affiliatePayableCents(payout),
      currencyCode: 'USD',
      // ADMIN-B1: bound to this payout record, not any same-amount payout.
      subjectType: 'affiliate_payout',
      subjectId: String(payout.id),
    });
    res.status(201).json({
      challenge: {
        id: challenge.id,
        actionType: challenge.actionType,
        amountCents: challenge.amountCents,
        currencyCode: challenge.currencyCode,
        expiresAt: challenge.expiresAt,
      },
      delivery,
    });
  } catch (error) {
    next(error);
  }
}

async function getAffiliateStats(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return sendError(res, 401, 'Unauthorized');

    // G15-A16 (D-903): program totals must be aggregated over
    // affiliate_programs alone. The old query SUMmed them over a LEFT JOIN
    // affiliate_commissions, so each program's lifetime/paid/pending
    // totals were multiplied by its commission count (only the COUNTs used
    // DISTINCT). Conversions are counted in a separate scalar subquery.
    const stats = await pool.query(
      `SELECT
        p.total_programs,
        p.lifetime_commission_cents,
        p.total_paid_cents,
        p.pending_cents,
        (SELECT COUNT(DISTINCT ac.order_id)
           FROM affiliate_commissions ac
           JOIN affiliate_programs ap2 ON ap2.id = ac.affiliate_program_id
          WHERE ap2.helper_id = $1) as total_conversions
       FROM (
         SELECT COUNT(*) as total_programs,
                COALESCE(SUM(total_commission_cents), 0) as lifetime_commission_cents,
                COALESCE(SUM(total_paid_cents), 0) as total_paid_cents,
                COALESCE(SUM(pending_cents), 0) as pending_cents
           FROM affiliate_programs
          WHERE helper_id = $1
       ) p`,
      [userId]
    );

    res.json({
      success: true,
      data: stats.rows[0] || { total_programs: 0, lifetime_commission_cents: 0, total_paid_cents: 0, pending_cents: 0, total_conversions: 0 }
    });
  } catch (error) {
    logger.error('Error fetching affiliate stats', { error });
    sendError(res, 500, 'Failed to fetch stats');
  }
}

// ── Existing-customer claim + disputed-commission release ──────────
// PART-A1 (D-2319..D-2321): a signed-in existing customer explicitly
// claims the partner whose link brought them; the service enforces
// consent-by-tap, first-touch, and the signup guards. PART-A2
// (D-2322..D-2324): an admin releases a fraud-screened ('disputed')
// commission back to 'confirmed' for the normal payout claim, or
// voids it terminally. The decision itself moves no money, requires
// a note, is audited in the same transaction, and notifies the
// partner. Release records the clearance the claim screen honors.
async function claimReferralAttribution(req, res) {
  const userId = req.user?.id;
  if (!userId) return sendError(res, 401, 'Unauthorized');
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  if (!isValidReferralLinkCode(code)) {
    return sendError(res, 404, 'Referral link not found', 'referral_link_not_found');
  }
  try {
    const { attribution, alreadyClaimed } = await claimExistingCustomerAttribution(pool, {
      linkCode: code,
      userId,
    });
    res.status(alreadyClaimed ? 200 : 201).json({
      success: true,
      data: { ...serializeReferralAttribution(attribution), alreadyClaimed },
    });
  } catch (error) {
    if (error?.statusCode) return sendError(res, error.statusCode, error.message, error.code);
    logger.error('Error claiming existing-customer attribution', { error });
    sendError(res, 500, 'Failed to claim partner attribution');
  }
}

const DISPUTED_COMMISSION_FILTERS = ['disputed', 'released', 'voided'];

function serializeDisputedCommission(row) {
  return {
    id: row.id,
    orderId: row.order_id,
    affiliateProgramId: row.affiliate_program_id,
    programType: row.program_type,
    partnerId: row.helper_id,
    partnerFirstName: row.partner_first_name || null,
    commissionCents: Number(row.commission_cents),
    status: row.status,
    decision: row.disputed_decision || null,
    decidedBy: row.disputed_decided_by || null,
    decidedAt: row.disputed_decided_at || null,
    decisionNote: row.disputed_decision_note || null,
    createdAt: row.created_at,
  };
}

async function listAdminDisputedCommissions(req, res) {
  try {
    const status = req.query?.status || 'disputed';
    if (!DISPUTED_COMMISSION_FILTERS.includes(status)) {
      return sendValidationError(res, { status: 'Status must be disputed, released, or voided' });
    }
    const where = status === 'disputed'
      ? `ac.status = 'disputed'`
      : `ac.disputed_decision = $1`;
    const params = status === 'disputed' ? [] : [status];
    const { rows } = await pool.query(
      `SELECT ac.*, ap.program_type, ap.helper_id,
              u.first_name AS partner_first_name
         FROM affiliate_commissions ac
         JOIN affiliate_programs ap ON ap.id = ac.affiliate_program_id
         JOIN users u ON u.id = ap.helper_id
        WHERE ${where}
        ORDER BY ac.created_at DESC
        LIMIT 200`,
      params
    );
    res.json({ success: true, data: rows.map(serializeDisputedCommission) });
  } catch (error) {
    logger.error('Error listing admin disputed commissions', { error });
    sendError(res, 500, 'Failed to list disputed commissions');
  }
}

async function decideDisputedCommission(req, res) {
  const adminId = req.user?.id;
  if (!adminId) return sendError(res, 401, 'Unauthorized');
  const { commissionId } = req.params;
  const { decision, note } = req.body || {};
  if (!['released', 'voided'].includes(decision)) {
    return sendValidationError(res, { decision: 'Decision must be released or voided' });
  }
  // D-2323: a money decision always carries its reason.
  if (typeof note !== 'string' || note.trim().length < 1 || note.trim().length > 500) {
    return sendValidationError(res, { note: 'A decision note of 1 to 500 characters is required' });
  }
  try {
    const decided = await withTransaction(pool, async (client) => {
      const { rows: [commission] } = await client.query(
        `SELECT ac.*, ap.helper_id
           FROM affiliate_commissions ac
           JOIN affiliate_programs ap ON ap.id = ac.affiliate_program_id
          WHERE ac.id = $1
          FOR UPDATE OF ac`,
        [commissionId]
      );
      if (!commission) {
        const err = new Error('Commission not found');
        err.statusCode = 404;
        throw err;
      }
      // Fail closed: only a still-disputed, never-claimed row can be
      // decided, exactly once. A paid/confirmed/void row is not
      // rewritable through this path.
      // No self-release: the partner who earns the commission can
      // never be the admin who clears it, even holding a grant.
      if (String(commission.helper_id) === String(adminId)) {
        const err = new Error('You cannot decide a disputed commission on your own partner program');
        err.statusCode = 403;
        throw err;
      }
      if (commission.status !== 'disputed' || commission.payout_id != null) {
        const err = new Error('Commission is not awaiting a disputed-commission decision');
        err.statusCode = 409;
        throw err;
      }
      const nextStatus = decision === 'released' ? 'confirmed' : 'void';
      const { rows: [updated] } = await client.query(
        `UPDATE affiliate_commissions
            SET status = $1,
                disputed_decision = $2,
                disputed_decided_by = $3,
                disputed_decided_at = NOW(),
                disputed_decision_note = $4
          WHERE id = $5 AND status = 'disputed' AND payout_id IS NULL
          RETURNING *`,
        [nextStatus, decision, adminId, note.trim(), commission.id]
      );
      if (!updated) {
        const err = new Error('Commission is not awaiting a disputed-commission decision');
        err.statusCode = 409;
        throw err;
      }
      await logAdminAction({
        client,
        adminId,
        action: 'affiliate_disputed_commission_decided',
        targetType: 'affiliate_commission',
        targetBigint: commission.id,
        description: `Disputed commission ${commission.id} ${decision} (${commission.commission_cents} cents)`,
        before: { status: 'disputed', commissionCents: Number(commission.commission_cents) },
        after: { status: nextStatus, decision, note: note.trim() },
        req,
        throwOnError: true,
      });
      return { ...updated, helper_id: commission.helper_id };
    }, 'affiliate_disputed_commission_decide');
    const { rows: [named] } = await pool.query(
      `SELECT ac.*, ap.program_type, ap.helper_id,
              u.first_name AS partner_first_name
         FROM affiliate_commissions ac
         JOIN affiliate_programs ap ON ap.id = ac.affiliate_program_id
         JOIN users u ON u.id = ap.helper_id
        WHERE ac.id = $1`,
      [decided.id]
    );
    res.json({ success: true, data: serializeDisputedCommission(named) });
    try {
      const result = await sendNotification({
        userId: decided.helper_id,
        type: 'affiliate_disputed_commission_decided',
        data: {
          commission_id: decided.id,
          decision,
          params: { decision },
        },
        action_url: '/affiliate',
        idempotencyKey: `affiliate-disputed-commission-decided:${decided.id}`,
      });
      if (result && result.success !== true) {
        logger.warn('Failed to notify partner of disputed commission decision', {
          commissionId: decided.id, error: result.error || 'send_failed',
        });
      }
    } catch (err) {
      logger.warn('Failed to notify partner of disputed commission decision', {
        commissionId: decided.id, error: err.message,
      });
    }
  } catch (error) {
    if (error?.statusCode === 403) return sendError(res, 403, error.message);
    if (error?.statusCode === 404) return sendError(res, 404, error.message);
    if (error?.statusCode === 409) return sendError(res, 409, error.message);
    logger.error('Error deciding disputed commission', { error });
    sendError(res, 500, 'Failed to decide disputed commission');
  }
}


module.exports = {
  getAffiliateProgram,
  getAffiliatePrograms,
  createAffiliateProgram,
  getEligibility,
  acceptTerms,
  setAffiliateId,
  listRateConfigs,
  setRateConfig,
  setProgramRate,
  rejectClosedProgramWrites,
  getOffboardingChecklist,
  closeAffiliateProgram,
  listReferralLinks,
  createReferralLink,
  renameReferralLink,
  archiveReferralLink,
  restoreReferralLink,
  previewReferralLink,
  previewReferralLinkPublic,
  listReferralAttributions,
  getReferralLinkOutcomes,
  reverseReferralAttribution,
  createCorrectionRequest,
  listCorrectionRequests,
  listAdminCorrectionRequests,
  decideCorrectionRequest,
  withdrawCorrectionRequest,
  claimReferralAttribution,
  listAdminDisputedCommissions,
  decideDisputedCommission,
  getReferralPerformance,
  listStatements,
  getStatementDetail,
  listAdjustments,
  createStatementDispute,
  listStatementDisputes,
  listAdminStatementDisputes,
  decideStatementDispute,
  withdrawStatementDispute,
  exportApprovedEarnings,
  listSupplierOrders,
  getSupplierOrderDetail,
  acceptSupplierOrder,
  declineSupplierOrder,
  shipSupplierOrder,
  fulfillSupplierOrderLines,
  raiseSupplierOrderDelay,
  resolveSupplierOrderDelay,
  createSupplierOrderEscalation,
  listSupplierOrderEscalations,
  listAdminSupplierOrderEscalations,
  resolveSupplierOrderEscalation,
  listSupplierReturns,
  getSupplierReturnDetail,
  approveSupplierReturn,
  declineSupplierReturn,
  receiveSupplierReturn,
  recordSupplierReturnReplacement,
  shipSupplierReturnReplacement,
  deliverSupplierReturnReplacement,
  createSupplierKit,
  listSupplierKits,
  getSupplierKitDetail,
  updateSupplierKit,
  archiveSupplierKit,
  restoreSupplierKit,
  addSupplierKitItem,
  updateSupplierKitItem,
  removeSupplierKitItem,
  recordSupplierKitSubstitution,
  supersedeSupplierKitSubstitution,
  getSupplierKitInventory,
  previewSupplierKitPublic,
  addKitToCart,
  listSupplierCatalogItems,
  getSupplierCatalogItemProfile,
  setSupplierCatalogItemStock,
  setSupplierCatalogItemLeadTime,
  getSupplierCatalogQuality,
  pauseSupplierCatalogItem,
  resumeSupplierCatalogItem,
  pauseSupplierKit,
  resumeSupplierKit,
  getAffiliateCommissions,
  getPayoutsSchedule,
  calculateAndCreatePayout,
  processPayout,
  runAffiliatePayout,
  listAdminPayouts,
  issueProcessStepupChallenge,
  getAffiliateStats
};

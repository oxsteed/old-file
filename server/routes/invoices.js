const { randomUUID } = require('crypto');
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { authenticate } = require('../middleware/auth');
const { requireSuperAdmin } = require('../middleware/adminAuth');
const { generalLimiter, strictLimiter, invoiceResendPerInvoiceLimiter, invoiceResendPerSenderLimiter } = require('../middleware/rateLimiter');
const { canWriteBusinessFinance } = require('../utils/businessOwnership');
const logger = require('../utils/logger');
const { logAdminAction } = require('../services/auditService');
const { sendBusinessInvoiceEmail } = require('../utils/businessInvoiceEmail');
const { listUserInvoices, getUserInvoiceById, listFinanceReadableBusinessIds } = require('../services/userInvoicesService');
// P3-9-F03: the super-admin endpoints below used to bypass every guard the
// business-side path enforces (immutability of paid/cancelled invoices,
// legal status transitions, already-paid rejection). They now apply the same
// helpers.
const {
  validateInvoiceUpdate,
  resolvePaymentDelta,
} = require('../utils/businessInvoiceHelpers');
const businessInvoiceCreditController = require('../controllers/businessInvoiceCreditController');
const businessInvoiceStripeConnectController = require('../controllers/businessInvoiceStripeConnectController');
const mobileController = require('../controllers/mobileController');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { issueBearerToken, withoutBearerToken } = require('../security/bearerTokens');
const serializeInvoice = (row) => withoutBearerToken(row, 'public_token', 'publicTokenOnFile'); // D-2823

// GET /api/invoices?view=issued|received|all
router.get('/', authenticate, generalLimiter, async (req, res) => {
  try {
    const limit  = Math.min(parseInt(req.query.limit, 10)  || 20, 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const status = req.query.status ? String(req.query.status) : null;
    const view = String(req.query.view || 'all').toLowerCase();

    const businessIds = await listFinanceReadableBusinessIds(req.user.id);
    const { invoices, total } = await listUserInvoices({
      userId: req.user.id,
      userEmail: req.user.email || '',
      view,
      status,
      limit,
      offset,
      businessIds,
    });

    res.json({
      success: true,
      invoices,
      total,
      limit,
      offset,
      view,
    });
  } catch (err) {
    logger.error('GET /api/invoices error', { err: err.message });
    res.status(500).json({ error: 'Failed to fetch invoices' });
  }
});

router.get('/:id/credit-payee-enrollment', authenticate, generalLimiter, businessInvoiceCreditController.getInvoiceCreditPayeeEnrollment);
router.get('/:id/credit-eligibility', authenticate, generalLimiter, businessInvoiceCreditController.getInvoiceCreditEligibility);
router.get('/:id/card-eligibility', authenticate, generalLimiter, businessInvoiceStripeConnectController.getInvoiceCardEligibility);
router.post(
  '/:id/pay-with-credit',
  strictLimiter,
  authenticate,
  rejectImpersonated,
  businessInvoiceCreditController.payInvoiceWithOxsteedCredit,
);
router.post(
  '/:id/payment-intent',
  strictLimiter,
  authenticate,
  rejectImpersonated,
  (req, res, next) => {
    req.params.invoiceId = req.params.id;
    return mobileController.createInvoicePaymentIntent(req, res, next);
  },
);
router.post(
  '/:id/confirm-payment',
  strictLimiter,
  authenticate,
  rejectImpersonated,
  (req, res, next) => {
    req.params.invoiceId = req.params.id;
    return mobileController.confirmInvoicePayment(req, res, next);
  },
);

router.get('/:id', authenticate, generalLimiter, async (req, res) => {
  try {
    const inv = await getUserInvoiceById({
      compositeId: req.params.id,
      userId: req.user.id,
      userEmail: req.user.email,
      role: req.user.role,
      businessIds: await listFinanceReadableBusinessIds(req.user.id),
    });
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });
    res.json({ success: true, invoice: serializeInvoice(inv) });
  } catch (err) {
    logger.error('GET /api/invoices/:id error', { err: err.message });
    res.status(500).json({ error: 'Failed to fetch invoice' });
  }
});

router.patch('/:id/mark-paid', authenticate, requireSuperAdmin, async (req, res) => {
  try {
    const { rows: [existing] } = await pool.query(
      'SELECT id, status, total, amount_paid, invoice_number FROM business_invoices WHERE id = $1',
      [req.params.id]
    );
    if (!existing) return res.status(404).json({ error: 'Invoice not found' });
    // P3-9-F03: same guards as the business-side payment path. Paid and
    // cancelled invoices are immutable, and an already fully-paid invoice
    // cannot be marked paid again. resolvePaymentDelta runs first so the
    // already-paid case keeps the business-side 409 semantics; the cancelled
    // rejection is stricter than business-side (fail closed: a voided
    // invoice must not be resurrected as paid).
    const paidAmount = resolvePaymentDelta(undefined, existing.total, existing.amount_paid);
    if (paidAmount.error) {
      const code = paidAmount.error.includes('fully paid') ? 409 : 400;
      return res.status(code).json({ error: paidAmount.error });
    }
    const immutabilityError = validateInvoiceUpdate(existing, {});
    if (immutabilityError) return res.status(400).json({ error: immutabilityError });
    const { rows: [inv] } = await pool.query(
      `UPDATE business_invoices
       SET status = 'paid', paid_at = COALESCE(paid_at, NOW()), amount_paid = total
       WHERE id = $1 AND status = $2::varchar(20)
         AND amount_paid IS NOT DISTINCT FROM $3::numeric
         AND total IS NOT DISTINCT FROM $4::numeric RETURNING *`,
      [req.params.id, existing.status, existing.amount_paid, existing.total]
    );
    if (!inv) return res.status(409).json({ error: 'The invoice changed. Reload before retrying.' });
    try {
      await logAdminAction({
        adminId: req.user.id,
        action: 'invoice_marked_paid',
        targetType: 'business_invoice',
        targetId: inv.id,
        description: `Invoice ${inv.invoice_number || inv.id} marked as paid`,
        before: { status: existing.status, amount_paid: existing.amount_paid },
        after: { status: 'paid', amount_paid: inv.amount_paid },
        req,
      });
    } catch (_) {}
    res.json({ success: true, invoice: serializeInvoice(inv) });
  } catch (err) {
    logger.error('PATCH /api/invoices/:id/mark-paid error', { err: err.message });
    res.status(500).json({ error: 'Failed to update invoice' });
  }
});

router.patch('/:id/status', authenticate, requireSuperAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    const valid = ['draft', 'sent', 'paid', 'overdue', 'cancelled', 'partial'];
    if (!status || !valid.includes(status)) {
      return res.status(400).json({ error: 'Valid status required', valid });
    }
    const { rows: [before] } = await pool.query(
      'SELECT id, status, sent_at, amount_paid FROM business_invoices WHERE id = $1',
      [req.params.id]
    );
    if (!before) return res.status(404).json({ error: 'Invoice not found' });
    // P3-9-F03: same transition guards as the business-side path. Paid and
    // cancelled invoices are immutable; a sent invoice cannot return to
    // draft, and 'paid' must go through the mark-paid endpoint so the
    // payment math (resolvePaymentDelta) is honored.
    // BO-12: this endpoint no longer sets 'paid' at all (the comment above
    // always said it must go through mark-paid), and a draft that was never
    // sent cannot jump to a paid, overdue or partial state.
    if (status === 'paid') {
      return res.status(400).json({ error: 'Use the mark-paid action to record a payment', code: 'use_mark_paid' });
    }
    if (before.status === 'draft' && !['draft', 'sent', 'cancelled'].includes(status)) {
      return res.status(400).json({ error: 'A draft invoice must be sent before it can be overdue or partially paid', code: 'invoice_draft_transition' });
    }
    const transitionError = validateInvoiceUpdate(before, { status });
    if (transitionError) return res.status(400).json({ error: transitionError });
    const { rows: [inv] } = await pool.query(
      `UPDATE business_invoices
          SET status = $1::varchar(20),
              paid_at = CASE
                WHEN $1::varchar(20) = 'paid' THEN COALESCE(paid_at, NOW())
                WHEN $1::varchar(20) IN ('sent', 'partial', 'overdue', 'draft') THEN NULL
                ELSE paid_at
              END,
              amount_paid = CASE
                WHEN $1::varchar(20) = 'paid' THEN total
                WHEN $1::varchar(20) IN ('sent', 'overdue', 'draft') AND status = 'paid' THEN 0
                ELSE amount_paid
              END
        WHERE id = $2 AND status = $3::varchar(20)
          AND amount_paid IS NOT DISTINCT FROM $4::numeric
          AND (sent_at IS NULL) = $5::boolean
        RETURNING *`,
      [status, req.params.id, before.status, before.amount_paid, before.sent_at == null]
    );
    if (!inv) return res.status(409).json({ error: 'The invoice changed. Reload before retrying.' });
    try {
      await logAdminAction({
        adminId: req.user.id,
        action: 'invoice_status_changed',
        targetType: 'business_invoice',
        targetId: inv.id,
        before: { status: before.status },
        after: { status },
        req,
      });
    } catch (_) {}
    res.json({ success: true, invoice: serializeInvoice(inv) });
  } catch (err) {
    logger.error('PATCH /api/invoices/:id/status error', { err: err.message });
    res.status(500).json({ error: 'Failed to update invoice' });
  }
});

router.post('/:id/resend-email', authenticate, generalLimiter, invoiceResendPerSenderLimiter, invoiceResendPerInvoiceLimiter, async (req, res) => {
  try {
    if (String(req.params.id).startsWith('tr-')) {
      return res.status(400).json({ error: 'Tool rental invoices use in-app delivery only' });
    }

    const inv = await getUserInvoiceById({
      compositeId: req.params.id,
      userId: req.user.id,
      userEmail: req.user.email,
      role: req.user.role,
      businessIds: await listFinanceReadableBusinessIds(req.user.id),
    });
    if (!inv || inv.invoice_kind !== 'business') {
      return res.status(404).json({ error: 'Invoice not found' });
    }
    if (inv.perspective === 'received' && !['admin', 'super_admin'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Only the invoice issuer can resend email' });
    }

    const isAdmin = ['admin', 'super_admin'].includes(req.user.role);
    const { rows: [full] } = await pool.query(
      `SELECT bi.*,
              u.preferred_language,
              COALESCE(
                NULLIF(TRIM(b.business_name), ''),
                NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), '')
              ) AS business_name
         FROM business_invoices bi
         LEFT JOIN businesses b ON b.id = bi.business_id
         LEFT JOIN users u ON u.id = bi.user_id
        WHERE bi.id = $1`,
      [inv.source_id]
    );
    if (!full) {
      return res.status(404).json({ error: 'Invoice not found' });
    }
    // BO-7: the issuer or a team member who may write the business's
    // finances (invoices.create) can resend; other members cannot.
    const isIssuer = String(full.user_id) === String(req.user.id);
    const isFinanceMember = !isIssuer && !isAdmin && full.business_id
      ? Boolean(await canWriteBusinessFinance(req.user.id, full.business_id))
      : false;
    if (!isAdmin && !isIssuer && !isFinanceMember) {
      return res.status(403).json({ error: 'Only the invoice issuer or a team member who manages invoices can resend email' });
    }

    if (!full.client_email) {
      return res.status(400).json({ error: 'Invoice has no client email address' });
    }

    // D-2823: the stored link is a hash and cannot be read back, so a
    // resend mints a fresh link. Rotation and delivery share one
    // transaction: if the email fails, the old link stays valid.
    const { token: publicToken, stored: storedPublicToken } = issueBearerToken();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [rotated] } = await client.query(
        `UPDATE business_invoices
            SET public_token = $2, sent_at = NOW(),
                status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END,
                updated_at = NOW()
          WHERE id = $1 AND status <> 'cancelled'
            AND client_email IS NOT DISTINCT FROM $3::text
            AND user_id = $4 AND business_id IS NOT DISTINCT FROM $5::integer
          RETURNING *`,
        [full.id, storedPublicToken, full.client_email, full.user_id, full.business_id]
      );
      if (!rotated) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Invoice cannot be resent in its current status' });
      }
      const emailResult = await sendBusinessInvoiceEmail({
        invoice: { ...rotated, public_token: publicToken },
        recipientEmail: rotated.client_email,
        issuerName: full.business_name || 'OxSteed',
        language: full.preferred_language || 'en',
        idempotencyKey: `business-invoice:resend:${full.id}:${randomUUID()}:${full.client_email.toLowerCase()}`,
      });
      if (!emailResult.success) {
        await client.query('ROLLBACK');
        return res.status(502).json({ error: 'Failed to deliver invoice email' });
      }
      await client.query('COMMIT');
    } catch (txErr) {
      try { await client.query('ROLLBACK'); } catch { /* preserve original */ }
      throw txErr;
    } finally {
      client.release();
    }

    res.json({ success: true, message: 'Invoice email sent successfully' });
  } catch (err) {
    logger.error('POST /api/invoices/:id/resend-email error', { err: err.message });
    res.status(500).json({ error: 'Failed to send invoice email' });
  }
});

module.exports = router;

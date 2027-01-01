// server/controllers/businessInvoiceController.js
// Invoice management for the Business Hub.
// Invoices track off-platform (and on-platform) billing so that all revenue
// flows into the Life Pulse regardless of how money was earned.

const pool   = require('../db');
const draftRequest=require('../utils/businessDraftRequest');
const {buildInvoiceDraftAmounts}=require('../utils/businessInvoiceDraftTerms');
const {userContactRead:contactRead}=require('../security/userContactRead');
async function invoiceRecipient(client,email){
 const address=String(email).toLowerCase();
 const lookup=contactRead.emailLookup(address);
 const {rows}=await client.query(contactRead.encrypted?`SELECT id, ${contactRead.project(['email'])} FROM users WHERE ${lookup.where} AND is_active=TRUE LIMIT 2`:'SELECT id FROM users WHERE email = $1 AND is_active = TRUE AND deleted_at IS NULL',lookup.params);
 if(contactRead.encrypted&&rows.length>1)throw new Error('Invoice recipient contact unavailable');
 return contactRead.encrypted?contactRead.hydrate(rows[0],['email'],{matchedEmail:address}):rows[0];
}
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const { canReadBusinessFinance, canWriteBusinessFinance } = require('../utils/businessOwnership');
const { normalizeBusinessHubCurrency, businessHubCurrencyMinorUnits, creditCurrencyMinorUnits } = require('../utils/businessHubCurrency');
const { parseLegacyAmount, invoiceLinkMinor, exactStoredCreditMinor } = require('../utils/businessInvoiceLinkAmount');
const { sendBusinessInvoiceEmail } = require('../utils/businessInvoiceEmail');
const { sendNotification } = require('../services/notificationService');
const { logAdminAction } = require('../services/auditService');
const { logBusinessAction } = require('../services/businessAuditLog');
const { isImpersonatedRequest } = require('../middleware/rejectImpersonated');
const {
  reviewError, requiredReviewVersion, assertReviewVersion, balanceOf, requestedAmount,
  canonicalProofReference, newPaymentProofBindingId, assertUnusedProof, requireBoundProof, appendProofUse, majorFromMinor,
} = require('../utils/businessInvoicePaymentReview');

const {
  round2,
  PUBLIC_VIEW_STATUSES,
  assertCreatableStatus,
  validateInvoiceEdit,
  validateLineItems,
  computeInvoiceTotals,
  resolvePaymentDelta,
} = require('../utils/businessInvoiceHelpers');
const {
  issueBearerToken, bearerTokenCandidates, withoutBearerToken,
} = require('../security/bearerTokens');

// D-2823: read-back serializers never return the stored public-token
// form. Plaintext exists only in the create/send response that minted
// it (shown once) and in the email that send delivers.
const serializeInvoice = (row) => withoutBearerToken(draftRequest.omitRequest(row), 'public_token', 'publicTokenOnFile');

// ── Generate human-readable invoice number ─────────────────────────────────────
// Format: BIZ-YYYY-NNNN where NNNN auto-increments per business
async function nextInvoiceNumber(client, bizId) {
  const { rows: [biz] } = await client.query(
    'UPDATE businesses SET invoice_seq = invoice_seq + 1 WHERE id = $1 RETURNING invoice_seq',
    [bizId]
  );
  const year = new Date().getFullYear();
  const seq  = String(biz.invoice_seq).padStart(4, '0');
  return `INV-${year}-${seq}`;
}

// ── List invoices for a business ──────────────────────────────────────────────
// GET /api/businesses/:id/invoices?status=sent&limit=50&offset=0
async function listInvoices(req, res) {
  try {
    const access = await canReadBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const { status, search, limit = 50, offset = 0, property_id: propertyId } = req.query;
    if(status&&!['draft','sent','partial','paid','overdue','cancelled'].includes(status))return res.status(400).json({error:'Invalid invoice status'});
    const safeLim = Math.max(1, Math.min(parseInt(limit) || 50, 100));
    const safeOff = Math.min(1000000, Math.max(parseInt(offset) || 0, 0));

    const params = [access.id, safeLim + 1, safeOff];
    const statusClause = status ? `AND status = $4` : '';
    if (status) params.push(status);
    // G-17: filter invoices by property through the linked job. Invoices
    // with no job link carry no property and are excluded by the filter.
    let propertyClause = '';
    if (typeof propertyId === 'string' && /^[0-9a-f-]{36}$/i.test(propertyId)) {
      params.push(propertyId);
      propertyClause = `AND EXISTS (SELECT 1 FROM jobs j WHERE j.id = business_invoices.job_id AND j.property_id = $${params.length})`;
    }

    let searchClause='';
    if(typeof search==='string'&&search.trim()){
      params.push('%'+search.trim().slice(0,200)+'%');
      searchClause=`AND (invoice_number ILIKE $${params.length} OR client_name ILIKE $${params.length} OR client_company ILIKE $${params.length})`;
    }
    const { rows } = await pool.query(`
      SELECT id, invoice_number, client_name, client_email, client_company,
             status, issue_date, due_date, subtotal, total, amount_paid,
             invoice_tax_rate, currency_code, notes, job_id, sent_at, paid_at, created_at
      FROM business_invoices
      WHERE business_id = $1
        ${statusClause}
        ${propertyClause}
        ${searchClause}
      ORDER BY created_at DESC, id DESC
      LIMIT $2 OFFSET $3
    `, params);

    // Summary counts
    const { rows: [summary] } = await pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'draft')   AS draft,
        COUNT(*) FILTER (WHERE status = 'sent')    AS sent,
        COUNT(*) FILTER (WHERE status = 'paid')    AS paid,
        COUNT(*) FILTER (WHERE status = 'partial') AS partial,
        COUNT(*) FILTER (WHERE status = 'overdue') AS overdue,
        CASE WHEN COUNT(DISTINCT currency_code) FILTER (WHERE status IN ('sent','partial','overdue')) = 1
             AND COUNT(*) FILTER (WHERE status IN ('sent','partial','overdue') AND currency_code IS NULL) = 0
          THEN SUM(total - amount_paid) FILTER (WHERE status IN ('sent','partial','overdue'))
          WHEN COUNT(*) FILTER (WHERE status IN ('sent','partial','overdue')) = 0 THEN 0
          ELSE NULL END AS outstanding_total
      FROM business_invoices WHERE business_id = $1
    `, [access.id]);

    const { rows: outstandingByCurrency } = await pool.query(`
      SELECT currency_code, SUM(total - amount_paid)::text AS outstanding_total
        FROM business_invoices
       WHERE business_id = $1 AND status IN ('sent','partial','overdue')
       GROUP BY currency_code ORDER BY currency_code
    `, [access.id]);
    const hasMore = rows.length > safeLim;
    return res.json({ invoices: rows.slice(0, safeLim).map(row => ({ ...row, currencyMinorUnits: businessHubCurrencyMinorUnits(row.currency_code) })), summary: {
      ...summary, outstandingByCurrency: outstandingByCurrency.map(row => ({ ...row, currencyMinorUnits: businessHubCurrencyMinorUnits(row.currency_code) })), scope: 'all_business_invoices',
    }, pagination: { limit: safeLim, offset: safeOff, hasMore, nextOffset: hasMore ? safeOff + safeLim : null } });
  } catch (err) {
    logger.error('listInvoices error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load invoices' });
  }
}

// A short-lived optimistic concurrency check for the Hub's payment dialog.
// PostgreSQL changes xmin on each committed row replacement, including proof
// changes within the same millisecond. This is never an authorization check.
const paymentReviewVersion = "id::text || '.' || xmin::text";
async function reviewedInvoice(client, access, req) {
  const { rows: [row] } = await client.query(
    `SELECT *, ${paymentReviewVersion} AS payment_review_version
       FROM business_invoices WHERE id = $1 AND business_id = $2 FOR UPDATE`,
    [req.params.invoiceId, access.id]);
  if (!row) throw reviewError(404, 'invoice_not_found', 'Invoice not found.');
  if (!['draft', 'sent', 'partial', 'overdue'].includes(row.status)) {
    throw reviewError(409, 'invoice_not_payable', 'Invoice is not payable.');
  }
  assertReviewVersion(req.body, row);
  return row;
}
function assertNotImpersonated(req) {
  if (req.impersonatedBy || isImpersonatedRequest(req)) {
    throw reviewError(403, 'impersonation_blocked', 'Impersonated sessions cannot perform this action.');
  }
}

// ── Get single invoice (with full line items) ─────────────────────────────────
async function getInvoice(req, res) {
  try {
    const access = await canReadBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const { rows: [inv] } = await pool.query(
      `SELECT *, ${paymentReviewVersion} AS payment_review_version
         FROM business_invoices WHERE id = $1 AND business_id = $2`,
      [req.params.invoiceId, access.id]
    );
    if (!inv) return res.status(404).json({ error: 'Invoice not found' });
    return res.json({ invoice: { ...serializeInvoice(inv), currencyMinorUnits: businessHubCurrencyMinorUnits(inv.currency_code) } });
  } catch (err) {
    logger.error('getInvoice error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load invoice' });
  }
}

// ── Create invoice ─────────────────────────────────────────────────────────────
async function createInvoice(req, res) {
  const access = await canWriteBusinessFinance(req.user.id, req.params.id);
  if (!access) return res.status(404).json({ error: 'Business not found' });

  const {
    client_name, client_email, client_company,
    due_date, line_items = [], invoice_tax_rate = 0,
    notes, job_id, status = 'draft',
  } = req.body;

  if (!client_name?.trim()) return res.status(400).json({ error: 'Client name is required' });
  const lineItemsError = validateLineItems(line_items);
  if (lineItemsError) return res.status(400).json({ error: lineItemsError });
  const statusError = assertCreatableStatus(status);
  if (statusError) return res.status(400).json({ error: statusError });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const op=draftRequest.operation(req,'invoice',{client_name:client_name.trim(),client_email:client_email||null,client_company:client_company||null,due_date:due_date||null,line_items,invoice_tax_rate,notes:notes||null,job_id:job_id||null,expected_currency_code:req.body.expected_currency_code??null});
    const prior=await draftRequest.existingDraft(client,'business_invoices',access.id,op);
    if(prior){await client.query('COMMIT');return res.status(200).json({invoice:serializeInvoice(prior),replayed:true});}
    const invoice_number = await nextInvoiceNumber(client, access.id);
    const { token: publicToken, stored: storedPublicToken } = issueBearerToken();
    const { rows: [businessCurrency] } = await client.query(
      `SELECT currency_code FROM businesses WHERE id=$1`,
      [access.id]
    );
    const currency_code=normalizeBusinessHubCurrency(businessCurrency?.currency_code);
    if(!currency_code||(req.body.expected_currency_code!=null&&req.body.expected_currency_code!==currency_code))
      throw Object.assign(Error('Invoice currency changed or is unavailable'),{status:409,code:'invoice_currency_changed'});
    const exact=buildInvoiceDraftAmounts(line_items,invoice_tax_rate,currency_code);
    const {subtotal,total,taxAmt:tax_amount}=exact;

    const { rows: [inv] } = await client.query(`
      INSERT INTO business_invoices
        (user_id, business_id, invoice_number, client_name, client_email, client_company,
         status, due_date, subtotal, invoice_tax_rate, tax_amount, total, currency_code, line_items, notes, job_id, public_token,create_request_id,create_request_digest)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
      RETURNING *
    `, [
      access.owner_id, access.id, invoice_number,
      client_name.trim(), client_email || null, client_company || null,
      'draft', due_date || null,
      subtotal,exact.invoice_tax_rate,tax_amount,total,currency_code,
      JSON.stringify(exact.line_items),notes||null,job_id||null,
      storedPublicToken,op?.id||null,op?.digest||null,
    ]);

    await client.query('COMMIT');
    return res.status(201).json({ invoice: { ...serializeInvoice(inv), publicTokenOnFile: true }, publicToken });
  } catch (err) {
    await client.query('ROLLBACK');
    if([400,409].includes(err.status))return res.status(err.status).json({error:err.message,code:err.code});
    logger.error('createInvoice error', { err: err.message });
    return res.status(500).json({ error: 'Failed to create invoice' });
  } finally {
    client.release();
  }
}

// ── Update invoice ─────────────────────────────────────────────────────────────
async function updateInvoice(req, res) {
  try {
    const access = await canWriteBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const { rows: [existing] } = await pool.query(
      `SELECT status,sent_at,updated_at,line_items,invoice_tax_rate,currency_code,${paymentReviewVersion} AS edit_version FROM business_invoices WHERE id=$1 AND business_id=$2 AND user_id=$3`,
      [req.params.invoiceId, access.id, access.owner_id]
    );
    if (!existing) return res.status(404).json({ error: 'Invoice not found' });

    if((req.body.expected_edit_version!=null&&req.body.expected_edit_version!==existing.edit_version)||(req.body.expected_edit_version==null&&req.body.expected_updated_at!=null&&new Date(req.body.expected_updated_at).getTime()!==new Date(existing.updated_at).getTime()))return res.status(409).json({error:"Invoice changed. Reload before retrying.",code:"invoice_content_changed"});
    const immutabilityError = validateInvoiceEdit(existing, req.body);
    if (immutabilityError) return res.status(400).json({ error: immutabilityError });

    const {
      client_name, client_email, client_company,
      due_date, line_items, invoice_tax_rate, notes,
    } = req.body;

    // Tax-only edits are money-bearing edits too. Recompute the complete
    // exact amount using the original invoice currency and retained lines.
    let subtotal,tax_amount,total,exact;
    if(line_items!=null||invoice_tax_rate!=null){
      exact=buildInvoiceDraftAmounts(line_items??existing.line_items,invoice_tax_rate??existing.invoice_tax_rate,existing.currency_code);
      ({subtotal,total,taxAmt:tax_amount}=exact);
    }

    // PostgreSQL rechecks the lifecycle predicate after a concurrent action
    // releases its row lock. Never apply a stale edit or write status here.
    const { rows: [inv] } = await pool.query(`
      UPDATE business_invoices SET
        client_name      = COALESCE($1, client_name),
        client_email     = COALESCE($2, client_email),
        client_company   = COALESCE($3, client_company),
        due_date         = COALESCE($4, due_date),
        line_items       = COALESCE($5, line_items),
        invoice_tax_rate = COALESCE($6, invoice_tax_rate),
        subtotal         = COALESCE($7, subtotal),
        tax_amount       = COALESCE($8, tax_amount),
        total            = COALESCE($9, total),
        notes            = COALESCE($10, notes),
        updated_at       = NOW()
      WHERE id = $11 AND business_id = $12 AND user_id = $13
        AND status = $14 AND (sent_at IS NULL) = $15 AND (${paymentReviewVersion}) IS NOT DISTINCT FROM $16
      RETURNING *
    `, [
      client_name || null, client_email || null, client_company || null,
      due_date || null,
      exact?JSON.stringify(exact.line_items):null,
      exact?exact.invoice_tax_rate:null,
      subtotal != null ? subtotal : null,
      tax_amount != null ? tax_amount : null,
      total != null ? total : null,
      notes || null, req.params.invoiceId, access.id, access.owner_id,
      existing.status, existing.sent_at == null,existing.edit_version,
    ]);

    if (!inv) return res.status(409).json({ error: 'The invoice changed. Reload before retrying.' });
    return res.json({ invoice: serializeInvoice(inv) });
  } catch (err) {
    if([400,409].includes(err.status))return res.status(err.status).json({error:err.message,code:err.code});
    logger.error('updateInvoice error', { err: err.message });
    return res.status(500).json({ error: 'Failed to update invoice' });
  }
}

// ── Submit payment proof (maker) ─────────────────────────────────────────────
// POST /api/businesses/:id/invoices/:invoiceId/pay/proof
async function submitBusinessInvoicePaymentProof(req, res) {
  try {
    const access = await canWriteBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });
    assertNotImpersonated(req);
    requiredReviewVersion(req.body);
    const proofRef = canonicalProofReference(req.body?.paymentProofReference ?? req.body?.payment_proof_reference);
    const rawAttachment = req.body?.paymentProofAttachment ?? req.body?.payment_proof_attachment;
    if (rawAttachment != null && (typeof rawAttachment !== 'string' || rawAttachment.trim().length > 2000)) {
      throw reviewError(400, 'invoice_payment_attachment_invalid', 'Invalid payment proof attachment.');
    }
    const attachment = rawAttachment?.trim() || null;
    const inv = await withTransaction(pool, async client => {
      const existing = await reviewedInvoice(client, access, req);
      const balance = balanceOf(existing);
      const amount = requestedAmount(req.body, balance);
      await assertUnusedProof(client, existing, balance, proofRef);
      const { rows: [updated] } = await client.query(
        `UPDATE business_invoices SET
           payment_proof_reference = $3,
           payment_proof_attachment = $4,
           payment_proof_submitted_at = NOW(),
           payment_proof_submitted_by = $5,
           payment_proof_amount_minor = $6,
           payment_proof_total_minor = $7,
           payment_proof_previous_paid_minor = $8,
           payment_proof_currency_code = $9,
           payment_proof_currency_minor_units = $10,
           payment_proof_binding_id = $11,
           mark_paid_confirmed_by = NULL,
           mark_paid_confirmed_at = NULL,
           updated_at = NOW()
         WHERE id = $1 AND business_id = $2
         RETURNING *`,
        [req.params.invoiceId, access.id, proofRef, attachment, req.user.id,
          String(amount), String(balance.total), String(balance.prior), balance.currency, balance.digits, newPaymentProofBindingId()]);
      if (!updated) throw reviewError(409, 'invoice_review_changed', 'The invoice changed. Reload before retrying.');
      await logBusinessAction(req, {
        client, throwOnError: true, business_id: access.id,
        action: 'business.invoice.payment_proof_submitted', target_type: 'invoice', target_id: updated.id,
        after_state: { amount_minor: String(amount), currency_code: balance.currency, currency_minor_units: balance.digits },
      });
      return updated;
    }, 'business_invoice_proof_submitted');
    return res.json({ invoice: serializeInvoice(inv), pendingApproval: true });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, code: err.code || undefined });
    // SQL and crypto errors may contain sensitive parameters. Log only a code.
    logger.error('submitBusinessInvoicePaymentProof error', { code: err.code || 'unavailable' });
    return res.status(503).json({ error: 'Payment proof status unavailable. Reload the invoice before retrying.', code: 'invoice_payment_evidence_unavailable' });
  }
}

// ── Record a manual invoice payment (distinct checker) ──────────────────────
// Requires the exact current reviewed row and the maker's bound amount.
// Legacy corrections and reused proof cannot be expressed by this action.
async function markInvoicePaid(req, res) {
  try {
    const access = await canWriteBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });
    assertNotImpersonated(req);
    requiredReviewVersion(req.body);
    const confirmerId = String(req.user.id).toLowerCase();
    const invoice = await withTransaction(pool, async client => {
      const existing = await reviewedInvoice(client, access, req);
      const proofReference = existing.payment_proof_reference;
      const proofSubmittedBy = existing.payment_proof_submitted_by;
      if (!proofReference || !proofSubmittedBy || !existing.payment_proof_submitted_at ||
          String(proofSubmittedBy).toLowerCase() === confirmerId) {
        throw reviewError(403, 'invoice_mark_paid_second_approver_required', 'A second team member must confirm submitted payment proof.');
      }
      if (existing.mark_paid_confirmed_at || existing.mark_paid_confirmed_by) {
        throw reviewError(409, 'invoice_mark_paid_already_confirmed', 'This payment proof has already been confirmed.');
      }
      const echoed = req.body.paymentProofReference ?? req.body.payment_proof_reference;
      if (echoed != null && canonicalProofReference(echoed) !== proofReference) {
        throw reviewError(409, 'invoice_payment_proof_changed', 'The submitted payment proof differs.');
      }
      if (req.body.paymentProofAttachment != null || req.body.payment_proof_attachment != null) {
        throw reviewError(400, 'invoice_payment_proof_changed', 'Confirmation cannot change proof attachments.');
      }
      const balance = balanceOf(existing);
      const amount = requestedAmount(req.body, balance);
      requireBoundProof(existing, balance, amount);
      await assertUnusedProof(client, existing, balance, proofReference);
      const useId = await appendProofUse(client, existing, balance, amount, confirmerId);

      const newPaidTotal = majorFromMinor(balance.prior + amount, balance.digits);
      const newStatus = balance.prior + amount === balance.total ? 'paid' : 'partial';
      const { rows: [inv] } = await client.query(
        `UPDATE business_invoices SET
           amount_paid = $1::numeric(12,2),
           status = $2::varchar(20),
           paid_at = CASE WHEN $2::varchar(20) = 'paid' AND paid_at IS NULL THEN NOW() ELSE paid_at END,
           mark_paid_confirmed_by = $5,
           mark_paid_confirmed_at = NOW(),
           updated_at = NOW()
         WHERE id = $3::bigint AND business_id = $4::integer
         RETURNING *`,
        [newPaidTotal, newStatus, req.params.invoiceId, access.id, confirmerId]
      );
      if (!inv || String(inv.amount_paid) !== newPaidTotal || inv.status !== newStatus) {
        throw reviewError(409, 'invoice_review_changed', 'The invoice changed. Reload before retrying.');
      }
      await logBusinessAction(req, {
        client, throwOnError: true, business_id: access.id,
        action: 'business.invoice.marked_paid', target_type: 'invoice', target_id: inv.id,
        before_state: { amount_paid: existing.amount_paid, status: existing.status },
        after_state: { amount_paid: newPaidTotal, status: newStatus, proof_use_id: useId,
          amount_minor: String(amount), currency_code: balance.currency, currency_minor_units: balance.digits,
          confirmed_by: confirmerId, submitted_by: proofSubmittedBy },
      });
      return inv;
    }, 'business_invoice_mark_paid');
    await notifyInvoiceOwner(access.owner_id, invoice, invoice.status === 'paid' ? 'business_invoice_paid' : 'business_invoice_partial');
    return res.json({ invoice: serializeInvoice(invoice) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, code: err.code || undefined });
    logger.error('markInvoicePaid error', { code: err.code || 'unavailable' });
    return res.status(503).json({ error: 'Payment status unavailable. Reload the invoice before retrying.', code: 'invoice_payment_evidence_unavailable' });
  }
}

// ── Delete invoice ─────────────────────────────────────────────────────────────
async function deleteInvoice(req, res) {
  try {
    const access = await canWriteBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    // BO-8: only a draft that was never sent can be removed. A sent or
    // cancelled invoice is a record the client may hold, so it is retained
    // (cancel it instead). Every removal leaves an audit snapshot.
    const inv = await pool.query(
      `SELECT id, status, invoice_number, total, client_email, sent_at
         FROM business_invoices WHERE id = $1 AND business_id = $2 AND user_id = $3`,
      [req.params.invoiceId, access.id, access.owner_id]
    );
    const invoice = inv.rows[0];
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });

    if (invoice.status !== 'draft' || invoice.sent_at) {
      return res.status(400).json({
        error: `Invoices that were sent or cancelled are kept for your records. Only unsent drafts can be deleted.`,
        code: 'invoice_retained',
      });
    }

    const result = await pool.query(
      `DELETE FROM business_invoices
        WHERE id = $1 AND business_id = $2 AND user_id = $3 AND status = 'draft' AND sent_at IS NULL
        RETURNING id`,
      [req.params.invoiceId, access.id, access.owner_id]
    );
    if (!result.rows.length) return res.status(409).json({ error: 'The invoice changed; reload before retrying.' });
    await logBusinessAction(req, {
      business_id: access.id,
      action: 'business.invoice.deleted',
      target_type: 'invoice',
      target_id: invoice.id,
      before_state: {
        invoice_number: invoice.invoice_number,
        status: invoice.status,
        total: invoice.total,
        client_email: invoice.client_email,
      },
    });
    return res.json({ ok: true });
  } catch (err) {
    logger.error('deleteInvoice error', { userId: req.user?.id, businessId: req.params?.id, invoiceId: req.params?.invoiceId, err: err.message });
    return res.status(500).json({ error: 'Failed to delete invoice' });
  }
}

// ── Get invoice by public token (no auth required) ────────────────────────────
// GET /api/invoices/public/:token
async function getPublicInvoice(req, res) {
  try {
    const { token } = req.params;
    const { rows: [inv] } = await pool.query(
      'SELECT * FROM business_invoices WHERE public_token = ANY($1::text[])',
      [bearerTokenCandidates(token)]
    );

    if (!inv) return res.status(404).json({ error: 'Invoice not found' });
    if (!PUBLIC_VIEW_STATUSES.has(String(inv.status || '').toLowerCase())) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    let business = null;
    if (inv.business_id) {
      // Business-scoped invoice
      const { rows: [biz] } = await pool.query(
        'SELECT id, business_name, logo_url, website, phone FROM businesses WHERE id = $1',
        [inv.business_id]
      );
      business = biz;
    } else {
      // Helper-scoped invoice - fetch helper name
      const { rows: [user] } = await pool.query(
        'SELECT id, first_name, last_name FROM users WHERE id = $1',
        [inv.user_id]
      );
      if (user) {
        business = {
          id: null,
          business_name: `${user.first_name} ${user.last_name}`,
          logo_url: null,
          website: null,
          phone: null,
        };
      } else {
        // Helper deleted but invoice still exists
        business = {
          id: null,
          business_name: 'Invoice from deleted account',
          logo_url: null,
          website: null,
          phone: null,
        };
      }
    }

    // Public links are bearer credentials. Do not expose internal ownership,
    // audit, or token fields just because the database record has them.
    const publicInvoice = {
      id: inv.id,
      invoice_number: inv.invoice_number,
      client_name: inv.client_name,
      client_email: inv.client_email,
      client_company: inv.client_company,
      status: inv.status,
      issue_date: inv.issue_date,
      due_date: inv.due_date,
      subtotal: inv.subtotal,
      invoice_tax_rate: inv.invoice_tax_rate,
      tax_amount: inv.tax_amount,
      total: inv.total,
      amount_paid: inv.amount_paid,
      currency_code: inv.currency_code,
      line_items: inv.line_items,
      notes: inv.notes,
      sent_at: inv.sent_at,
      paid_at: inv.paid_at,
      created_at: inv.created_at,
      updated_at: inv.updated_at,
    };

    return res.json({ invoice: publicInvoice, business: business || {} });
  } catch (err) {
    logger.error('getPublicInvoice error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load invoice' });
  }
}

// ── Send invoice (dual-track: internal notifications + external public link) ──
// POST /api/businesses/:id/invoices/:invoiceId/send
async function sendInvoice(req, res) {
  const access = await canWriteBusinessFinance(req.user.id, req.params.id);
  if (!access) return res.status(404).json({ error: 'Business not found' });

  const client = await pool.connect();
  // Item 11: notification captured inside the transaction, sent through
  // sendNotification only after COMMIT (see below).
  let pendingInvoiceNotification = null;
  try {
    await client.query('BEGIN');

    // Fetch the invoice
    const { rows: [inv] } = await client.query(
      'SELECT * FROM business_invoices WHERE id = $1 AND business_id = $2 FOR UPDATE',
      [req.params.invoiceId, access.id]
    );
    if (!inv) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Invoice not found' });
    }
    if (['paid', 'cancelled'].includes(String(inv.status || '').toLowerCase())) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Cannot send an invoice in '${inv.status}' status` });
    }

    // Every send rotates (D-2823): the emailed link is minted here,
    // shown once, and any earlier link stops working.
    const { token: publicTokenForSend, stored: storedPublicTokenForSend } = issueBearerToken();
    const { rows: [updatedInv] } = await client.query(`
      UPDATE business_invoices SET
        status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END,
        sent_at = NOW(),
        public_token = $2,
        updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `, [inv.id, storedPublicTokenForSend]);

    // Check if a user exists with the client_email
    let isInternalUser = false;
    if (inv.client_email) {
      const user=await invoiceRecipient(client,inv.client_email);

      if (user) {
        isInternalUser = true;
        // Item 11: do NOT insert the notification inside this transaction
        // (a direct INSERT bypasses preferences/push/email/socket, and an
        // email failure below rolls the invoice send back, which must also
        // retract the notification). Capture it and send it through
        // sendNotification after COMMIT; a notify failure is non-critical
        // and must not fail the send.
        pendingInvoiceNotification = {
          userId: user.id,
          type: 'invoice',
          title: `Invoice from ${access.business_name}`,
          body: `${access.business_name} has sent you an invoice for ${updatedInv.total}`,
          data: {
            invoiceId: inv.id,
            businessId: access.id,
            action_url: `/invoices?invoiceId=${inv.id}`,
          },
          action_url: `/invoices?invoiceId=${inv.id}`,
          idempotencyKey: `invoice-sent:${inv.id}:${user.id}`,
        };

        logger.info('Invoice sent to internal user', {
          invoiceId: inv.id,
          recipientUserId: user.id,
          businessId: access.id,
        });
      }
    }

    if (inv.client_email) {
      const { rows: [sender] } = await client.query(
        'SELECT preferred_language FROM users WHERE id = $1',
        [req.user.id]
      );
      const emailResult = await sendBusinessInvoiceEmail({
        invoice: { ...updatedInv, public_token: publicTokenForSend },
        recipientEmail: inv.client_email,
        issuerName: access.business_name,
        language: sender?.preferred_language || 'en',
      });
      if (!emailResult.success) {
        await client.query('ROLLBACK');
        return res.status(502).json({ error: 'Failed to deliver invoice email to the client' });
      }
    }

    await client.query('COMMIT');

    if (pendingInvoiceNotification) {
      try {
        await sendNotification(pendingInvoiceNotification);
      } catch (notifyErr) {
        logger.warn('Invoice notification failed (non-critical)', { invoiceId: inv.id, error: notifyErr.message });
      }
    }

    return res.json({
      invoice: serializeInvoice(updatedInv),
      isInternalUser,
      publicToken: publicTokenForSend,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    logger.error('sendInvoice error', { err: err.message });
    return res.status(500).json({ error: 'Failed to send invoice' });
  } finally {
    client.release();
  }
}

// ── Helper-scoped invoices (for helpers without a business) ─────────────────
// GET /api/helpers/invoices
async function listHelperInvoices(req, res) {
  try {
    const userId = req.user.id;
    const { status, limit = 50, offset = 0 } = req.query;
    const safeLim = Math.min(parseInt(limit) || 50, 100);
    const safeOff = Math.max(parseInt(offset) || 0, 0);

    const params = [userId, safeLim, safeOff];
    const statusClause = status ? `AND status = $4` : '';
    if (status) params.push(status);

    const { rows } = await pool.query(`
      SELECT id, invoice_number, client_name, client_email, client_company,
             status, issue_date, due_date, subtotal, total, amount_paid,
             invoice_tax_rate, notes, job_id, sent_at, paid_at, created_at
      FROM business_invoices
      WHERE user_id = $1 AND business_id IS NULL
        ${statusClause}
      ORDER BY created_at DESC
      LIMIT $2 OFFSET $3
    `, params);

    // Summary counts
    const { rows: [summary] } = await pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'draft')   AS draft,
        COUNT(*) FILTER (WHERE status = 'sent')    AS sent,
        COUNT(*) FILTER (WHERE status = 'paid')    AS paid,
        COUNT(*) FILTER (WHERE status = 'partial') AS partial,
        COUNT(*) FILTER (WHERE status = 'overdue') AS overdue,
        COALESCE(SUM(total - amount_paid) FILTER (WHERE status IN ('sent','overdue')), 0) AS outstanding_total
      FROM business_invoices WHERE user_id = $1 AND business_id IS NULL
    `, [userId]);

    return res.json({ invoices: rows, summary });
  } catch (err) {
    logger.error('listHelperInvoices error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load invoices' });
  }
}

// ── Create helper invoice ──────────────────────────────────────────────────────
async function createHelperInvoice(req, res) {
  const userId = req.user.id;
  const {
    client_name, client_email, client_company,
    due_date, line_items = [], invoice_tax_rate = 0,
    notes, job_id, status = 'draft',
  } = req.body;

  if (!client_name?.trim()) return res.status(400).json({ error: 'Client name is required' });
  const helperLineItemsError = validateLineItems(line_items);
  if (helperLineItemsError) return res.status(400).json({ error: helperLineItemsError });
  const statusError = assertCreatableStatus(status);
  if (statusError) return res.status(400).json({ error: statusError });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const invoice_number = await nextHelperInvoiceNumber(client);
    const { subtotal, tax_amount, total } = computeInvoiceTotals(line_items, invoice_tax_rate);
    const { token: publicToken, stored: storedPublicToken } = issueBearerToken();

    const { rows: [inv] } = await client.query(`
      INSERT INTO business_invoices
        (user_id, business_id, invoice_number, client_name, client_email, client_company,
         status, due_date, subtotal, invoice_tax_rate, tax_amount, total, line_items, notes, job_id, public_token)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      RETURNING *
    `, [
      userId, null, invoice_number,
      client_name.trim(), client_email || null, client_company || null,
      'draft', due_date || null,
      subtotal, parseFloat(invoice_tax_rate), tax_amount, total,
      JSON.stringify(line_items), notes || null, job_id || null,
      storedPublicToken,
    ]);

    await client.query('COMMIT');
    return res.status(201).json({ invoice: { ...serializeInvoice(inv), publicTokenOnFile: true }, publicToken });
  } catch (err) {
    await client.query('ROLLBACK');
    logger.error('createHelperInvoice error', { err: err.message });
    return res.status(500).json({ error: 'Failed to create invoice' });
  } finally {
    client.release();
  }
}

// ── Update helper invoice ──────────────────────────────────────────────────────
async function updateHelperInvoice(req, res) {
  try {
    const userId = req.user.id;
    const invoiceId = req.params.invoiceId;

    const { rows: [existing] } = await pool.query(
      'SELECT status, sent_at FROM business_invoices WHERE id = $1 AND user_id = $2 AND business_id IS NULL',
      [invoiceId, userId]
    );
    if (!existing) return res.status(404).json({ error: 'Invoice not found' });

    const immutabilityError = validateInvoiceEdit(existing, req.body);
    if (immutabilityError) return res.status(400).json({ error: immutabilityError });

    const {
      client_name, client_email, client_company,
      due_date, line_items, invoice_tax_rate, notes,
    } = req.body;

    // Recalculate totals if line items provided
    let subtotal, tax_amount, total;
    if (line_items) {
      const helperRecalcError = validateLineItems(line_items);
      if (helperRecalcError) return res.status(400).json({ error: helperRecalcError });
      ({ subtotal, tax_amount, total } = computeInvoiceTotals(line_items, invoice_tax_rate));
    }

    const { rows: [inv] } = await pool.query(`
      UPDATE business_invoices SET
        client_name      = COALESCE($1, client_name),
        client_email     = COALESCE($2, client_email),
        client_company   = COALESCE($3, client_company),
        due_date         = COALESCE($4, due_date),
        line_items       = COALESCE($5, line_items),
        invoice_tax_rate = COALESCE($6, invoice_tax_rate),
        subtotal         = COALESCE($7, subtotal),
        tax_amount       = COALESCE($8, tax_amount),
        total            = COALESCE($9, total),
        notes            = COALESCE($10, notes),
        updated_at       = NOW()
      WHERE id = $11 AND user_id = $12 AND business_id IS NULL
        AND status = $13 AND (sent_at IS NULL) = $14
      RETURNING *
    `, [
      client_name || null, client_email || null, client_company || null,
      due_date || null,
      line_items ? JSON.stringify(line_items) : null,
      invoice_tax_rate != null ? parseFloat(invoice_tax_rate) : null,
      subtotal != null ? subtotal : null,
      tax_amount != null ? tax_amount : null,
      total != null ? total : null,
      notes || null, invoiceId, userId,
      existing.status, existing.sent_at == null,
    ]);

    if (!inv) return res.status(409).json({ error: 'The invoice changed. Reload before retrying.' });
    return res.json({ invoice: serializeInvoice(inv) });
  } catch (err) {
    logger.error('updateHelperInvoice error', { err: err.message });
    return res.status(500).json({ error: 'Failed to update invoice' });
  }
}

// ── Mark helper invoice paid ───────────────────────────────────────────────────
const HELPER_INVOICE_MARKABLE_STATUSES = new Set(['sent', 'overdue', 'partial', 'viewed']);

async function markHelperInvoicePaid(req, res) {
  try {
    const userId = req.user.id;
    const invoiceId = req.params.invoiceId;
    const { amount } = req.body;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : null;

    const inv = await withTransaction(pool, async (client) => {
      const { rows: [existing] } = await client.query(
        `SELECT * FROM business_invoices WHERE id = $1 AND user_id = $2 AND business_id IS NULL FOR UPDATE`,
        [invoiceId, userId]
      );
      if (!existing) {
        const err = new Error('Invoice not found');
        err.status = 404;
        throw err;
      }
      if (existing.status === 'paid') {
        const err = new Error('Invoice is already fully paid');
        err.status = 409;
        throw err;
      }
      if (existing.status === 'cancelled' || existing.status === 'voided') {
        const err = new Error(`Cannot record payment on invoice in '${existing.status}' status`);
        err.status = 409;
        throw err;
      }
      if (existing.status === 'draft') {
        const err = new Error('Send the invoice before recording payment');
        err.status = 409;
        throw err;
      }
      if (!HELPER_INVOICE_MARKABLE_STATUSES.has(existing.status)) {
        const err = new Error(`Cannot record payment on invoice in '${existing.status}' status`);
        err.status = 409;
        throw err;
      }
      const paidAmount = resolvePaymentDelta(amount, existing.total, existing.amount_paid);
      if (paidAmount.error) {
        const err = new Error(paidAmount.error);
        err.status = paidAmount.error.includes('fully paid') ? 409 : 400;
        throw err;
      }
      const newPaidTotal = paidAmount.targetPaid != null
        ? paidAmount.targetPaid
        : round2(Number(existing.amount_paid || 0) + paidAmount.value);
      const isFullyPaid = newPaidTotal >= parseFloat(existing.total) - 0.01;
      const newStatus = isFullyPaid ? 'paid' : 'partial';

      const { rows: [updated] } = await client.query(
        `UPDATE business_invoices SET
           amount_paid = $1::numeric(12,2),
           status      = $2::varchar(20),
           paid_at     = CASE WHEN $2::varchar(20) = 'paid' AND paid_at IS NULL THEN NOW() ELSE paid_at END,
           updated_at  = NOW()
         WHERE id = $3 AND user_id = $4 AND business_id IS NULL
         RETURNING *`,
        [newPaidTotal, newStatus, invoiceId, userId]
      );

      await client.query(
        `INSERT INTO admin_audit_log (admin_id, action, target_type, description, after_state)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          userId,
          'helper_invoice_payment_recorded',
          'helper_invoice',
          reason || null,
          {
            invoiceId: Number(invoiceId),
            previousStatus: existing.status,
            newStatus,
            amountPaid: paidAmount.value,
            newPaidTotal,
          },
        ]
      );
      return updated;
    }, 'helper_invoice_mark_paid');

    return res.json({ invoice: serializeInvoice(inv) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    logger.error('markHelperInvoicePaid error', { err: err.message });
    return res.status(500).json({ error: 'Failed to mark invoice paid' });
  }
}

// ── Delete helper invoice ──────────────────────────────────────────────────────
async function deleteHelperInvoice(req, res) {
  try {
    const userId = req.user.id;
    const invoiceId = req.params.invoiceId;

    // BO-8: same retention rule as business invoices: only unsent drafts are
    // removable, and the removal is logged with a snapshot.
    const inv = await pool.query(
      `SELECT id, status, invoice_number, total, sent_at
         FROM business_invoices WHERE id = $1 AND user_id = $2 AND business_id IS NULL`,
      [invoiceId, userId]
    );
    const invoice = inv.rows[0];
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });

    if (invoice.status !== 'draft' || invoice.sent_at) {
      return res.status(400).json({
        error: 'Invoices that were sent or cancelled are kept for your records. Only unsent drafts can be deleted.',
        code: 'invoice_retained',
      });
    }

    const result = await pool.query(
      `DELETE FROM business_invoices
        WHERE id = $1 AND user_id = $2 AND business_id IS NULL AND status = 'draft' AND sent_at IS NULL
        RETURNING id`,
      [invoiceId, userId]
    );
    if (!result.rows.length) return res.status(409).json({ error: 'The invoice changed; reload before retrying.' });
    logger.info('Helper invoice deleted', {
      userId,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoice_number,
      total: invoice.total,
    });
    return res.json({ ok: true });
  } catch (err) {
    logger.error('deleteHelperInvoice error', { userId: req.user?.id, invoiceId: req.params?.invoiceId, err: err.message });
    return res.status(500).json({ error: 'Failed to delete invoice' });
  }
}

// ── Send helper invoice (dual-track: internal + external) ───────────────────────
async function sendHelperInvoice(req, res) {
  const client = await pool.connect();
  // Item 11: notification captured inside the transaction, sent through
  // sendNotification only after COMMIT (see below).
  let pendingInvoiceNotification = null;
  try {
    const userId = req.user.id;
    const invoiceId = req.params.invoiceId;

    await client.query('BEGIN');

    // Fetch and lock the invoice before validating status and recipient.
    const { rows: [inv] } = await client.query(
      'SELECT * FROM business_invoices WHERE id = $1 AND user_id = $2 AND business_id IS NULL FOR UPDATE',
      [invoiceId, userId]
    );
    if (!inv) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Invoice not found' });
    }
    if (['paid', 'cancelled'].includes(String(inv.status || '').toLowerCase())) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `Cannot send an invoice in '${inv.status}' status` });
    }

    // Every send rotates (D-2823): the emailed link is minted here,
    // shown once, and any earlier link stops working.
    const { token: publicTokenForSend, stored: storedPublicTokenForSend } = issueBearerToken();
    const { rows: [updatedInv] } = await client.query(`
      UPDATE business_invoices SET
        status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END,
        sent_at = NOW(),
        public_token = $2,
        updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `, [inv.id, storedPublicTokenForSend]);

    // Check if a user exists with the client_email
    let isInternalUser = false;
    if (inv.client_email) {
      const user=await invoiceRecipient(client,inv.client_email);

      if (user) {
        isInternalUser = true;
        // Fetch helper name
        const { rows: [helper] } = await client.query(
          'SELECT first_name, last_name FROM users WHERE id = $1',
          [userId]
        );

        if (!helper) {
          logger.warn('Helper user not found when sending invoice', { userId, invoiceId });
          isInternalUser = false;
        } else {
          const helperName = `${helper.first_name} ${helper.last_name}`;

          // Item 11: capture for post-COMMIT sendNotification (same
          // reason as sendInvoice above); action_url, not actionUrl.
          pendingInvoiceNotification = {
            userId: user.id,
            type: 'invoice',
            title: `Invoice from ${helperName}`,
            body: `${helperName} has sent you an invoice for ${updatedInv.total}`,
            data: {
              invoiceId: inv.id,
                action_url: `/invoices?invoiceId=${inv.id}`,
            },
            action_url: `/invoices?invoiceId=${inv.id}`,
            idempotencyKey: `invoice-sent:${inv.id}:${user.id}`,
          };
        }

        logger.info('Helper invoice sent to internal user', {
          invoiceId: inv.id,
          recipientUserId: user.id,
          senderId: userId,
        });
      }
    }

    if (inv.client_email) {
      const { rows: [helper] } = await client.query(
        'SELECT first_name, last_name, preferred_language FROM users WHERE id = $1',
        [userId]
      );
      const helperName = helper ? `${helper.first_name} ${helper.last_name}` : 'Helper';
      const emailResult = await sendBusinessInvoiceEmail({
        invoice: { ...updatedInv, public_token: publicTokenForSend },
        recipientEmail: inv.client_email,
        issuerName: helperName,
        language: helper?.preferred_language || 'en',
      });
      if (!emailResult.success) {
        await client.query('ROLLBACK');
        return res.status(502).json({ error: 'Failed to deliver invoice email to the client' });
      }
    }

    await client.query('COMMIT');

    if (pendingInvoiceNotification) {
      try {
        await sendNotification(pendingInvoiceNotification);
      } catch (notifyErr) {
        logger.warn('Helper invoice notification failed (non-critical)', { invoiceId: inv.id, error: notifyErr.message });
      }
    }

    return res.json({
      invoice: serializeInvoice(updatedInv),
      isInternalUser,
      publicToken: publicTokenForSend,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    logger.error('sendHelperInvoice error', { err: err.message });
    return res.status(500).json({ error: 'Failed to send invoice' });
  } finally {
    client.release();
  }
}

// ── Helper invoice number generator (global, not per-business) ─────────────────
async function voidInvoice(req, res) {
  try {
    const access = await canWriteBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const { reason } = req.body;
    if (typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'A void reason is required' });
    }

    const { rows: [existing] } = await pool.query(
      'SELECT * FROM business_invoices WHERE id = $1 AND business_id = $2',
      [req.params.invoiceId, access.id]
    );
    if (!existing) return res.status(404).json({ error: 'Invoice not found' });
    if (['paid', 'cancelled'].includes(existing.status)) {
      return res.status(400).json({ error: `Cannot void an invoice in '${existing.status}' status` });
    }

    const voidNote = `[Voided ${new Date().toISOString().slice(0, 10)}] ${reason.trim()}`;
    const { rows: [inv] } = await pool.query(`
      UPDATE business_invoices SET
        status = 'cancelled',
        public_token = NULL,
        notes = TRIM(BOTH FROM CONCAT(COALESCE(notes, ''), E'\\n', $1::text)),
        updated_at = NOW()
      WHERE id = $2 AND business_id = $3
        AND status = $4::varchar(20) AND amount_paid IS NOT DISTINCT FROM $5::numeric
      RETURNING *
    `, [voidNote, req.params.invoiceId, access.id, existing.status, existing.amount_paid]);

    if (!inv) return res.status(409).json({ error: 'The invoice changed. Reload before retrying.' });
    await notifyInvoiceOwner(access.owner_id, inv, 'business_invoice_voided');
    return res.json({ invoice: serializeInvoice(inv) });
  } catch (err) {
    logger.error('voidInvoice error', { err: err.message });
    return res.status(500).json({ error: 'Failed to void invoice' });
  }
}

async function notifyInvoiceOwner(ownerId, invoice, type) {
  if (!ownerId || !invoice?.id) return;
  try {
    await sendNotification({
      userId: ownerId,
      type,
      title: type === 'business_invoice_partial' ? 'Invoice partial payment recorded'
        : type === 'business_invoice_paid' ? 'Invoice marked paid' : 'Invoice voided',
      body: type === 'business_invoice_partial'
        ? `A partial payment was recorded for ${invoice.invoice_number || `invoice ${invoice.id}`}.`
        : `${invoice.invoice_number || `Invoice ${invoice.id}`} is now ${type === 'business_invoice_paid' ? 'paid' : 'voided'}.`,
      data: { invoice_id: String(invoice.id), business_id: String(invoice.business_id || '') },
      action_url: '/invoices',
      idempotencyKey: `business-invoice:${invoice.id}:${type}:${invoice.updated_at || invoice.status}`,
    });
  } catch (error) {
    logger.warn('Invoice notification failed', { invoiceId: invoice.id, type, error: error.message });
  }
}

async function voidHelperInvoice(req, res) {
  try {
    const userId = req.user.id;
    const invoiceId = req.params.invoiceId;
    const { reason } = req.body;
    if (typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'A void reason is required' });
    }

    const { rows: [existing] } = await pool.query(
      'SELECT * FROM business_invoices WHERE id = $1 AND user_id = $2 AND business_id IS NULL',
      [invoiceId, userId]
    );
    if (!existing) return res.status(404).json({ error: 'Invoice not found' });
    if (['paid', 'cancelled'].includes(existing.status)) {
      return res.status(400).json({ error: `Cannot void an invoice in '${existing.status}' status` });
    }

    const voidNote = `[Voided ${new Date().toISOString().slice(0, 10)}] ${reason.trim()}`;
    const { rows: [inv] } = await pool.query(`
      UPDATE business_invoices SET
        status = 'cancelled',
        public_token = NULL,
        notes = TRIM(BOTH FROM CONCAT(COALESCE(notes, ''), E'\\n', $1::text)),
        updated_at = NOW()
      WHERE id = $2 AND user_id = $3 AND business_id IS NULL
        AND status = $4::varchar(20) AND amount_paid IS NOT DISTINCT FROM $5::numeric
      RETURNING *
    `, [voidNote, invoiceId, userId, existing.status, existing.amount_paid]);

    if (!inv) return res.status(409).json({ error: 'The invoice changed. Reload before retrying.' });
    return res.json({ invoice: serializeInvoice(inv) });
  } catch (err) {
    logger.error('voidHelperInvoice error', { err: err.message });
    return res.status(500).json({ error: 'Failed to void invoice' });
  }
}

async function nextHelperInvoiceNumber(client) {
  const year = new Date().getFullYear();
  await client.query('SELECT pg_advisory_xact_lock($1, $2)', [9026, year]);
  const { rows: [result] } = await client.query(`
    SELECT COALESCE(MAX(CAST(SUBSTRING(invoice_number FROM 9) AS INT)), 0) AS max_seq
    FROM business_invoices
    WHERE business_id IS NULL AND invoice_number LIKE $1
  `, [`INV-${year}-%`]);

  const nextSeq = (result?.max_seq || 0) + 1;
  const seq = String(nextSeq).padStart(4, '0');
  return `INV-${year}-${seq}`;
}

// ── 706: link an existing payment record to an invoice ──────────────────────
// POST /api/businesses/:id/invoices/:invoiceId/link-payment
// GET  /api/businesses/:id/invoices/:invoiceId/payments (matching view)
// Manual record-matching only (D-423): the caller names a payment record
// that already exists. Nothing is auto-matched and nothing on the invoice
// (amount_paid / status / paid_at) changes here — POST .../pay stays the
// only writer of those. A link is a bookkeeping assertion that this
// payment settled (part of) this invoice.
const INVOICE_PAYMENT_TYPES = new Set(['stripe_payment_intent', 'credit_transaction', 'manual_reference']);

function formatPaymentLink(row) {
  return {
    id: row.id,
    invoiceId: Number(row.invoice_id),
    businessId: Number(row.business_id),
    paymentType: row.payment_type,
    paymentReference: row.payment_reference,
    amount: Number(row.amount),
    currencyCode: row.currency_code,
    linkedBy: row.linked_by,
    createdAt: row.created_at,
  };
}

async function linkInvoicePayment(req, res) {
  const client = await pool.connect();
  try {
    const access = await canWriteBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const { paymentType, paymentReference, amount } = req.body || {};
    if (!INVOICE_PAYMENT_TYPES.has(paymentType)) {
      return res.status(400).json({ error: 'paymentType must be stripe_payment_intent, credit_transaction, or manual_reference' });
    }
    const reference = typeof paymentReference === 'string' ? paymentReference.trim() : '';
    if (!reference || reference.length > 255) {
      return res.status(400).json({ error: 'paymentReference is required (max 255 characters)' });
    }
    if (paymentType === 'stripe_payment_intent' && !/^pi_[A-Za-z0-9]+$/.test(reference)) {
      return res.status(400).json({ error: 'paymentReference must be a Stripe payment intent id (pi_…)' });
    }
    const linkAmount = parseLegacyAmount(amount);
    if (!linkAmount || linkAmount.cents <= 0n) {
      return res.status(400).json({ error: 'amount must be positive and exactly representable with at most two decimal places', code: 'business_invoice_payment_precision_invalid' });
    }

    await client.query('BEGIN');
    const { rows: [invoice] } = await client.query(
      'SELECT * FROM business_invoices WHERE id = $1 AND business_id = $2 FOR UPDATE',
      [req.params.invoiceId, access.id]
    );
    if (!invoice) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Invoice not found' });
    }
    if (invoice.status === 'cancelled') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'A cancelled invoice cannot be linked to a payment' });
    }
    const invoiceCurrency = normalizeBusinessHubCurrency(invoice.currency_code);
    const invoiceMinor = invoiceLinkMinor(parseLegacyAmount(invoice.total), invoiceCurrency);
    const paidMinor = invoiceLinkMinor(parseLegacyAmount(invoice.amount_paid), invoiceCurrency);
    if (!invoiceCurrency || invoiceMinor === null || paidMinor === null) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Stored invoice currency or amount precision could not be verified', code: 'business_invoice_payment_precision_unavailable' });
    }
    const linkMinor = invoiceLinkMinor(linkAmount, invoiceCurrency);
    if (linkMinor === null || linkMinor <= 0n) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'amount is not exactly representable in the invoice currency', code: 'business_invoice_payment_precision_invalid' });
    }
    // G14-A4 (D-853): a credit-transaction link names a record the
    // business is a party to — the transaction's debit or credit account
    // is the business owner's customer wallet, or the business's partner
    // settlement account. Existence alone is not enough: any business
    // could otherwise link any transaction id to its invoice. The other
    // two types name external records the server cannot look up, so the
    // reference is the business owner's assertion (as mark-paid already is).
    if (paymentType === 'credit_transaction') {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reference)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'paymentReference must be a credit transaction id' });
      }
      const { rows: [tx] } = await client.query(
        `SELECT t.id, t.amount_cents, t.currency_code FROM oxsteed_credit_transactions t
          WHERE t.id = $1
            AND EXISTS (
              SELECT 1 FROM oxsteed_credit_accounts a
               WHERE a.id IN (t.debit_account_id, t.credit_account_id)
                 AND (a.customer_id = (SELECT user_id FROM businesses WHERE id = $2)
                   OR a.partner_id IN (
                     SELECT p.id FROM oxsteed_credit_partners p
                      WHERE p.business_id = $2
                         OR p.restaurant_id IN (SELECT id FROM food_restaurants WHERE business_id = $2)
                   ))
            )`,
        [reference, access.id]
      );
      if (!tx) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Credit transaction not found', code: 'business_invoice_payment_not_found' });
      }
      // BOOK17-A1: the link amount/currency are the transaction's facts,
      // never caller-asserted. A partial link may name less than the tx
      // amount, never more; currency must match the invoice.
      // A stored Credit integer is already in its authoritative currency's
      // minor units. Never divide by 100 or round the ledger amount.
      const transactionCurrency = normalizeBusinessHubCurrency(tx.currency_code);
      if (creditCurrencyMinorUnits(tx.currency_code) === null || transactionCurrency !== invoiceCurrency) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Credit transaction currency does not match the invoice currency', code: 'business_invoice_payment_currency_mismatch' });
      }
      const txMinor = exactStoredCreditMinor(tx.amount_cents);
      if (txMinor === null || linkMinor > txMinor) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Linked amount exceeds the credit transaction amount or the amount is invalid', code: 'business_invoice_payment_amount_mismatch' });
      }
    }
    // Invoice FOR UPDATE above serializes link/unlink. Validate each existing
    // partial link's scope/currency/legacy scale before summing exact minors.
    const { rows: existingLinks } = await client.query(
      'SELECT amount, currency_code, business_id FROM business_invoice_payment_links WHERE invoice_id = $1',
      [invoice.id]
    );
    let linkedMinor = 0n;
    for (const row of existingLinks) {
      const priorMinor = invoiceLinkMinor(parseLegacyAmount(row.amount), invoiceCurrency);
      if (String(row.business_id) !== String(access.id) || normalizeBusinessHubCurrency(row.currency_code) !== invoiceCurrency
          || priorMinor === null || priorMinor <= 0n) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Existing invoice payment records could not be verified', code: 'business_invoice_payment_precision_unavailable' });
      }
      linkedMinor += priorMinor;
    }
    if (linkedMinor + linkMinor > invoiceMinor) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Linked payments cannot exceed the invoice total', code: 'business_invoice_payment_over_total' });
    }
    let inserted;
    try {
      ({ rows: [inserted] } = await client.query(
        `INSERT INTO business_invoice_payment_links
           (invoice_id, business_id, payment_type, payment_reference, amount, currency_code, linked_by)
         VALUES ($1, $2, $3, $4, $5::numeric(12,2), $6, $7)
         RETURNING *`,
        [invoice.id, access.id, paymentType, reference, linkAmount.decimal, invoiceCurrency, req.user.id]
      ));
    } catch (insertErr) {
      if (insertErr.code === '23505') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This payment is already linked to the invoice', code: 'business_invoice_payment_already_linked' });
      }
      throw insertErr;
    }
    await client.query('COMMIT');
    return res.status(201).json({ payment: formatPaymentLink(inserted) });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* already rolled back */ }
    logger.error('linkInvoicePayment error', { err: err.message });
    return res.status(500).json({ error: 'Failed to link payment to invoice' });
  } finally {
    client.release();
  }
}

// G14-A4 (D-853): unlink a wrong payment link. Finance-write-gated
// and audit-logged, like the link itself; unlinking never touches
// amount_paid/status/paid_at — only the link row is deleted, so a
// re-link restores the exact prior state. A stranger, a wrong invoice,
// or an unknown link id all read as 404.
async function unlinkInvoicePayment(req, res) {
  const client = await pool.connect();
  try {
    const access = await canWriteBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });
    const linkId = String(req.params.linkId || '').toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(linkId)) {
      return res.status(404).json({ error: 'Payment link not found' });
    }
    await client.query('BEGIN');
    const { rows: [invoice] } = await client.query(
      'SELECT id FROM business_invoices WHERE id = $1 AND business_id = $2 FOR UPDATE',
      [req.params.invoiceId, access.id]
    );
    if (!invoice) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Invoice not found' });
    }
    const { rows: [link] } = await client.query(
      `DELETE FROM business_invoice_payment_links
        WHERE id = $1 AND invoice_id = $2 AND business_id = $3 RETURNING *`,
      [linkId, invoice.id, access.id]
    );
    if (!link) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Payment link not found' });
    }
    await logAdminAction({
      adminId: req.user.id,
      action: 'business_invoice_payment_unlinked',
      targetType: 'business_invoice_payment_link',
      targetId: link.id,
      targetKey: `invoice:${invoice.id}`,
      description: `Unlinked ${link.payment_type} payment ${link.payment_reference} from invoice ${invoice.id}`,
      before: formatPaymentLink(link),
      req,
      client,
      throwOnError: true,
    });
    await client.query('COMMIT');
    return res.json({ payment: formatPaymentLink(link) });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* already rolled back */ }
    logger.error('unlinkInvoicePayment error', { err: err.message });
    return res.status(500).json({ error: 'Failed to unlink payment from invoice' });
  } finally {
    client.release();
  }
}

// The matching view (706): the invoice paired with the payments that
// settled it, plus the reconciliation totals — what is linked, what is
// paid, and what remains. Read-only; a stranger gets 404, as on the
// invoice reads.
async function getInvoicePayments(req, res) {
  try {
    const access = await canReadBusinessFinance(req.user.id, req.params.id);
    if (!access) return res.status(404).json({ error: 'Business not found' });

    const { rows: [invoice] } = await pool.query(
      'SELECT * FROM business_invoices WHERE id = $1 AND business_id = $2',
      [req.params.invoiceId, access.id]
    );
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });

    const { rows } = await pool.query(
      `SELECT * FROM business_invoice_payment_links
        WHERE invoice_id = $1 ORDER BY created_at ASC, id ASC`,
      [invoice.id]
    );
    // A historical cross-tenant link is corruption, not an authorized row.
    // Refuse this read rather than silently omitting it or exposing its reference.
    if (rows.some(row => String(row.business_id) !== String(access.id))) {
      return res.status(409).json({ error: 'Invoice payment records could not be verified', code: 'business_invoice_payment_scope_mismatch' });
    }
    const payments = rows.map(row => ({ ...formatPaymentLink(row), currencyMinorUnits: businessHubCurrencyMinorUnits(row.currency_code) }));
    // Historical rows must not make an unrelated denomination look reconciled.
    // This is read-side reporting only; no link, invoice or writer changes.
    const invoiceCurrency = normalizeBusinessHubCurrency(invoice.currency_code);
    const validMajor = amount => {
      if (typeof amount !== 'string' && typeof amount !== 'number') return false;
      const match = /^\d+(?:\.(\d+))?$/.exec(String(amount));
      return Boolean(match && (match[1] || '').replace(/0+$/, '').length <= businessHubCurrencyMinorUnits(invoiceCurrency));
    };
    const matchingAmountsAvailable = Boolean(invoiceCurrency)
      && validMajor(invoice.total) && validMajor(invoice.amount_paid)
      && rows.every(row => normalizeBusinessHubCurrency(row.currency_code) === invoiceCurrency && validMajor(row.amount));
    const linkedTotal = matchingAmountsAvailable ? round2(payments.reduce((sum, row) => sum + row.amount, 0)) : null;
    const total = round2(invoice.total);
    const amountPaid = round2(invoice.amount_paid || 0);
    return res.json({
      invoice: {
        id: invoice.id,
        invoiceNumber: invoice.invoice_number,
        clientName: invoice.client_name,
        status: invoice.status,
        total,
        amountPaid,
        currencyCode: invoice.currency_code,
        currencyMinorUnits: businessHubCurrencyMinorUnits(invoice.currency_code),
        paidAt: invoice.paid_at,
      },
      payments,
      linkedTotal,
      matchingAmountsAvailable,
      remaining: matchingAmountsAvailable ? round2(Math.max(0, total - linkedTotal)) : null,
      fullyMatched: matchingAmountsAvailable ? linkedTotal >= total - 0.01 : null,
    });
  } catch (err) {
    logger.error('getInvoicePayments error', { err: err.message });
    return res.status(500).json({ error: 'Failed to load invoice payments' });
  }
}

const manualInvoiceFence = require('../services/businessInvoiceManualReleaseFence');
module.exports = {
  listInvoices, getInvoice, getPublicInvoice, createInvoice,
  updateInvoice, markInvoicePaid: manualInvoiceFence.wrap('confirmPayment', markInvoicePaid),
  submitBusinessInvoicePaymentProof: manualInvoiceFence.wrap('submitProof', submitBusinessInvoicePaymentProof),
  deleteInvoice, sendInvoice,
  listHelperInvoices, createHelperInvoice, updateHelperInvoice,
  markHelperInvoicePaid, deleteHelperInvoice, sendHelperInvoice,
  voidInvoice, voidHelperInvoice,
  nextHelperInvoiceNumber,
  linkInvoicePayment, getInvoicePayments, unlinkInvoicePayment,
};

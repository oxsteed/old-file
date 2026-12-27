const db = require('../db');
const { userContactRead: contactRead } = require('../security/userContactRead');
const bookingContact = [{ alias: 'ou', prefix: 'owner', fields:{ email:'owner_email' }, deleted:'null' }, {alias:'cu',prefix:'customer',fields:{email:'customer_email'},deleted:'null'}];
const pdfContacts = [{ alias:'uo', prefix:'owner',fields:{email:'owner_email'},deleted:'null' },{alias:'uc',prefix:'customer',fields:{email:'customer_email'},deleted:'null'}];
async function rentalContact(userId) {
  const {rows:[row]} = await db.query(`SELECT ${contactRead.project(['email'])}, first_name, preferred_language FROM users WHERE id = $1${contactRead.encrypted?' AND deleted_at IS NULL AND is_active = TRUE':''}`, [userId]);
  return contactRead.hydrate(row,['email'],{rowId:userId});
}

const logger = require('../utils/logger');
const QRCode = require('qrcode');
const PDFDocument = require('pdfkit');
const crypto = require('crypto');
const { sendInvoiceEmail } = require('../utils/invoiceEmail');
const { decrypt, encrypt } = require('../utils/encryption');
const {
  maskPaymentIdentifier,
  rentalInvoicePaymentView,
} = require('../utils/rentalInvoicePayment');
const { maskEmail } = require('../utils/directQuote');
const { formatRentalMoney } = require('../utils/toolRentalCurrency');

function bookingDepositAmount(booking) {
  const tool = booking?.agreement_snapshot?.tool;
  if (!tool?.requiresDeposit) return 0;
  const amount = Number(tool.depositAmount);
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0;
}

// Review P3-1068: after the rental, the owner returns the deposit or
// withholds part/all of it with a written reason, visible to the renter.
const resolveDeposit = async (req, res) => {
  const bookingId = Number(req.params.bookingId);
  const action = req.body?.action;
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 2000) : '';
  if (!Number.isInteger(bookingId) || bookingId <= 0) return res.status(400).json({ error: 'Invalid booking id' });
  if (!['return', 'withhold'].includes(action)) return res.status(400).json({ error: 'action must be return or withhold' });
  try {
    const { rows } = await db.query(
      `SELECT id, owner_id, customer_id, status, deposit_amount, deposit_status FROM tool_rentals_bookings WHERE id = $1`,
      [bookingId]
    );
    const booking = rows[0];
    if (!booking || String(booking.owner_id) !== String(req.user.id)) return res.status(404).json({ error: 'Booking not found' });
    if (booking.deposit_status !== 'held') {
      return res.status(409).json({ error: 'No held deposit to resolve', code: 'deposit_not_held', deposit_status: booking.deposit_status });
    }
    // G11-B3 + G11-A7 (D-606): a held deposit resolves only once the
    // rental is over. 'returned' (tool back) and 'completed' (rental
    // closed) can resolve; so can 'cancelled' (a paid booking cancelled
    // before pickup must not leave the deposit held forever, the B3
    // hole). 'payment_confirmed' is mid-rental and must NOT resolve
    // (the A7 hole: the owner could withhold the deposit while the
    // renter still holds the tool).
    if (!['returned', 'completed', 'cancelled'].includes(booking.status)) {
      return res.status(409).json({ error: 'Booking is not in a state where the deposit can be resolved' });
    }
    const deposit = Number(booking.deposit_amount);
    let withheld = 0;
    if (action === 'withhold') {
      withheld = req.body?.amount === undefined ? deposit : Number(req.body.amount);
      if (!Number.isFinite(withheld) || withheld <= 0 || withheld > deposit) {
        return res.status(400).json({ error: 'Withheld amount must be greater than 0 and at most the deposit', code: 'invalid_amount' });
      }
      if (note.length < 10) return res.status(400).json({ error: 'Explain why the deposit is withheld', code: 'note_required' });
      withheld = Math.round(withheld * 100) / 100;
    }
    const status = action === 'return' ? 'returned' : (withheld < deposit ? 'partially_withheld' : 'withheld');
    const { rows: updated } = await db.query(
      `UPDATE tool_rentals_bookings
       SET deposit_status = $2, deposit_withheld_amount = $3, deposit_resolution_note = $4, deposit_resolved_at = NOW()
       WHERE id = $1 AND deposit_status = 'held'
       RETURNING id, deposit_amount, deposit_status, deposit_withheld_amount, deposit_resolution_note, deposit_resolved_at`,
      [bookingId, status, action === 'return' ? 0 : withheld, note || null]
    );
    if (!updated.length) return res.status(409).json({ error: 'Deposit was already resolved', code: 'deposit_not_held' });
    // G11-B2 (D-609): the renter is told the deposit was resolved.
    await notifyRental({
      userId: booking.customer_id,
      type: 'tool_rental_deposit_resolved',
      bookingId,
      eventKey: `resolved:${updated[0].deposit_resolved_at}`,
    });
    return res.json(updated[0]);
  } catch (err) {
    logger.error('resolveDeposit error', { err });
    return res.status(500).json({ error: 'Failed to resolve deposit' });
  }
};

const generateInvoiceNumber = async () => {
  const today = new Date();
  const dateStr = today.toISOString().split('T')[0].replace(/-/g, '');
  // G11-A15 (D-627): six random digits (900,000/day) instead of five,
  // so two invoices on the same day collide ~10x less often.
  const randomBytes = crypto.randomInt(100000, 999999).toString();
  return `INV-${dateStr}-${randomBytes}`;
};

const validateEmail = (email) => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
};

const createInvoice = async (req, res) => {
  const client = await db.connect();
  try {
    const { bookingId, deliveryMethod, recipientEmail } = req.body;
    const idempotencyKey = req.get('Idempotency-Key') || req.body.idempotencyKey;
    const ownerId = req.user.id;

    // Validate idempotency key is present and is valid UUID format
    if (!idempotencyKey) {
      return res.status(400).json({ error: 'Idempotency-Key header required' });
    }

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(idempotencyKey)) {
      return res.status(400).json({ error: 'Invalid Idempotency-Key format (must be UUID)' });
    }

    // Validate delivery method
    if (!['in_platform', 'email'].includes(deliveryMethod)) {
      return res.status(400).json({ error: 'Invalid delivery method' });
    }

    if (deliveryMethod === 'email') {
      if (!recipientEmail) {
        return res.status(400).json({ error: 'Email required for email delivery' });
      }
      if (!validateEmail(recipientEmail)) {
        return res.status(400).json({ error: 'Invalid email format' });
      }
    }

    // P3-9-F14: the owner/booking check runs BEFORE the idempotency replay
    // check. Previously a guessed (booking_id, UUID) pair returned the
    // existing invoice to anyone, leaking invoice existence and details.
    // Get booking details + owner email
    const bookingResult = await client.query(
      `SELECT trb.*, tr.name, tr.daily_rate, tr.currency AS tool_currency, cu.first_name as customer_first, cu.last_name as customer_last,
              cu.preferred_language as customer_language,
              ${contactRead.projectJoined(bookingContact)}, ou.first_name as owner_first, ou.last_name as owner_last
       FROM tool_rentals_bookings trb
       JOIN tool_rentals tr ON trb.tool_id = tr.id
       JOIN users cu ON trb.customer_id = cu.id
       JOIN users ou ON trb.owner_id = ou.id
       WHERE trb.id = $1 AND trb.owner_id = $2`,
      [bookingId, ownerId]
    );

    if (!bookingResult.rows[0]) {
      client.release();
      return res.status(404).json({ error: 'Booking not found' });
    }

    let booking = bookingResult.rows[0];

    // Verify booking status is pending (no invoice sent yet)
    if (booking.status !== 'pending') {
      client.release();
      return res.status(400).json({ error: 'Invoice already sent for this booking' });
    }

    // Check for existing invoice with same idempotency key (for this booking).
    // Only the booking owner ever reaches this point, so the replay response
    // cannot leak invoice existence to anyone else.
    const existingResult = await client.query(
      `SELECT * FROM tool_rental_invoices WHERE booking_id = $1 AND idempotency_key = $2`,
      [bookingId, idempotencyKey]
    );

    if (existingResult.rows[0]) {
      // Idempotent: return existing invoice with 202 Accepted
      client.release();
      const existingInvoice = existingResult.rows[0];
      return res.status(202).json({
        invoiceId: existingInvoice.id,
        invoiceNumber: existingInvoice.invoice_number,
        status: existingInvoice.status,
        deliveryMethod,
        isRetry: true
      });
    }

    // Preserve the existing delivery audit snapshot only after authorized replay.
    booking = contactRead.hydrateJoined(booking, bookingContact);

    // Group 11 item 568 (D-258): the owner must approve the request
    // before the first invoice. Fail closed: an invoice request from a
    // client that skipped the approval step is refused, not issued.
    if (booking.owner_approval !== 'approved') {
      client.release();
      return res.status(409).json({ error: 'owner_approval_required' });
    }

    // P3-12-F09: the owner must accept the per-booking rental terms before
    // the first invoice. Fail closed: an invoice request from a client that
    // skipped the terms modal is refused rather than silently issued.
    const termsResult = await client.query(
      `SELECT 1 FROM tool_rental_terms_acceptance WHERE booking_id = $1 AND user_role = 'owner'`,
      [bookingId]
    );
    if (termsResult.rows.length === 0) {
      client.release();
      return res.status(409).json({ error: 'owner_terms_not_accepted' });
    }

    // Get owner's payment method
    const paymentResult = await client.query(
      `SELECT id, payment_type, payment_identifier, payment_identifier_encrypted
       FROM owner_payment_methods WHERE owner_id = $1 AND is_active = TRUE`,
      [ownerId]
    );

    if (!paymentResult.rows[0]) {
      client.release();
      return res.status(400).json({ error: 'Payment method not configured. Add one in Settings under Tool rentals before invoicing.', code: 'owner_payment_not_configured' });
    }

    const paymentRow = paymentResult.rows[0];
    let decryptedIdentifier = null;

    try {
      // Try encrypted column first (new approach)
      if (paymentRow.payment_identifier_encrypted) {
        decryptedIdentifier = decrypt(paymentRow.payment_identifier_encrypted, { purpose: 'payout', table: 'owner_payment_methods', column: 'payment_identifier_encrypted', rowId: ownerId });
      }
      // Fall back to plaintext for backward compatibility
      else if (paymentRow.payment_identifier) {
        decryptedIdentifier = paymentRow.payment_identifier;
      } else {
        client.release();
        return res.status(400).json({ error: 'Payment method not properly configured' });
      }
    } catch (decryptErr) {
      client.release();
      logger.error('Failed to decrypt payment identifier', { ownerId, error: decryptErr.message });
      return res.status(500).json({ error: 'Failed to load payment method (encryption error)' });
    }

    const maskedIdentifier = maskPaymentIdentifier(paymentRow.payment_type, decryptedIdentifier);
    const encryptedIdentifier = encrypt(decryptedIdentifier, { purpose: 'payout', table: 'tool_rental_invoices', column: 'payment_identifier_encrypted', rowId: ownerId });

    // Review P3-1068: the deposit snapshotted in the booking agreement is a
    // separate invoice line collected with the rental.
    // G11S-A9: the invoice rate is the frozen agreement snapshot rate,
    // like the receipt; a listing edit after booking must not rewrite
    // the agreed rate on the invoice or its email.
    const snapshotRate = booking.agreement_snapshot?.rental?.dailyRate;
    const frozenDailyRate = Number.isFinite(Number(snapshotRate)) && Number(snapshotRate) > 0
      ? Number(snapshotRate) : booking.daily_rate;
    const depositAmount = bookingDepositAmount(booking);
    const rentalAmount = Number(booking.total_price);
    const invoiceTotal = Math.round((rentalAmount + depositAmount) * 100) / 100;

    // Start transaction
    await client.query('BEGIN');

    // Create invoice record.
    // G11-A15 (D-627): retry on an invoice-number collision instead of
    // 500ing. A failed INSERT aborts the transaction, so each attempt
    // runs behind a SAVEPOINT and rolls back to it on the unique
    // violation, then retries with a fresh number (max 5 attempts).
    // Only the invoice_number constraint retries; any other failure
    // (e.g. the idempotency key) throws straight to the outer catch.
    let invoice = null;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const invoiceNumber = await generateInvoiceNumber();
      await client.query('SAVEPOINT invoice_number');
      try {
        const invoiceResult = await client.query(
          `INSERT INTO tool_rental_invoices
           (booking_id, invoice_number, customer_id, owner_id, tool_id, start_date, end_date, daily_rate, total_amount,
            payment_type, payment_identifier, payment_identifier_encrypted, owner_payment_method_id, idempotency_key,
            rental_amount, deposit_amount, currency)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
           RETURNING *`,
          [
            bookingId,
            invoiceNumber,
            booking.customer_id,
            ownerId,
            booking.tool_id,
            booking.start_date,
            booking.end_date,
            frozenDailyRate,
            invoiceTotal,
            paymentRow.payment_type,
            maskedIdentifier,
            encryptedIdentifier,
            paymentRow.id,
            idempotencyKey,
            rentalAmount,
            depositAmount,
            // G11R-A2/B4: freeze the booking currency (stamped from the
            // listing at booking time); the listing currency is the
            // fallback for bookings made before stamping existed.
            booking.currency || booking.tool_currency || null
          ]
        );
        invoice = invoiceResult.rows[0];
        await client.query('RELEASE SAVEPOINT invoice_number');
        break;
      } catch (insertErr) {
        await client.query('ROLLBACK TO SAVEPOINT invoice_number');
        await client.query('RELEASE SAVEPOINT invoice_number');
        const isCollision = insertErr.code === '23505'
          && String(insertErr.constraint || '').includes('invoice_number');
        if (!isCollision || attempt === 5) throw insertErr;
      }
    }
    await client.query(
      `UPDATE tool_rentals_bookings SET deposit_amount = $2, deposit_status = $3 WHERE id = $1`,
      [bookingId, depositAmount, depositAmount > 0 ? 'due' : 'none']
    );

    // Handle email delivery if requested
    let emailDeliveryStatus = 'sent';
    let emailDeliveryError = null;

    if (deliveryMethod === 'email') {
      // Prepare invoice data for email
      const invoiceForEmail = {
        ...invoice,
        payment_identifier: maskedIdentifier,
        owner_first: booking.owner_first || '',
        owner_last: booking.owner_last || '',
        owner_email: booking.owner_email,
        customer_email: recipientEmail || booking.customer_email,
        customer_first: booking.customer_first || '',
        customer_last: booking.customer_last || '',
        tool_name: booking.name,
        daily_rate: frozenDailyRate,
        customer_language: booking.customer_language || 'en',
        // Stamped invoice currency only; never the recipient's
        // preferred currency (G11R-A2/B4).
        currency: invoice.currency || null,
      };

      // Attempt to send email (with retries) in the recipient's preferred language
      const emailResult = await sendInvoiceEmail(invoiceForEmail, recipientEmail || booking.customer_email, 3, invoiceForEmail.customer_language);

      if (!emailResult.success) {
        // Email failed - don't mark as sent
        emailDeliveryStatus = 'failed';
        emailDeliveryError = emailResult.error;
        // Review P3-852: mask the recipient address in logs (PII).
        logger.warn('Invoice email delivery failed', {
          invoiceId: invoice.id,
          recipientEmail: maskEmail(recipientEmail || booking.customer_email),
          error: emailDeliveryError,
        });
      } else {
        logger.info('Invoice email delivered', {
          invoiceId: invoice.id,
          recipientEmail: maskEmail(recipientEmail || booking.customer_email),
        });
      }
    }

    // Log delivery attempt
    await client.query(
      `INSERT INTO invoice_delivery_log (invoice_id, delivery_method, recipient_email, sender_email, delivery_status, email_delivery_errors)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        invoice.id,
        deliveryMethod,
        recipientEmail || booking.customer_email,
        booking.owner_email,
        emailDeliveryStatus,
        emailDeliveryError
      ]
    );

    // If email delivery failed, return 503 Service Unavailable
    if (emailDeliveryStatus === 'failed') {
      await client.query('ROLLBACK');
      client.release();
      return res.status(503).json({
        error: 'Email service temporarily unavailable',
        message: 'Failed to send invoice email. Please try again later.',
        details: emailDeliveryError
      });
    }

    // Update booking status
    await client.query(
      `UPDATE tool_rentals_bookings SET status = 'invoice_sent', invoice_sent_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [bookingId]
    );

    await client.query('COMMIT');

    client.release();

    // G11-A5 (D-609): the renter is told in-app whichever delivery
    // method was used; in_platform delivery sends no email at all.
    await notifyRental({
      userId: booking.customer_id,
      type: 'tool_rental_invoice_sent',
      bookingId,
      eventKey: `sent:${invoice.id}`,
    });

    res.json({
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoice_number,
      status: 'sent',
      deliveryMethod,
      currency: invoice.currency || null
    });

    logger.info('Invoice created and sent', {
      invoiceId: invoice.id,
      bookingId,
      deliveryMethod
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    logger.error('createInvoice error', { err });
    res.status(500).json({ error: 'Failed to create invoice' });
  }
};

const getInvoice = async (req, res) => {
  try {
    const { invoiceId } = req.params;
    const userId = req.user.id;

    const result = await db.query(
      `SELECT tri.*, tr.name, u.first_name, u.last_name
       FROM tool_rental_invoices tri
       JOIN tool_rentals tr ON tri.tool_id = tr.id
       JOIN users u ON tri.owner_id = u.id
       WHERE tri.id = $1 AND (tri.customer_id = $2 OR tri.owner_id = $2)`,
      [invoiceId, userId]
    );

    if (!result.rows[0]) {
      return res.status(404).json({
        error: 'Invoice not found',
        code: 'INVOICE_NOT_FOUND',
        message: 'The invoice you requested does not exist or you do not have permission to view it.'
      });
    }

    const invoice = {
      ...result.rows[0],
      ...rentalInvoicePaymentView(result.rows[0]),
    };

    // Mark as viewed if customer
    if (invoice.customer_id === userId && invoice.status === 'sent') {
      await db.query(
        `UPDATE invoice_delivery_log SET read_at = CURRENT_TIMESTAMP WHERE invoice_id = $1 AND delivery_method = 'in_platform'`,
        [invoiceId]
      );
      await db.query(
        `UPDATE tool_rental_invoices SET status = 'viewed' WHERE id = $1`,
        [invoiceId]
      );
      invoice.status = 'viewed';
    }

    res.json(invoice);
  } catch (err) {
    logger.error('getInvoice error', { err });
    res.status(500).json({
      error: 'Failed to load invoice',
      code: 'INVOICE_LOAD_ERROR',
      message: 'An unexpected error occurred while loading the invoice. Please try again.'
    });
  }
};

const generateInvoicePDF = async (req, res) => {
  try {
    const { invoiceId } = req.params;
    const userId = req.user.id;

    const result = await db.query(
      `SELECT tri.*, tr.name as tool_name, tr.daily_rate,
              uo.first_name as owner_first, uo.last_name as owner_last, ${contactRead.projectJoined(pdfContacts)},
              uc.first_name as customer_first, uc.last_name as customer_last
       FROM tool_rental_invoices tri
       JOIN tool_rentals tr ON tri.tool_id = tr.id
       JOIN users uo ON tri.owner_id = uo.id
       JOIN users uc ON tri.customer_id = uc.id
       WHERE tri.id = $1 AND (tri.customer_id = $2 OR tri.owner_id = $2)`,
      [invoiceId, userId]
    );

    if (!result.rows[0]) {
      return res.status(404).json({
        error: 'Invoice not found',
        code: 'INVOICE_NOT_FOUND',
        message: 'The invoice you requested does not exist or you do not have permission to access it.'
      });
    }

    const invoice = contactRead.hydrateJoined(result.rows[0], pdfContacts);
    const paymentView = rentalInvoicePaymentView(invoice);

    const baseUrl = process.env.CLIENT_URL || 'https://oxsteed.com';
    // G11-A16 (D-1919): same CTA as the invoice email — the QR must
    // land the renter on the booking's payment section, not on the
    // browse page with a toast. tri.* carries booking_id.
    const paymentLink = invoice.booking_id
      ? `${baseUrl}/my-bookings?bookingId=${encodeURIComponent(invoice.booking_id)}&openPayment=1`
      : `${baseUrl}/tool-rentals?rentalInvoiceId=${encodeURIComponent(invoice.id)}`;
    const qrCodeDataUrl = await QRCode.toDataURL(paymentLink);

    const doc = new PDFDocument();

    // Header
    doc.fontSize(24).font('Helvetica-Bold').text('INVOICE', { align: 'left' });
    doc.fontSize(10).font('Helvetica').text(`Invoice #: ${invoice.invoice_number}`, { align: 'left' });
    doc.text(`Date: ${new Date(invoice.created_at).toLocaleDateString()}`, { align: 'left' });

    doc.moveTo(50, 100).lineTo(550, 100).stroke();

    // OxSteed info
    doc.fontSize(10).text('OxSteed - Tool Rental Marketplace', 50, 110);
    doc.text('Technology Facilitator', { underline: false });

    // Billing info
    doc.fontSize(10).font('Helvetica-Bold').text('BILL TO:', 50, 160);
    doc
      .font('Helvetica')
      .fontSize(10)
      .text(`${invoice.customer_first} ${invoice.customer_last}`, 50, 180)
      .text(invoice.customer_email, { link: `mailto:${invoice.customer_email}` });

    // Owner info
    doc.fontSize(10).font('Helvetica-Bold').text('FROM:', 300, 160);
    doc
      .font('Helvetica')
      .fontSize(10)
      .text(`${invoice.owner_first} ${invoice.owner_last}`, 300, 180)
      .text(invoice.owner_email, { link: `mailto:${invoice.owner_email}` });

    // Invoice details
    doc.moveTo(50, 240).lineTo(550, 240).stroke();
    doc.fontSize(10).font('Helvetica-Bold').text('RENTAL DETAILS', 50, 250);

    const table = {
      x: 50,
      y: 280,
      width: 500,
      rows: [
        {
          cells: [
            { text: 'Tool', width: 200, bold: true },
            { text: 'Start Date', width: 100, bold: true },
            { text: 'End Date', width: 100, bold: true },
            { text: 'Rate', width: 100, bold: true }
          ]
        },
        {
          cells: [
            { text: invoice.tool_name, width: 200 },
            { text: new Date(invoice.start_date).toLocaleDateString(), width: 100 },
            { text: new Date(invoice.end_date).toLocaleDateString(), width: 100 },
            { text: `${formatRentalMoney(invoice.daily_rate, invoice.currency)}/day`, width: 100 }
          ]
        }
      ]
    };

    // Simple table rendering
    let y = table.y;
    table.rows.forEach((row, idx) => {
      doc.fontSize(10);
      if (idx === 0) doc.font('Helvetica-Bold');
      else doc.font('Helvetica');

      let x = table.x;
      row.cells.forEach(cell => {
        doc.text(cell.text, x, y, { width: cell.width });
        x += cell.width;
      });
      y += 25;
    });

    // Review P3-1068: show the refundable deposit as its own line.
    const depositLine = Number(invoice.deposit_amount || 0);
    if (depositLine > 0) {
      doc.fontSize(10).font('Helvetica')
        .text(`Rental: ${formatRentalMoney(invoice.rental_amount ?? (Number(invoice.total_amount) - depositLine), invoice.currency)}`, 350, y)
        .text(`Refundable security deposit (held by owner): ${formatRentalMoney(depositLine, invoice.currency)}`, 50, y + 15, { width: 500 });
      y += 30;
    }

    // Total
    doc.moveTo(50, y + 10).lineTo(550, y + 10).stroke();
    doc.fontSize(14).font('Helvetica-Bold').text(`TOTAL: ${formatRentalMoney(invoice.total_amount, invoice.currency)}`, 350, y + 20);

    // QR Code section
    doc.fontSize(10).font('Helvetica-Bold').text('PAYMENT INSTRUCTIONS', 50, y + 80);
    doc
      .fontSize(9)
      .font('Helvetica')
      .text(`Payment Method: ${invoice.payment_type.toUpperCase()}`, 50, y + 105)
      .text(`Account: ${paymentView.payment_identifier_masked}`, 50, y + 125)
      .text('Open OxSteed for full payment instructions or scan below:', 50, y + 150);

    // Add QR code image
    const qrSize = 150;
    const qrX = 50;
    const qrY = y + 170;
    doc.image(Buffer.from(qrCodeDataUrl.split(',')[1], 'base64'), qrX, qrY, { width: qrSize });

    // Terms section
    doc.fontSize(8).font('Helvetica').text(
      'This invoice is issued by the tool owner. Both parties agree that OxSteed is a technology facilitator only and does not control user behavior. Disputes should be resolved through your bank\'s chargeback process.',
      50,
      y + 350,
      { width: 500 }
    );

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="invoice-${invoice.invoice_number}.pdf"`);
    doc.pipe(res);
    doc.end();

    logger.info('Invoice PDF generated', { invoiceId, invoiceNumber: invoice.invoice_number });
  } catch (err) {
    logger.error('generateInvoicePDF error', { err });
    res.status(500).json({
      error: 'Failed to generate PDF',
      code: 'PDF_GENERATION_ERROR',
      message: 'The invoice PDF could not be generated. Please try again, or contact support if the problem persists.'
    });
  }
};

const { notifyRental } = require('../utils/toolRentalNotifications');

// G11-A1/A3 (D-603): step 1 of the two-step payment confirmation. The
// renter records payment proof (reference + amount) after paying
// off-platform. Recording proof never flips the booking: it stays
// invoice_sent until the owner confirms receipt (confirmPayment below).
// The amount must equal the invoice total, so a partial or mistyped
// payment cannot pose as the full amount. Re-recording overwrites the
// proof while the booking is still invoice_sent; the owner is notified
// (email + in-app) on every record, failure-safe.
const recordPayment = async (req, res) => {
  const client = await db.connect();
  try {
    const { invoiceId } = req.params;
    const customerId = req.user.id;
    const reference = typeof req.body?.reference === 'string' ? req.body.reference.trim().slice(0, 200) : '';
    const amount = Number(req.body?.amount);

    const invoiceResult = await client.query(
      `SELECT tri.*, trb.status as booking_status
       FROM tool_rental_invoices tri
       JOIN tool_rentals_bookings trb ON tri.booking_id = trb.id
       WHERE tri.id = $1 AND tri.customer_id = $2`,
      [invoiceId, customerId]
    );

    if (!invoiceResult.rows[0]) {
      client.release();
      return res.status(404).json({ error: 'Invoice not found' });
    }

    const invoice = invoiceResult.rows[0];

    if (invoice.status === 'payment_confirmed') {
      client.release();
      return res.status(400).json({ error: 'Payment already confirmed. Invoices are immutable after confirmation.' });
    }
    if (invoice.booking_status !== 'invoice_sent') {
      client.release();
      return res.status(400).json({ error: 'Booking is not in correct state for recording payment' });
    }
    if (!reference) {
      client.release();
      return res.status(400).json({ error: 'A payment reference is required', code: 'reference_required' });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      client.release();
      return res.status(400).json({ error: 'A payment amount over 0 is required', code: 'invalid_amount' });
    }
    if (Math.abs(amount - Number(invoice.total_amount)) > 0.009) {
      client.release();
      return res.status(400).json({
        error: 'The recorded amount must equal the invoice total',
        code: 'amount_mismatch',
        expected_amount: Number(invoice.total_amount),
      });
    }

    await client.query('BEGIN');
    const { rows: updated } = await client.query(
      `UPDATE tool_rental_invoices
          SET payment_proof_reference = $2, payment_proof_amount = $3,
              payment_proof_submitted_at = CURRENT_TIMESTAMP, payment_proof_submitted_by = $4
        WHERE id = $1 RETURNING *`,
      [invoiceId, reference, Math.round(amount * 100) / 100, customerId]
    );
    await client.query(
      `INSERT INTO invoice_audit_log (invoice_id, previous_status, new_status, changed_by, change_reason)
       VALUES ($1, $2, $3, $4, $5)`,
      [invoiceId, invoice.status, invoice.status, customerId, `Payment proof recorded (reference ${reference})`]
    );
    await client.query('COMMIT');
    client.release();

    const proofInvoice = updated[0];
    // Notify the owner (email + in-app, failure-safe): they must confirm
    // receipt before the booking can leave invoice_sent.
    try {
      const ownerData = {rows:[await rentalContact(invoice.owner_id)]};
      const toolData = await db.query('SELECT name FROM tool_rentals WHERE id = $1', [invoice.tool_id]);
      if (ownerData.rows[0] && toolData.rows[0]) {
        const bookingEmailService = require('../services/bookingEmailService');
        bookingEmailService.sendPaymentProofReceived(
          { id: invoice.booking_id, start_date: invoice.start_date, end_date: invoice.end_date, total_price: invoice.total_amount },
          toolData.rows[0], ownerData.rows[0], { reference, amount: Math.round(amount * 100) / 100 },
        );
      }
    } catch (notifyErr) {
      logger.warn('recordPayment owner email failed', { invoiceId, error: notifyErr.message });
    }
    // Awaited but failure-safe (the helper never throws): the proof
    // notice must be recorded before the response, or a fast client can
    // observe the booking before the owner was told. Same shape as the
    // Wave 3 escalation notices.
    await notifyRental({
      userId: invoice.owner_id,
      type: 'tool_rental_payment_proof_submitted',
      bookingId: invoice.booking_id,
      eventKey: `proof:${proofInvoice.payment_proof_submitted_at}`,
      data: { invoice_id: String(invoiceId), reference },
    });

    res.json({
      status: proofInvoice.status,
      invoiceId,
      payment_proof_reference: proofInvoice.payment_proof_reference,
      payment_proof_amount: Number(proofInvoice.payment_proof_amount),
      payment_proof_submitted_at: proofInvoice.payment_proof_submitted_at,
      message: 'Payment recorded. The booking stays unpaid until the owner confirms receipt.',
    });
    logger.info('Rental payment proof recorded', { invoiceId, bookingId: invoice.booking_id, customerId });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    logger.error('recordPayment error', { err });
    res.status(500).json({ error: 'Failed to record payment' });
  }
};

// G11-A1/A3 (D-603): step 2 of the two-step payment confirmation. Only
// the OWNER confirms receipt, and only after the renter recorded proof.
// Renter self-attestation alone never flips payment_confirmed: the
// previous renter-only confirmPayment was the G11-A3 hole (a renter
// could confirm a $180 rental + $200 deposit without paying, and the
// invoice became immutable). On success the invoice becomes immutable
// and the deposit due becomes held, exactly as before.
const confirmPayment = async (req, res) => {
  const client = await db.connect();
  try {
    const { invoiceId } = req.params;
    const ownerId = req.user.id;

    const invoiceResult = await client.query(
      `SELECT tri.*, trb.status as booking_status
       FROM tool_rental_invoices tri
       JOIN tool_rentals_bookings trb ON tri.booking_id = trb.id
       WHERE tri.id = $1 AND tri.owner_id = $2`,
      [invoiceId, ownerId]
    );

    if (!invoiceResult.rows[0]) {
      client.release();
      return res.status(404).json({ error: 'Invoice not found' });
    }

    const invoice = invoiceResult.rows[0];

    // Prevent double-confirmation (invoice immutability)
    if (invoice.status === 'payment_confirmed') {
      client.release();
      return res.status(400).json({ error: 'Payment already confirmed. Invoices are immutable after confirmation.' });
    }

    // Ensure booking is in correct state
    if (invoice.booking_status !== 'invoice_sent') {
      client.release();
      return res.status(400).json({ error: 'Booking is not in correct state for payment confirmation' });
    }

    // The renter must have recorded proof first: the owner confirms
    // receipt of a real payment, not an unattested claim.
    if (!invoice.payment_proof_submitted_at || !invoice.payment_proof_reference) {
      client.release();
      return res.status(409).json({
        error: 'The renter must record payment proof before the owner can confirm receipt',
        code: 'payment_proof_required',
      });
    }

    // Transaction for atomicity
    await client.query('BEGIN');

    const previousStatus = invoice.status;

    // Update invoice status
    await client.query(
      `UPDATE tool_rental_invoices SET status = 'payment_confirmed', payment_confirmed_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [invoiceId]
    );

    // Update booking status (immutable after this)
    await client.query(
      `UPDATE tool_rentals_bookings SET status = 'payment_confirmed', payment_confirmed_at = CURRENT_TIMESTAMP,
         deposit_status = CASE WHEN deposit_status = 'due' THEN 'held' ELSE deposit_status END,
         deposit_received_at = CASE WHEN deposit_status = 'due' THEN CURRENT_TIMESTAMP ELSE deposit_received_at END
       WHERE id = $1`,
      [invoice.booking_id]
    );

    // Log to audit trail
    await client.query(
      `INSERT INTO invoice_audit_log (invoice_id, previous_status, new_status, changed_by, change_reason)
       VALUES ($1, $2, $3, $4, $5)`,
      [invoiceId, previousStatus, 'payment_confirmed', ownerId, 'Payment receipt confirmed by owner']
    );

    await client.query('COMMIT');
    client.release();

    // Notify the renter (email + in-app, failure-safe): the booking is
    // paid and pickup can proceed.
    try {
      const customerData = {rows:[await rentalContact(invoice.customer_id)]};
      const toolData = await db.query('SELECT name FROM tool_rentals WHERE id = $1', [invoice.tool_id]);
      if (customerData.rows[0] && toolData.rows[0]) {
        const bookingEmailService = require('../services/bookingEmailService');
        bookingEmailService.sendPaymentConfirmed(
          { id: invoice.booking_id, start_date: invoice.start_date, end_date: invoice.end_date, total_price: invoice.total_amount },
          toolData.rows[0], customerData.rows[0],
        );
      }
      // G11-A5 (D-609): the owner gets a confirmation record of their
      // own (booking paid, deposit held).
      const ownerData = {rows:[await rentalContact(invoice.owner_id)]};
      if (ownerData.rows[0] && toolData.rows[0]) {
        const bookingEmailService = require('../services/bookingEmailService');
        bookingEmailService.sendPaymentConfirmedToOwner(
          { id: invoice.booking_id, start_date: invoice.start_date, end_date: invoice.end_date, total_price: invoice.total_amount },
          toolData.rows[0], ownerData.rows[0],
        );
      }
    } catch (notifyErr) {
      logger.warn('confirmPayment renter email failed', { invoiceId, error: notifyErr.message });
    }
    // Awaited but failure-safe, same shape as the proof notice above.
    await notifyRental({
      userId: invoice.customer_id,
      type: 'tool_rental_payment_confirmed',
      bookingId: invoice.booking_id,
      eventKey: `confirmed:${invoiceId}`,
      data: { invoice_id: String(invoiceId) },
    });

    res.json({ status: 'payment_confirmed', invoiceId, message: 'Invoice is now immutable' });

    logger.info('Payment confirmed and invoice immutable', { invoiceId, bookingId: invoice.booking_id, ownerId });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    logger.error('confirmPayment error', { err });
    res.status(500).json({ error: 'Failed to confirm payment' });
  }
};

module.exports = { createInvoice, getInvoice, generateInvoicePDF, confirmPayment, recordPayment, resolveDeposit, bookingDepositAmount };

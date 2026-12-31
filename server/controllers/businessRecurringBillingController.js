const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { isValidCurrencyCode, minorUnitsPerMajor } = require('../utils/currencyPrecision');
const { issueBearerToken, withoutBearerToken } = require('../security/bearerTokens');
const serializeInvoice = (row) => withoutBearerToken(row, 'public_token', 'publicTokenOnFile'); // D-2823

const VALID_FREQUENCIES = new Set(['weekly', 'biweekly', 'monthly', 'quarterly', 'annually']);
const VALID_STATUSES = new Set(['active', 'paused', 'cancelled']);

function normalizeAmount(value) {
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 1000000000 ? amount : null;
}

function normalizeDate(value) {
  const date = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date ? null : date;
}

function normalizeFrequency(value) {
  if (value === 'yearly') return 'annually';
  return VALID_FREQUENCIES.has(value) ? value : null;
}

// Contract amounts are legacy hundredths; dates use UTC calendar recurrence
// and preserve an anchor day so February never permanently shifts a schedule.
function calendarDate(value) {
  return value instanceof Date ? value.toISOString().slice(0,10) : String(value).slice(0,10);
}
function movePeriod(value, frequency, anchor, direction) {
  const date = new Date(calendarDate(value)+'T00:00:00Z');
  const days = {weekly:7,biweekly:14}[frequency];
  if(days) date.setUTCDate(date.getUTCDate()+days*direction);
  else {
    const months = {monthly:1,quarterly:3,annually:12}[frequency];
    date.setUTCDate(1); date.setUTCMonth(date.getUTCMonth()+months*direction);
    const last = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
    date.setUTCDate(Math.min(anchor,last));
  }
  return calendarDate(date);
}

exports.listRecurring = async (req, res, next) => {
  const { businessId } = req.params;
  const { status } = req.query;
  try {
    const params = [businessId];
    const statusClause = status ? ` AND rb.status = $${params.push(status)}` : '';
    const rows = await pool.query(
      `SELECT rb.*
       FROM business_recurring_billing rb
       WHERE rb.business_id = $1${statusClause} ORDER BY rb.created_at DESC`,
      params
    );
    // Keep the original array response used by the active Business Hub manager.
    res.json(rows.rows);
  } catch (err) { next(err); }
};

exports.createRecurring = async (req, res, next) => {
  const { businessId } = req.params;
  const {
    client_name, client_email, description, amount_cents, frequency,
    start_date, next_billing_date, notes,
  } = req.body;
  const amount = normalizeAmount(amount_cents);
  const billingDate = normalizeDate(next_billing_date || start_date);
  const normalizedFrequency = normalizeFrequency(frequency);
  if (!String(client_name || '').trim() || !description?.trim() || !amount || !normalizedFrequency || !billingDate) {
    return res.status(400).json({ error: 'client_name, description, positive amount_cents, valid frequency, and billing date are required' });
  }
  try {
    const {rows:[biz]}=await pool.query("SELECT currency_code FROM businesses WHERE id=$1",[businessId]);
    if(!isValidCurrencyCode(biz?.currency_code)) return res.status(409).json({error:"Business currency must be configured",code:"recurring_currency_unverified"});
    if(!Number.isSafeInteger(amount*minorUnitsPerMajor(biz.currency_code)/100))return res.status(400).json({error:"Amount cannot be represented in business currency"});
    const row = await pool.query(
      `INSERT INTO business_recurring_billing
         (business_id, client_name, client_email, description, amount_cents, frequency, next_billing_date, notes, created_by,currency_code,billing_anchor_day)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [businessId, client_name.trim(), client_email || null, description.trim(), amount, normalizedFrequency, billingDate, notes || null, req.user?.id || null,biz.currency_code,Number(billingDate.slice(8))]
    );
    res.status(201).json(row.rows[0]);
  } catch (err) { next(err); }
};

exports.updateRecurring = async (req, res, next) => {
  const { businessId, id: billingId } = req.params;
  const { client_name, client_email, description, amount_cents, frequency, next_billing_date, start_date, status, notes } = req.body;
  const amount = amount_cents === undefined ? null : normalizeAmount(amount_cents);
  const billingDate = next_billing_date === undefined && start_date === undefined
    ? null
    : normalizeDate(next_billing_date || start_date);
  if (client_name !== undefined && !String(client_name || '').trim()) return res.status(400).json({ error: 'client_name cannot be empty' });
  if (description !== undefined && !String(description || '').trim()) return res.status(400).json({ error: 'description cannot be empty' });
  if (amount_cents !== undefined && !amount) return res.status(400).json({ error: 'amount_cents must be a positive integer' });
  const normalizedFrequency = frequency === undefined ? null : normalizeFrequency(frequency);
  if (frequency !== undefined && !normalizedFrequency) return res.status(400).json({ error: 'Invalid frequency' });
  if ((next_billing_date !== undefined || start_date !== undefined) && !billingDate) return res.status(400).json({ error: 'Invalid billing date' });
  if (status !== undefined && !VALID_STATUSES.has(status)) return res.status(400).json({ error: 'Invalid status' });
  try {
    const row = await pool.query(
      `UPDATE business_recurring_billing SET
       client_name=COALESCE($1, client_name), client_email=CASE WHEN $11::boolean THEN $2 ELSE client_email END,
       description=COALESCE($3, description), amount_cents=COALESCE($4, amount_cents),
       frequency=COALESCE($5, frequency), next_billing_date=COALESCE($6, next_billing_date),
       status=COALESCE($7,status), notes=CASE WHEN $12::boolean THEN $8 ELSE notes END,
       billing_anchor_day=CASE WHEN $6::date IS NOT NULL AND next_billing_date<>$6::date THEN EXTRACT(DAY FROM $6::date)::smallint ELSE billing_anchor_day END,
       cancelled_at=CASE WHEN $7='cancelled' AND status<>'cancelled' THEN NOW()
                         WHEN $7 IS NOT NULL AND $7<>'cancelled' THEN NULL
                         ELSE cancelled_at END,
       updated_at=NOW()
       WHERE id=$9 AND business_id=$10 RETURNING *`,
      [client_name === undefined ? null : client_name.trim(), client_email === undefined ? null : client_email || null,
        description === undefined ? null : description.trim(), amount, normalizedFrequency, billingDate, status || null,
        notes === undefined ? null : notes, billingId, businessId, client_email!==undefined, notes!==undefined]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(row.rows[0]);
  } catch (err) { next(err); }
};

exports.deleteRecurring = async (req, res, next) => {
  const { businessId, id: billingId } = req.params;
  try {
    const { rowCount } = await pool.query('DELETE FROM business_recurring_billing WHERE id=$1 AND business_id=$2', [billingId, businessId]);
    if (!rowCount) return res.status(404).json({ error: 'Not found' });
    res.json({ success: true });
  } catch (err) { next(err); }
};

exports.toggleStatus = async (req, res, next) => {
  const { businessId, id: billingId } = req.params;
  try {
    const row = await pool.query(
      `UPDATE business_recurring_billing
       SET status = CASE WHEN status = 'active' THEN 'paused' ELSE 'active' END,
           updated_at = NOW()
       WHERE id=$1 AND business_id=$2 RETURNING *`,
      [billingId, businessId]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(row.rows[0]);
  } catch (err) { next(err); }
};

exports.generateInvoice = async (req, res, next) => {
  const { businessId, id: billingId } = req.params;
  try {
    const generated = await withTransaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`recurring-invoice:${billingId}`]);
      const billingRow = await client.query(
        'SELECT * FROM business_recurring_billing WHERE id=$1 AND business_id=$2 FOR UPDATE',
        [billingId, businessId]
      );
      if (!billingRow.rows.length) return { missing: true };
      const billing = billingRow.rows[0];

      // P3-9-F04 (fail closed): cancelled or paused plans must never mint an
      // invoice, even via direct API calls that bypass the scheduler. Only
      // 'active' plans generate invoices.
      if (billing.status !== 'active') return { planInactive: true };

      const due=calendarDate(billing.next_billing_date);
      const anchor=Number(billing.billing_anchor_day||due.slice(8));
      const expected=req.body?.billing_date;
      if(expected!==undefined && !normalizeDate(expected))return {invalidPeriod:true};
      // Explicit target date is a durable idempotency identity. Legacy callers
      // without a target can mint the first invoice but only replay afterwards.
      const latestRow=await client.query(
        `SELECT * FROM business_invoices WHERE business_id=$1 AND recurring_billing_id=$2
         AND status<>'cancelled' ORDER BY COALESCE(recurring_due_date,billing_period_start) DESC NULLS LAST,id DESC`,
        [businessId,billingId]);
      const latest=latestRow.rows[0];
      const previous=expected && latestRow.rows.find(r=>r.recurring_due_date && calendarDate(r.recurring_due_date)===expected);
      if(previous)return {invoice:previous,replay:true};
      if(!expected && latest)return {invoice:latest,replay:true};
      if(expected && expected!==due)return {alreadyBilled:true,latest};
      if(!isValidCurrencyCode(billing.currency_code))return {currencyUnverified:true};
      if(!Number.isSafeInteger(Number(billing.amount_cents)*minorUnitsPerMajor(billing.currency_code)/100))return {currencyUnverified:true};
      const periodStart=movePeriod(due,billing.frequency,anchor,-1);
      const nextDue=movePeriod(due,billing.frequency,anchor,1);
      if(latest?.billing_period_start && calendarDate(latest.billing_period_start)>=periodStart)return {alreadyBilled:true,latest};
      // Historical pre-period invoices are not safe to silently duplicate.
      const duplicate=await client.query(
        `SELECT * FROM business_invoices WHERE business_id=$1 AND notes=$2 AND recurring_billing_id IS NULL
         AND status<>'cancelled' ORDER BY created_at DESC LIMIT 1`,[businessId,`Generated from recurring billing ${billingId}`]);
      if(duplicate.rows[0])return {alreadyBilled:true,latest:duplicate.rows[0]};
      const businessRow = await client.query(
        `UPDATE businesses SET invoice_seq = invoice_seq + 1
         WHERE id = $1 RETURNING invoice_seq, user_id`,
        [businessId]
      );
      if (!businessRow.rows.length) return { businessMissing: true };

    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 14);
    const invoiceNumber = `INV-${new Date().getFullYear()}-${String(businessRow.rows[0].invoice_seq).padStart(4, '0')}`;
    const amount = Number(billing.amount_cents) / 100;

    const lineItems = JSON.stringify([{
      description: billing.description || 'Recurring service',
      quantity: 1,
      unit_price: amount,
      amount,
    }]);

    const { token: publicToken, stored: storedPublicToken } = issueBearerToken();
    let invoiceRow;
    try {
      invoiceRow = await client.query(
        `INSERT INTO business_invoices
           (user_id, business_id, invoice_number, client_name, client_email,
            status, due_date, subtotal, invoice_tax_rate, tax_amount, total, line_items, notes, public_token,
            recurring_billing_id, billing_period_start, currency_code,recurring_due_date)
         VALUES ($1,$2,$3,$4,$5,'draft',$6,$7,0,0,$7,$8,$9,$10,$11,$12,$13,$14)
         RETURNING *`,
        [
          businessRow.rows[0].user_id, businessId, invoiceNumber,
          billing.client_name, billing.client_email, dueDate, amount,
          lineItems, `Generated from recurring billing ${billingId}`,
          storedPublicToken, billingId, periodStart,billing.currency_code,due,
        ]
      );
    } catch (err) { throw err; }

    // Advance next_billing_date by one period
    await client.query(
      `UPDATE business_recurring_billing
       SET next_billing_date=$2,billing_anchor_day=$3,last_billed_at=$4,updated_at=NOW()
       WHERE id=$1`,
      [billingId,nextDue,anchor,due]
    );

      return { invoice: invoiceRow.rows[0], replay: false, publicToken };
    }, 'generate_recurring_invoice');
    if (generated.missing) return res.status(404).json({ error: 'Not found' });
    if (generated.businessMissing) return res.status(404).json({ error: 'Business not found' });
    if (generated.planInactive) {
      return res.status(409).json({
        error: 'This recurring billing plan is not active. Only active plans can generate invoices.',
        code: 'billing_plan_inactive',
      });
    }
    if(generated.invalidPeriod)return res.status(400).json({error:"Invalid billing_date"});
    if(generated.currencyUnverified)return res.status(409).json({error:"Billing currency is unknown or amount invalid",code:"recurring_currency_unverified"});
    if (generated.alreadyBilled) {
      return res.status(409).json({
        error: 'This billing period was already invoiced. Move the next billing date forward to bill a new period.',
        code: 'billing_period_already_billed',
        invoice: generated.latest ? serializeInvoice(generated.latest) : null,
      });
    }
    // Shown once on mint (D-2823); a replay cannot read the link back.
    res.status(generated.replay ? 200 : 201).json({
      ...serializeInvoice(generated.invoice),
      ...(generated.publicToken ? { publicTokenOnFile: true, publicToken: generated.publicToken } : {}),
    });
  } catch (err) { next(err); }
};

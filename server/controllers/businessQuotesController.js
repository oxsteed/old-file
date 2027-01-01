const pool = require('../db');
const {AppError}=require('../utils/apiError');
const draftRequest=require('../utils/businessDraftRequest');
const crypto = require('crypto');
const logger = require('../utils/logger');
const { PLATFORM_CURRENCY_MINOR_UNITS } = require('../utils/platformCurrencies');
const { withTransaction } = require('../utils/transaction');
const quotePolicy = require('../services/businessOwner/policyService');
const {resolveMemberScopes}=require('../services/businessMemberScope');
const { logBusinessAction } = require('../services/businessAuditLog');
const {
  issueBearerToken, bearerTokenCandidates, withoutBearerToken,
} = require('../security/bearerTokens');

// D-2822: read-back serializers never return the stored token form.
// The plaintext exists only in the create/send/link-rotation response
// that minted it (shown once); every other read is tokenOnFile only.
const serializeQuote = (row) => withoutBearerToken(draftRequest.omitRequest(row), 'token', 'tokenOnFile');
const serializeInvoice = (row) => withoutBearerToken(draftRequest.omitRequest(row), 'public_token', 'publicTokenOnFile');

const VALID_STATUSES = new Set(['draft', 'sent', 'approved', 'declined', 'expired', 'converted']);

function normalizeLineItems(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    return { error: 'At least one line item is required' };
  }

  const items = value.map((item) => {
    const quantityText=String(item?.quantity??'');
    const quantity=/^\d+(?:\.\d{1,6})?$/.test(quantityText)?Number(quantityText):NaN;
    let unitPriceCents;
    if(item?.unit_price_cents!==undefined){
      const v=String(item.unit_price_cents??'');unitPriceCents=/^\d+$/.test(v)?Number(v):NaN;
    }else{
      const raw=String(item?.unit_price??'');
      if(!/^\d+(?:\.\d{1,2})?$/.test(raw))unitPriceCents=NaN;
      else{const [whole,frac='']=raw.split('.');unitPriceCents=Number(BigInt(whole)*100n+BigInt(frac.padEnd(2,'0')||'0'));}
    }
    const description = String(item?.description || '').trim();
    if (!description || description.length > 500
      || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1000000
      || !Number.isFinite(unitPriceCents) || !Number.isInteger(unitPriceCents)
      || unitPriceCents < 0 || unitPriceCents > 100000000) {
      return null;
    }
    return {
      ...item,
      description,
      quantity,
      unit_price: unitPriceCents / 100,
      unit_price_cents: unitPriceCents,
    };
  });

  if (items.some((item) => !item)) return { error: 'Each line item needs a description, positive quantity, and valid price' };
  return { items };
}

function normalizeValidUntil(value) {
  if (value == null || value === '') return { value: null };
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return { error: true };
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0,10) !== value || value.startsWith('0000')) return { error: true };
  return { value };
}

function normalizeTaxRate(value) {
  const taxRate = Number(value);
  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) return null;
  return Math.round(taxRate * 100) / 100;
}

function calculateTotals(lineItems,taxRate){
  const qtyUnits=v=>{const [a,b='']=String(v).split('.');return BigInt(a)*1000000n+BigInt(b.padEnd(6,'0')||'0');};
  const six=lineItems.reduce((sum,l)=>sum+qtyUnits(l.quantity)*BigInt(l.unit_price_cents),0n);
  const subtotal=(six+500000n)/1000000n;
  const tax=(subtotal*BigInt(Math.round(taxRate*100))+5000n)/10000n;
  if(subtotal+tax>2147483647n)throw new AppError('Quote total exceeds supported range',400,'quote_amount_invalid');
  return {subtotal:Number(subtotal),tax:Number(tax),total:Number(subtotal+tax)};
}


// G5R-B1 (D-2154): the content an approval (and a customer) binds to.
// Line items compare on their normalized money-bearing fields only, so
// echoing the stored items back is a no-op, while a same-total swap of
// what the money buys is a content change.
function quoteContent(next) {
  const itemsKey = (value) => {
    const normalized = normalizeLineItems(value);
    if (normalized.error) return null;
    return JSON.stringify(normalized.items.map((i) => [i.description, i.quantity, i.unit_price_cents]));
  };
  const text = (v) => (v == null ? '' : String(v));
  const day = (v) => (v == null || v === '' ? '' : (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10));
  return {
    client_name: text(next.client_name), client_email: text(next.client_email),
    title: text(next.title), line_items: itemsKey(next.line_items),
    tax_rate: Number(next.tax_rate) || 0, valid_until: day(next.valid_until),
    standard_terms: text(next.standard_terms),
  };
}
function quoteContentChanged(existing, next) {
  const a = quoteContent(existing);
  const b = quoteContent(next);
  return Object.keys(a).some((k) => a[k] !== b[k]);
}

exports.listQuotes = async (req, res, next) => {
  const { businessId } = req.params;
  const { status, limit = 20, offset = 0, search } = req.query;
  try {
    let where = 'WHERE business_id = $1';
    const params = [businessId];
    if (status) { where += ' AND status = $2'; params.push(status); }
    if (typeof search === 'string' && search.trim()) {
      params.push(`%${search.trim().slice(0,200)}%`);
      where += ` AND (title ILIKE $${params.length} OR client_name ILIKE $${params.length} OR client_email ILIKE $${params.length})`;
    }
    const rows = await pool.query(
      `SELECT *,CASE WHEN status='sent' AND valid_until<CURRENT_DATE THEN 'expired' ELSE status END AS effective_status FROM business_quotes ${where} ORDER BY created_at DESC, id DESC LIMIT $${params.length+1} OFFSET $${params.length+2}`,
      [...params, Math.max(1,Math.min(100,parseInt(limit,10)||20)),Math.max(0,parseInt(offset,10)||0)]
    );
    const total = await pool.query(`SELECT COUNT(*), (SELECT currency_code FROM businesses WHERE id=$1) AS currency_code FROM business_quotes ${where}`, params);
    res.json({ quotes: rows.rows.map(serializeQuote), total: parseInt(total.rows[0].count), newQuoteCurrency: PLATFORM_CURRENCY_MINOR_UNITS[total.rows[0].currency_code]===2?total.rows[0].currency_code:null });
  } catch (err) { next(err); }
};

exports.getQuote = async (req, res, next) => {
  const { businessId } = req.params;
  const quoteId = req.params.quoteId || req.params.id; // routes use :quoteId
  try {
    const row = await pool.query(
      'SELECT * FROM business_quotes WHERE id=$1 AND business_id=$2', [quoteId, businessId]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(serializeQuote(row.rows[0]));
  } catch (err) { next(err); }
};

exports.getQuoteByToken = async (req, res, next) => {
  const { token } = req.params;
  res.set('Cache-Control','no-store');
  try {
    const row = await pool.query(
      `SELECT q.id, q.client_name, q.title, q.description, q.line_items, q.subtotal_cents,
              q.tax_rate, q.total_cents,
              CASE WHEN q.status='sent' AND q.valid_until < CURRENT_DATE THEN 'expired' ELSE q.status END AS status,
              (q.status='sent' AND (q.valid_until IS NULL OR q.valid_until >= CURRENT_DATE)) AS response_eligible,
              (q.valid_until + 1)::timestamptz AS response_eligibility_expires_at,
              q.valid_until, q.created_at, q.updated_at, q.standard_terms,
              b.business_name, b.logo_url AS business_logo_url, q.currency_code
         FROM business_quotes q
         LEFT JOIN businesses b ON b.id = q.business_id
        WHERE q.token = ANY($1::text[]) AND q.status <> 'draft'`,
      [bearerTokenCandidates(token)]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(row.rows[0]);
  } catch (err) { next(err); }
};

exports.createQuote = async (req, res, next) => {
  const { businessId } = req.params;
  const { client_name, client_email, title, line_items, tax_rate, valid_until } = req.body;
  if (!client_name || !title || !line_items) {
    return res.status(400).json({ error: 'client_name, title, and line_items are required' });
  }

  const expiry = normalizeValidUntil(valid_until);
  if (expiry.error) return res.status(400).json({ error:'Invalid quote expiry date', code:'quote_expiry_invalid', fields:{valid_until:'Use YYYY-MM-DD'} });
  const normalizedItems = normalizeLineItems(line_items);
  if (req.body.standard_terms !== undefined && (typeof req.body.standard_terms !== 'string' || req.body.standard_terms.length > 4000)) return res.status(400).json({error:'Invalid quote terms'});
  const taxRate = normalizeTaxRate(tax_rate ?? 0);
  if (normalizedItems.error || taxRate === null) {
    return res.status(400).json({ error: normalizedItems.error || 'Tax rate must be between 0 and 100' });
  }

  try {
    const { subtotal, tax, total } = calculateTotals(normalizedItems.items, taxRate);
    const op=draftRequest.operation(req,'quote',{client_name,client_email,title,line_items:normalizedItems.items,tax_rate:taxRate,valid_until:expiry.value,standard_terms:req.body.standard_terms??null,expected_currency_code:req.body.expected_currency_code??null});
    const create=async client=>{
      const prior=await draftRequest.existingDraft(client,'business_quotes',businessId,op);
      if(prior)return {status:200,body:{...serializeQuote(prior),replayed:true}};
      const { token, stored: storedToken } = issueBearerToken();
      const args=[businessId,client_name,client_email,title,JSON.stringify(normalizedItems.items),subtotal,taxRate,total,expiry.value,storedToken,req.body.standard_terms??null,req.user?.id||null,req.body.expected_currency_code??null];
      const row=await client.query(
       `INSERT INTO business_quotes (business_id,client_name,client_email,title,line_items,subtotal_cents,tax_rate,total_cents,valid_until,token,standard_terms,created_by,currency_code${op?',create_request_id,create_request_digest':''})
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,public.business_quote_currency_snapshot($1::integer,NULL,$13)${op?',$14,$15':''}) RETURNING *`,
       op?[...args,op.id,op.digest]:args);
      return {status:201,body:{...serializeQuote(row.rows[0]),token}};
    };
    const outcome=op?await withTransaction(pool,create,'business_quote_create'):await create(pool);
    res.status(outcome.status).json(outcome.body);
  } catch (err) { if(err.code==='23514' && /business quote currency/.test(err.message)) return res.status(409).json({error:'Quote currency changed or is unavailable',code:'quote_currency_unverified'}); next(err); }
};

exports.updateQuote = async (req, res, next) => {
  const { businessId } = req.params;
  const quoteId = req.params.quoteId || req.params.id; // routes use :quoteId
  const { client_name, client_email, title, line_items, tax_rate, valid_until, status } = req.body;
  try {
    const expiry = valid_until === undefined ? null : normalizeValidUntil(valid_until);
    if (expiry?.error) return res.status(400).json({ error:'Invalid quote expiry date', code:'quote_expiry_invalid', fields:{valid_until:'Use YYYY-MM-DD'} });
    const result = (status, body) => ({ status, body });
    const outcome = await withTransaction(pool, async client => {
      const existingResult = await client.query(
        'SELECT * FROM business_quotes WHERE id=$1 AND business_id=$2 FOR UPDATE',
        [quoteId, businessId]
      );
      const existing = existingResult.rows[0];
      if (!existing) return result(404, { error: 'Not found' });
      if (req.body.standard_terms !== undefined && (typeof req.body.standard_terms !== 'string' || req.body.standard_terms.length > 4000)) return result(400, {error:'Invalid quote terms'});
      if (req.body.standard_terms !== undefined && req.body.standard_terms !== (existing.standard_terms||'') && existing.status !== 'draft') return result(409, {error:'Sent quote terms cannot change',code:'quote_terms_locked'});

      const nextItemsResult = normalizeLineItems(line_items === undefined ? existing.line_items : line_items);
      const nextTaxRate = normalizeTaxRate(tax_rate === undefined ? existing.tax_rate : tax_rate);
      if (nextItemsResult.error || nextTaxRate === null) {
        return result(400, { error: nextItemsResult.error || 'Tax rate must be between 0 and 100' });
      }
      if (status !== undefined && !VALID_STATUSES.has(status)) {
        return result(400, { error: 'Invalid quote status' });
      }
      // BO-B1 (D-1876, completed by D-2029): quote status moves only through
      // its dedicated endpoints (send runs the approval gate, the customer
      // response records who approved or declined, convert mints the
      // invoice). The update body may echo the current status but must
      // never flip it, so a direct PUT cannot manufacture an approved,
      // converted, declined, or expired quote over the threshold.
      if (status !== undefined && status !== existing.status) {
        if (status === 'sent') {
          return result(409, { error: 'Quotes must be sent through the send endpoint', code: 'quote_send_via_send' });
        }
        return result(409, { error: 'Quote status changes only through its dedicated endpoint', code: 'quote_status_via_dedicated_endpoint' });
      }

      const nextItems = nextItemsResult.items;
      const { subtotal, tax, total } = calculateTotals(nextItems, nextTaxRate);
      const nextContent = {
        client_name: client_name === undefined ? existing.client_name : client_name,
        client_email: client_email === undefined ? existing.client_email : client_email,
        title: title === undefined ? existing.title : title,
        line_items: nextItems, tax_rate: nextTaxRate,
        valid_until: valid_until === undefined ? existing.valid_until : expiry.value,
        standard_terms: req.body.standard_terms === undefined
          ? existing.standard_terms : req.body.standard_terms,
      };
      const contentChanged = quoteContentChanged(existing, nextContent);
      // G5R-B1 (D-2154): approval binds the content, not only the total.
      // Once a quote leaves draft the customer may already have seen it,
      // so any content change is refused (no supersede path exists; the
      // honest route is a new quote). This replaces the BO-B1 total-raise
      // re-gate, which a same-total or lower-total swap walked around.
      if (contentChanged && existing.status !== 'draft') {
        return result(409, {
          error: 'This quote has already been sent, so its content cannot change. Create a new quote instead.',
          code: 'quote_content_locked',
        });
      }
      // A true no-op doesn't rewrite an earlier snapshot, update timestamp,
      // or approval. The lock also serializes changes against publication.
      if (!contentChanged) return result(200, serializeQuote(existing));
      if (req.body.expected_updated_at != null && new Date(req.body.expected_updated_at).getTime() !== new Date(existing.updated_at).getTime()) {
        return result(409, { error:'Quote changed before update', code:'quote_content_locked' });
      }
      // On a draft, any content change clears the approval stamps in the
      // same write, so a same-total line-item swap after approval must be
      // approved again before the send gate will pass it.
      const clearApproval = contentChanged
        ? ', approved_by=NULL, approved_at=NULL, approved_total_cents=NULL' : '';
      const row = await client.query(
        `UPDATE business_quotes SET client_name=$1, client_email=$2, title=$3, line_items=$4,
         subtotal_cents=$5, tax_rate=$6, total_cents=$7, valid_until=$8, status=COALESCE($9,status), updated_at=NOW()
         ,standard_terms=COALESCE($12,standard_terms)${clearApproval} WHERE id=$10 AND business_id=$11${contentChanged?" AND status='draft'":''} RETURNING *`,
        [nextContent.client_name, nextContent.client_email, nextContent.title,
          JSON.stringify(nextItems), subtotal, nextTaxRate,
          total, nextContent.valid_until,
          status, quoteId, businessId,req.body.standard_terms??null]
      );
      if(!row.rows.length)return result(409, {error:'Quote changed before update',code:'quote_content_locked'});
      return result(200, serializeQuote(row.rows[0]));
    }, 'business_quote_update');
    return res.status(outcome.status).json(outcome.body);
  } catch (err) { next(err); }
};

exports.sendQuote = async (req, res, next) => {
  const { businessId } = req.params;
  const quoteId = req.params.quoteId || req.params.id; // routes use :quoteId
  try {
    // Use live permissions, the same policy lock as settings edits, and
    // persist publication evidence in the very transaction that sends.
    const {token,stored:storedToken}=issueBearerToken();
    const row=await withTransaction(pool,async client=>{
      const scope=(await resolveMemberScopes(req.user?.id,{client,fresh:true})).get(Number(businessId));
      if(!scope) return {rows:[]};
      const currentPolicy=await quotePolicy.lockQuotePolicy(client,businessId);
      const {rows:[quote]}=await client.query("SELECT * FROM business_quotes WHERE id=$1 AND business_id=$2 AND status='draft' FOR UPDATE",[quoteId,businessId]);
      if(!quote) return {rows:[]};
      await quotePolicy.authorizeQuotePublication(client,quote,scope.role,scope.permissions,req.user.id,{policy:currentPolicy});
      return client.query("UPDATE business_quotes SET status='sent', token=$3, updated_at=NOW() WHERE id=$1 AND business_id=$2 AND status='draft' AND currency_code IS NOT NULL RETURNING *",[quoteId,businessId,storedToken]);
    },'business_quote_publish');
    if (!row.rows.length) return res.status(409).json({ error: 'Quote is not a sendable draft or its currency is unresolved',code:'quote_currency_unverified' });
    res.json({ ...serializeQuote(row.rows[0]), token });
  } catch (err) { next(err); }
};

// POST /:businessId/quotes/:quoteId/link — mint a fresh public link.
// The stored form is a hash, so a lost link cannot be read back; this
// rotation is the honest replacement and invalidates the old link.
exports.rotateQuoteLink = async (req, res, next) => {
  const { businessId } = req.params;
  const quoteId = req.params.quoteId || req.params.id;
  try {
    const { token, stored: storedToken } = issueBearerToken();
    const row = await pool.query(
      `UPDATE business_quotes SET token=$3, updated_at=NOW()
        WHERE id=$1 AND business_id=$2 AND status <> 'draft' RETURNING id, status`,
      [quoteId, businessId, storedToken]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Not found or quote is still a draft' });
    res.set('Cache-Control', 'no-store');
    res.json({ id: row.rows[0].id, status: row.rows[0].status, token, tokenOnFile: true });
  } catch (err) { next(err); }
};

// The IP the response came from, same source as the audit log's pickIp:
// X-Forwarded-For first hop, else the socket address.
function responseIp(req) {
  const fwd = req.headers && req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.ip || (req.connection && req.connection.remoteAddress) || null;
}

exports.respondToQuote = async (req, res, next) => {
  const { token } = req.params;
  res.set('Cache-Control','no-store');
  const { response } = req.body; // 'approved' or 'declined'
  if (!['approved','declined'].includes(response)) {
    return res.status(400).json({ error: 'response must be approved or declined' });
  }
  // Slice B BO-17: the responder types their name. The name is the proof
  // of who accepted; without it there is nothing to record.
  const rawName = req.body?.responderName ?? req.body?.responder_name;
  const responderName = typeof rawName === 'string' ? rawName.trim() : '';
  if (!responderName || responderName.length > 200) {
    return res.status(400).json({ error: 'responderName is required', code: 'responder_name_required' });
  }
  try {
    const outcome = await withTransaction(pool, async (client) => {
      let lockedPolicy=null;
      if(response==='approved'){
        const {rows:[candidate]}=await client.query("SELECT business_id FROM business_quotes WHERE token=ANY($1::text[]) AND status='sent'",[bearerTokenCandidates(token)]);
        if(candidate) lockedPolicy=await quotePolicy.lockQuotePolicy(client,candidate.business_id);
      }
      const { rows: [quote] } = await client.query(
        `SELECT *, (valid_until IS NULL OR valid_until >= CURRENT_DATE) AS not_expired FROM business_quotes
          WHERE token = ANY($1::text[]) AND status <> 'draft'
          FOR UPDATE`,
        [bearerTokenCandidates(token)]
      );
      if (!quote) return null;
      if (quote.status === 'expired' || (quote.status === 'sent' && quote.not_expired === false)) return { expired:true };
      if (quote.status !== 'sent') {
        const recorded = quote.status === response || (response === 'approved' && quote.status === 'converted');
        if (recorded && quote.responded_at && quote.response_by_name === responderName && !quote.declined_internally) {
          return { replay:true, quote: {
            id:quote.id, client_name:quote.client_name, title:quote.title, description:quote.description, line_items:quote.line_items,
            subtotal_cents:quote.subtotal_cents,tax_rate:quote.tax_rate,total_cents:quote.total_cents,status:quote.status,
            valid_until:quote.valid_until,created_at:quote.created_at,updated_at:quote.updated_at,standard_terms:quote.standard_terms,
            response_by_name:quote.response_by_name,responded_at:quote.responded_at,currency_code:quote.currency_code,
          }};
        }
        return null;
      }
      // If a concurrent state change turned an initially non-sent quote
      // into a sent quote, retry to take the policy lock in canonical order.
      if(response==='approved' && !lockedPolicy) return { retry:true };
      if(response==='approved') await quotePolicy.assertQuoteAcceptanceAllowed(client,quote,{policy:lockedPolicy});
      const ip = responseIp(req);
      const ipHash = ip ? crypto.createHash('sha256').update(ip).digest('hex') : null;
      // The terms shown at response time, hashed so the consent can be
      // matched to the exact terms later (terms lock once sent).
      const termsHash = crypto.createHash('sha256').update(quote.standard_terms || '').digest('hex');
      const { rows: [updated] } = await client.query(
        `UPDATE business_quotes
            SET status = $1, declined_internally = FALSE, updated_at = NOW(),
                response_by_name = $2, responded_at = NOW(),
                response_ip_hash = $3, terms_hash = $4
          WHERE id = $5
          RETURNING id, business_id, client_name, title, description, line_items, subtotal_cents,
                    tax_rate, total_cents, status, valid_until, created_at, updated_at, standard_terms,
                    response_by_name, responded_at, response_ip_hash, terms_hash, currency_code`,
        [response, responderName, ipHash, termsHash, quote.id]
      );
      // The raw IP goes to the audit log (which already stores one); the
      // quote row keeps only the hash.
      await logBusinessAction(req, {
        action: response === 'approved' ? 'business.quote.approved' : 'business.quote.declined',
        target_type: 'business_quotes',
        target_id: updated.id,
        before_state: { status: 'sent' },
        after_state: { status: response, respondedBy: responderName, termsHash },
        metadata: { ipHash },
        business_id: updated.business_id,
        client,
      });
      return updated;
    }, 'business_quote_respond');
    if (outcome?.currencyUnverified) return res.status(409).json({error:'Quote currency requires reconciliation',code:'quote_currency_unverified'});
    if (!outcome) return res.status(404).json({ error: 'Quote not found or already responded' });
    if (outcome.expired) return res.status(409).json({ error:'Quote has expired', code:'quote_expired' });
    if (outcome.retry) return res.status(409).json({error:'Quote changed; reload before responding',code:'quote_changed'});
    if (outcome.replay) return res.json(outcome.quote);
    // Best-effort, after commit: tell the business owner who answered.
    // A notification failure never fails the response itself.
    try {
      const { rows: [biz] } = await pool.query('SELECT user_id FROM businesses WHERE id = $1', [outcome.business_id]);
      const { notify } = require('../services/businessOwner/common');
      await notify(biz?.user_id, outcome.status === 'approved' ? 'business_quote_accepted' : 'business_quote_declined', {
      quote_id: outcome.id, business_id: outcome.business_id,
      quoteTitle: outcome.title, responderName,
      params: { quoteTitle: outcome.title || '', responderName },
      }, `business-quote-responded:${outcome.id}:${outcome.status}`, `/business/${outcome.business_id}/workspace/quotes`);
    } catch (err) { logger.warn('Business quote response owner notification lookup failed', { quoteId:outcome.id }); }
    res.json(outcome);
  } catch (err) { next(err); }
};

exports.deleteQuote = async (req, res, next) => {
  const { businessId } = req.params;
  const quoteId = req.params.quoteId || req.params.id; // routes use :quoteId
  try {
    const { rowCount } = await pool.query("DELETE FROM business_quotes WHERE id=$1 AND business_id=$2 AND status='draft'", [quoteId, businessId]);
    if (!rowCount) return res.status(404).json({ error: 'Not found' });
    res.json({ success: true });
  } catch (err) { next(err); }
};

exports.convertToInvoice = async (req, res, next) => {
  const { businessId } = req.params;
  const quoteId = req.params.quoteId || req.params.id; // routes use :quoteId
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const currentPolicy=await quotePolicy.lockQuotePolicy(client,businessId);
    const quoteRow = await client.query(
      `SELECT *, (valid_until IS NULL OR valid_until>=CURRENT_DATE) AS not_expired FROM business_quotes WHERE id=$1 AND business_id=$2 FOR UPDATE`,
      [quoteId, businessId]
    );
    if (!quoteRow.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Quote not found' });
    }
    const quote = quoteRow.rows[0];
    if (quote.status === 'converted' && quote.invoice_id) {
      const existing = await client.query('SELECT * FROM business_invoices WHERE id=$1 AND business_id=$2',[quote.invoice_id,businessId]);
      if (existing.rows[0]) {
        await client.query('COMMIT');
        return res.json(serializeInvoice(existing.rows[0]));
      }
    }
    if (!quote.currency_code) {
      await client.query('ROLLBACK');
      return res.status(409).json({error:'Quote currency requires reconciliation',code:'quote_currency_unverified'});
    }
    if(quote.status==='sent'&&quote.not_expired===false){
      await client.query('ROLLBACK');
      return res.status(409).json({error:'Quote expired; issue a new quote before invoicing',code:'quote_expired'});
    }
    if (quote.status==='sent') await quotePolicy.assertQuoteAcceptanceAllowed(client,quote,{policy:currentPolicy});
    if (!['approved', 'sent'].includes(quote.status)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Only approved or sent quotes can be converted to invoices' });
    }

    const businessRow = await client.query(
      `UPDATE businesses SET invoice_seq = invoice_seq + 1
       WHERE id = $1 RETURNING invoice_seq, user_id`,
      [businessId]
    );
    if (!businessRow.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Business not found' });
    }

    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 30);
    const invoiceNumber = `INV-${new Date().getFullYear()}-${String(businessRow.rows[0].invoice_seq).padStart(4, '0')}`;
    const lineItems = (Array.isArray(quote.line_items) ? quote.line_items : []).map((item) => {
      const quantity = Number(item.quantity) || 1;
      const unitPrice = item.unit_price !== undefined
        ? Number(item.unit_price)
        : Number(item.unit_price_cents || 0) / 100;
      return {
        description: String(item.description || quote.title || 'Quoted service').trim(),
        quantity,
        unit_price: unitPrice,
        amount: Math.round(quantity * unitPrice * 100) / 100,
      };
    });
    const subtotal = Number(quote.subtotal_cents || 0) / 100;
    const total = Number(quote.total_cents || 0) / 100;
    const taxAmount = Math.round((total - subtotal) * 100) / 100;
    const { token: publicToken, stored: storedPublicToken } = issueBearerToken();
    const invoiceRow = await client.query(
      `INSERT INTO business_invoices
         (user_id, business_id, invoice_number, client_name, client_email,
          status, due_date, subtotal, invoice_tax_rate, tax_amount, total,
          line_items, notes, public_token, currency_code)
       VALUES ($1,$2,$3,$4,$5,'draft',$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [
        businessRow.rows[0].user_id, businessId, invoiceNumber,
        quote.client_name, quote.client_email, dueDate, subtotal,
        quote.tax_rate || 0, taxAmount, total, JSON.stringify(lineItems),
        `Generated from quote ${quoteId}${quote.title ? `: ${quote.title}` : ''}${quote.standard_terms ? `\n\n${quote.standard_terms}` : ''}`, storedPublicToken, quote.currency_code,
      ]
    );
    await client.query(
      "UPDATE business_quotes SET status='converted', invoice_id=$2, updated_at=NOW() WHERE id=$1",
      [quoteId, invoiceRow.rows[0].id]
    );
    await client.query('COMMIT');
    res.status(201).json({ ...serializeInvoice(invoiceRow.rows[0]), publicTokenOnFile: true, publicToken });
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* preserve the original database error */ }
    next(err);
  } finally {
    client.release();
  }
};

'use strict';

/**
 * Restaurant credit approval funding orchestration.
 *
 * Approval isn't complete until the reserve is funded. This service wires
 * the funding step into the approval flow:
 *
 *  - determineFundingPath(restaurant): checks Stripe availability for the
 *    restaurant's country. Returns { method: 'stripe' } or
 *    { method: 'manual', instructions }.
 *  - submitManualFundingProof: restaurant uploads proof it paid via
 *    OxSteed's instructions. Creates a pending submission.
 *  - verifyManualFunding (admin): verifies the proof, credits the reserve
 *    directly (no Stripe), flips funding_status to 'funded'. Crediting
 *    needs two distinct admins (maker queues, checker executes; R-1).
 *
 * Money-safety contract (fail closed):
 *  - The reserve is credited ONLY via Stripe confirm (existing path) or
 *    admin verifyManualFunding. Nothing else flips funding_status.
 *  - Manual verification is idempotent: a verified submission cannot be
 *    verified twice (status check inside the transaction).
 *  - The fee applies to manual funding too: issuable = amount - 2.5%.
 */

const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');
const { withTransaction } = require('../utils/transaction');
const logger = require('../utils/logger');
const pool = require('../db');
const { isStripeAvailableFor } = require('../utils/stripeAvailability');
const { getFundingInstructions } = require('./oxsteedFundingInstructionsService');
const pricing=require('../pricing/restaurantReservePricing');
const storage = require('../utils/storage');
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const PROOF_TYPES = new Set(['image/jpeg','image/png','image/webp','image/gif','application/pdf']);
function proofFolder(restaurantId,actor,submissionId) {
  return `private/restaurant-credit-funding-proofs/${restaurantId}/${actor.toLowerCase()}/${submissionId}`;
}
function validProofKey(row) {
  if (!UUID.test(String(row.proof_submitted_by || '')) || !row.proof_storage_key || !/^[1-9]\d*$/.test(String(row.id||''))) return false;
  let logical; try { logical=storage.logicalPracticeObjectKey(row.proof_storage_key); } catch { return false; }
  const prefix = proofFolder(row.restaurant_id,String(row.proof_submitted_by),row.id)+'/';
  return logical?.startsWith(prefix) && /^[a-f0-9]{32}\.(?:jpg|jpeg|png|webp|gif|pdf)$/i.test(logical.slice(prefix.length));
}
function normalizeProofFile(file) {
  if (!file) return null;
  const type=String(file.detectedMime||file.mimetype||'').toLowerCase();
  if (!Buffer.isBuffer(file.buffer) || !file.buffer.length || !PROOF_TYPES.has(type))
    fail('Upload a valid image or PDF payment proof','credit_funding_proof_invalid');
  return {buffer:file.buffer,type,name:'funding-proof.'+({ 'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','application/pdf':'pdf' }[type])};
}
function proofStatus(row) {
  if (row.proof_storage_key) return validProofKey(row) ? 'available' : 'unavailable';
  return row.proof_url ? 'legacy_unverified' : 'none';
}

function fail(message, code, status = 400, details) {
  throw new AppError(message, status, code, status === 500 ? undefined : code);
}

function parseRestaurantId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) fail('Restaurant not found', 'restaurant_not_found', 404);
  return id;
}

function normalizeCurrency(value) {
  const code = String(value || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) fail('Invalid currency code', 'credit_funding_currency_invalid', 400);
  return code;
}

function normalizeIdempotencyKey(value) {
  const key = String(value || '').trim().slice(0, 120);
  if (!key) fail('An idempotency key is required', 'credit_funding_idempotency_key_required', 400);
  return key;
}

/**
 * Decide how a restaurant funds its reserve: Stripe checkout where
 * available, manual instructions elsewhere.
 *
 * @returns {Promise<{ method: 'stripe' } | { method: 'manual', instructions }>}
 */
async function determineFundingPath({ restaurantId },db=pool) {
  const id = parseRestaurantId(restaurantId);
  const { rows } = await db.query(
    `SELECT id, address_country, currency_code, display_name
       FROM food_restaurants WHERE id = $1 LIMIT 1`,
    [id]
  );
  const restaurant = rows[0];
  if (!restaurant) fail('Restaurant not found', 'restaurant_not_found', 404);

  const countryCode = String(restaurant.address_country || '').trim().toUpperCase() || null;
  const stripeAvailable = countryCode ? await isStripeAvailableFor(countryCode,db) : false;

  if (stripeAvailable) {
    return { method: 'stripe', countryCode, currencyCode: restaurant.currency_code };
  }

  const instructions = await getFundingInstructions(
    countryCode || 'US',
    restaurant.currency_code || 'USD',db
  );
  return {
    method: 'manual',
    countryCode,
    currencyCode: restaurant.currency_code,
    instructions, // null when OxSteed hasn't published any: UI shows "contact support"
    pricing:await pricing.terms(db,restaurant.currency_code||'USD'),
  };
}

function formatFundingQuote(row){
 return {id:row.id,...pricing.stored(row),createdAt:row.created_at,expiresAt:row.expires_at};
}
// A reviewed manual transfer quote is explicitly accepted before funds are
// sent outside OxSteed. Creation reserves no funds and never contacts a bank.
// Expiry limits the attested transfer time, not the later submission date.
async function createManualFundingQuote({restaurantId,operatorUserId,amountCents,requestId,expectedPricing}){
 const id=parseRestaurantId(restaurantId),amount=Number(amountCents),actor=String(operatorUserId||'').toLowerCase();
 if(!UUID.test(actor)||!UUID.test(String(requestId||''))||!Number.isSafeInteger(amount)||amount<=0)
  fail('Invalid funding quote','credit_funding_quote_invalid');
 return withTransaction(pool,async client=>{
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['credit_funding_quote',id,requestId])]);
  const {rows:[prior]}=await client.query('SELECT * FROM restaurant_credit_funding_quotes WHERE restaurant_id=$1 AND request_id=$2',[id,requestId]);
  if(prior){
   if(prior.operator_user_id!==actor||Number(prior.amount_cents)!==amount)fail('Funding quote request changed','credit_funding_proof_conflict',409);
   pricing.verifyExpected(pricing.stored(prior),expectedPricing,true);
   return formatFundingQuote(prior);
  }
  const path=await determineFundingPath({restaurantId:id},client);
  if(path.method!=='manual'||path.currencyCode!=='USD'||!path.instructions)fail('Reviewed manual funding quote unavailable','credit_funding_quote_unavailable',409);
  const {rows:[approval]}=await client.query("SELECT restaurant_id FROM restaurant_credit_approvals WHERE restaurant_id=$1 AND status='approved' AND funding_status='pending' LIMIT 1 FOR UPDATE",[id]);
  if(!approval)fail('No pending funding step for this restaurant','credit_funding_no_pending_approval',409);
  const p=await pricing.terms(client,'USD');
  if(p.source!=='reviewed')fail('Reviewed manual funding quote unavailable','credit_funding_quote_unavailable',409);
  const q=pricing.quote(amount,p,true);pricing.verifyExpected(q,expectedPricing,true);
  const {rows:[row]}=await client.query(`INSERT INTO restaurant_credit_funding_quotes
    (restaurant_id,operator_user_id,request_id,amount_cents,fee_cents,issuable_cents,currency_code,pricing_policy_version,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,'USD',$7,clock_timestamp()+INTERVAL '24 hours') RETURNING *`,
    [id,actor,requestId,amount,q.feeCents,q.issuableCents,q.pricingPolicyVersion]);
  return formatFundingQuote(row);
 },'credit_funding_quote_create');
}
async function listManualFundingQuotes({restaurantId,operatorUserId}){
 const id=parseRestaurantId(restaurantId),actor=String(operatorUserId||'').toLowerCase();
 if(!UUID.test(actor))fail('Authentication required','unauthorized',401);
 const {rows}=await pool.query(`SELECT q.* FROM restaurant_credit_funding_quotes q
 WHERE q.restaurant_id=$1 AND q.operator_user_id=$2 AND NOT EXISTS(SELECT 1 FROM restaurant_credit_funding_submissions s WHERE s.funding_quote_id=q.id)
 ORDER BY q.created_at DESC LIMIT 20`,[id,actor]);
 return rows.map(formatFundingQuote);
}
function transferEvidence(row,quote,raw){
 if(!quote||typeof raw!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(raw))
  fail('Verify the exact transfer time from independent payment evidence','credit_funding_transfer_evidence_required',409);
 const stamp=Date.parse(raw);
 if(!Number.isFinite(stamp)||stamp<new Date(quote.created_at).getTime()||stamp>=new Date(quote.expires_at).getTime()||stamp>Date.now()||
   String(quote.id)!==String(row.funding_quote_id))
  fail('Transfer falls outside the reviewed quote; reconcile the payment before crediting','credit_funding_transfer_reconciliation_required',409);
 return new Date(stamp).toISOString();
}

/**
 * Restaurant submits proof of manual funding payment.
 */
async function submitManualFundingProof({
  restaurantId,
  operatorUserId,
  amountCents,
  currencyCode,
  proofUrl,
  proofFile,
  reference,
  note,
  idempotencyKey,
  fundingQuoteId=null,
}) {
  const id = parseRestaurantId(restaurantId);
  const amount = Math.round(Number(amountCents));
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    fail('A positive funding amount is required', 'credit_funding_amount_invalid', 400);
  }
  const currency = normalizeCurrency(currencyCode);
  const key = normalizeIdempotencyKey(idempotencyKey);
  if(fundingQuoteId!==null&&!UUID.test(String(fundingQuoteId)))fail('Funding quote invalid','credit_funding_quote_invalid');
  if(fundingQuoteId!==null)fundingQuoteId=String(fundingQuoteId).toLowerCase();

  if (!UUID.test(String(operatorUserId||''))) fail('Authentication required','unauthorized',401);
  if (proofUrl) fail('Re-select the original proof file and submit it again. Proof links cannot be accepted.','credit_funding_proof_reupload_required',400);
  const file=normalizeProofFile(proofFile);
  const ref=reference ? String(reference).trim().slice(0,160)||null : null;
  const normalizedNote=note ? String(note).trim().slice(0,500)||null : null;
  const actor=String(operatorUserId).toLowerCase();
  const digest=file?crypto.createHash('sha256').update(JSON.stringify([id,actor,key,file.type])).update(file.buffer).digest('hex'):null;
  const submission = await withTransaction(pool, async (client) => {
    // One serialized key per restaurant: concurrent retries never create a
    // second proof or submission, and unrelated payloads cannot reuse it.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['credit_funding_proof',id,key])]);
    const {rows:[prior]}=await client.query(
      'SELECT * FROM restaurant_credit_funding_submissions WHERE restaurant_id=$1 AND idempotency_key=$2',
      [id,key]);
    if (prior) {
      if (String(prior.proof_submitted_by||'')!==actor || Number(prior.amount_cents)!==amount ||
          String(prior.currency_code).trim()!==currency || prior.reference!==ref || prior.note!==normalizedNote ||
          (prior.proof_content_hash||null)!==digest || (prior.funding_quote_id||null)!==fundingQuoteId)
        fail('This request ID was already used. Reopen the original funding request.','credit_funding_proof_conflict',409);
      return prior;
    }
    const { rows: [approval] } = await client.query(
      `SELECT * FROM restaurant_credit_approvals
        WHERE restaurant_id = $1 AND funding_status = 'pending' LIMIT 1 FOR UPDATE`,
      [id]
    );
    if (!approval) fail('No pending funding step for this restaurant','credit_funding_no_pending_approval',409);
    if (!file && !ref) fail('Upload payment proof or enter a reference','credit_funding_proof_required',400);

    let q;
    if(fundingQuoteId){
      const {rows:[saved]}=await client.query('SELECT * FROM restaurant_credit_funding_quotes WHERE id=$1 AND restaurant_id=$2 AND operator_user_id=$3 FOR UPDATE',[fundingQuoteId,id,actor]);
      if(!saved||Number(saved.amount_cents)!==amount||String(saved.currency_code).trim()!==currency)
        fail('Funding quote does not match this payment proof','credit_funding_quote_invalid',409);
      const {rows:[used]}=await client.query('SELECT id FROM restaurant_credit_funding_submissions WHERE funding_quote_id=$1',[fundingQuoteId]);
      if(used)fail('Funding quote is already bound to another proof','credit_funding_proof_conflict',409);
      q=pricing.stored(saved);
    }else{
      const {rows:[restaurant]}=await client.query('SELECT currency_code FROM food_restaurants WHERE id=$1 FOR SHARE',[id]);
      if(!restaurant||String(restaurant.currency_code||'USD').trim().toUpperCase()!==currency)fail('Funding currency must match the restaurant currency','credit_funding_currency_invalid',409);
      const p=await pricing.terms(client,currency);
      if(p.source==='reviewed')fail('Obtain and accept a funding quote before the transfer. If funds already moved, request reconciliation.','credit_funding_quote_required',409);
      q=pricing.quote(amount,p,true);
    }
    // Upload under a server-only private purpose; neither an external URL
    // nor an uploader-supplied storage key is accepted. A failed/ambiguous
    // transaction acknowledgement must never delete a possibly committed proof.
    const {rows:[created]}=await client.query(
      `INSERT INTO restaurant_credit_funding_submissions
        (restaurant_id,amount_cents,currency_code,proof_submitted_by,proof_content_hash,reference,note,status,idempotency_key,pricing_policy_version,fee_cents,issuable_cents,funding_quote_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,$10,$11,$12) RETURNING *`,
      [id,amount,currency,actor,digest,ref,normalizedNote,key,q.pricingPolicyVersion,q.feeCents,q.issuableCents,fundingQuoteId]);
    if (!created) fail('Funding proof could not be recorded','credit_funding_proof_failed',500);
    if (file) {
      const objectKey=await storage.uploadFile(file.buffer,proofFolder(id,actor,created.id),file.name,file.type);
      if (!validProofKey({...created,proof_storage_key:objectKey}) || storage.isPublicKeyAllowed(objectKey))
        fail('Payment proof storage is unavailable','credit_funding_proof_storage_unavailable',503);
      const linked=await client.query('UPDATE restaurant_credit_funding_submissions SET proof_storage_key=$2 WHERE id=$1 RETURNING proof_storage_key',[created.id,objectKey]);
      if(linked.rows[0]?.proof_storage_key!==objectKey) fail('Funding proof could not be recorded','credit_funding_proof_failed',500);
      created.proof_storage_key=objectKey;
    }
    await client.query(
      `UPDATE restaurant_credit_approvals SET funding_method='manual', updated_at=NOW()
        WHERE restaurant_id=$1 AND funding_method IS NULL`,[id]);
    return created;
  }, 'credit_funding_proof_submit');

  logger.info('manual funding proof submitted', { restaurantId: id, submissionId: submission.id });
  return formatSubmission(submission);
}

function formatSubmission(row) {
  if (!row) return null;
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    amountCents: Number(row.amount_cents),
    ...pricing.stored(row),fundingQuoteId:row.funding_quote_id||null,
    quoteCreatedAt:row.quote_created_at||null,quoteExpiresAt:row.quote_expires_at||null,
    currencyCode: row.currency_code,
    proofStatus: proofStatus(row),
    reference: row.reference,
    note: row.note,
    status: row.status,
    verifiedAt: row.verified_at,
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at,
  };
}

/**
 * Admin verifies a manual funding submission. Credits the reserve
 * (minus the 2.5% platform fee, same as Stripe purchases) and flips the
 * approval's funding_status to 'funded'. Idempotent.
 *
 * R-1 (maker-checker): a crediting verification (approve=true) is only
 * reachable as the executor of a dual-approved money movement
 * ('restaurant_credit_funding_verify'). The caller must name the maker
 * admin who queued it, and the verifying admin (the checker) must be a
 * different admin. This is enforced here as well as at the route so no
 * future caller can credit the reserve on one admin's say-so.
 * expectedAmountCents / expectedRestaurantId bind the execution to the
 * submission the maker reviewed.
 */
async function verifyManualFunding({
  submissionId,
  adminUserId,
  approve,
  makerAdminId = null,
  expectedAmountCents = null,
  expectedRestaurantId = null,
  expectedCurrencyCode=null, expectedFundingQuoteId=null, reviewedTransferAt=null, expectedFeeCents=null,expectedIssuableCents=null,
  rejectionReason = null,
  req = null,
}) {
  const sid = Number(submissionId);
  if (!Number.isSafeInteger(sid) || sid <= 0) fail('Submission not found', 'credit_funding_submission_not_found', 404);
  if (approve) {
    if (!makerAdminId || !adminUserId) {
      fail(
        'Crediting a restaurant reserve requires two-admin approval',
        'credit_funding_dual_approval_required',
        403
      );
    }
    if (String(makerAdminId) === String(adminUserId)) {
      fail(
        'The admin who requested this funding verification cannot also approve it',
        'credit_funding_self_approval',
        403
      );
    }
  }

  const result = await withTransaction(pool, async (client) => {
    const { rows: [submission] } = await client.query(
      `SELECT * FROM restaurant_credit_funding_submissions WHERE id = $1 FOR UPDATE`,
      [sid]
    );
    if (!submission) fail('Submission not found', 'credit_funding_submission_not_found', 404);
    if (submission.status !== 'pending') {
      // Idempotent replay: already decided.
      return { submission, replayed: true, reserve: null };
    }

    if (approve) {
      if (expectedAmountCents != null && Number(submission.amount_cents) !== Number(expectedAmountCents)) {
        fail('Funding submission amount changed since it was queued for approval', 'credit_funding_amount_changed', 409);
      }
      if (expectedRestaurantId != null && String(submission.restaurant_id) !== String(expectedRestaurantId)) {
        fail('Funding submission restaurant changed since it was queued for approval', 'credit_funding_restaurant_changed', 409);
      }
    }

    if (!approve) {
      const reason = String(rejectionReason || '').trim();
      const { rows: [rejected] } = await client.query(
        `UPDATE restaurant_credit_funding_submissions
            SET status = 'rejected', verified_by_user_id = $2,
                verified_at = NOW(), updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [sid, adminUserId || null]
      );
      if (reason) {
        const { logAdminAction } = require('./auditService');
        await logAdminAction({
          adminId: adminUserId,
          action: 'restaurant_credit_funding_rejected',
          targetType: 'restaurant_credit_funding_submission',
          targetId: String(sid),
          description: `Rejected manual credit funding submission ${sid} for restaurant ${rejected?.restaurant_id}: ${reason.slice(0, 500)}`,
          before: { status: 'pending' },
          after: { status: 'rejected', amount_cents: Number(rejected?.amount_cents) },
          req,
          client,
          throwOnError: true,
        });
      }
      return { submission: rejected, replayed: false, reserve: null, rejected: true };
    }

    // Credit the reserve: same fee math as Stripe purchases.
    const {feeCents,issuableCents}=pricing.stored(submission);
    let transferAt=null;
    if(submission.funding_quote_id){
      if(String(expectedFundingQuoteId)!==String(submission.funding_quote_id)||expectedCurrencyCode!==String(submission.currency_code).trim()||
       expectedFeeCents!==feeCents||expectedIssuableCents!==issuableCents)fail('Reviewed funding terms changed','credit_funding_proof_conflict',409);
      const {rows:[quote]}=await client.query('SELECT * FROM restaurant_credit_funding_quotes WHERE id=$1 FOR SHARE',[submission.funding_quote_id]);
      transferAt=transferEvidence(submission,quote,reviewedTransferAt);
    }
    const { rows: [reserve] } = await client.query(
      `INSERT INTO restaurant_credit_reserves
         (restaurant_id, balance_cents, currency_code,
          lifetime_purchased_cents, lifetime_issued_cents, updated_at)
       VALUES ($1, $2, $3, $2, 0, NOW())
       ON CONFLICT (restaurant_id) DO UPDATE SET
         balance_cents = restaurant_credit_reserves.balance_cents + EXCLUDED.balance_cents,
         lifetime_purchased_cents = restaurant_credit_reserves.lifetime_purchased_cents + EXCLUDED.lifetime_purchased_cents,
         updated_at = NOW()
       WHERE restaurant_credit_reserves.currency_code=EXCLUDED.currency_code
       RETURNING *`,
      [submission.restaurant_id, issuableCents, submission.currency_code]
    );

    if(!reserve)fail('Reserve currency mismatch; reconcile before crediting','credit_funding_currency_invalid',409);
    await client.query(
      `INSERT INTO restaurant_credit_reserve_ledger
         (restaurant_id, amount_cents, balance_after_cents,
          reference_type, reference_id)
       VALUES ($1, $2, $3, 'purchase', $4)`,
      [submission.restaurant_id, issuableCents, reserve.balance_cents, `manual-funding:${submission.id}`]
    );

    const { rows: [verified] } = await client.query(
      `UPDATE restaurant_credit_funding_submissions
          SET status = 'verified', verified_by_user_id = $2,
              verified_at = NOW(), updated_at = NOW(),reviewed_transfer_at=$3
        WHERE id = $1 RETURNING *`,
      [sid, adminUserId || null,transferAt]
    );

    // Funding complete: the restaurant's credit offering goes live.
    await client.query(
      `UPDATE restaurant_credit_approvals
          SET funding_status = 'funded', funded_at = NOW(), updated_at = NOW()
        WHERE restaurant_id = $1`,
      [submission.restaurant_id]
    );

    return { submission: verified, replayed: false, reserve, feeCents, issuableCents };
  }, 'credit_funding_manual_verify');

  if (!result.replayed && result.submission?.restaurant_id) {
    // R-6: tell the owner what was decided; failure never undoes the decision.
    await require('./restaurantCreditOwnerNotices').notifyRestaurantOwner({
      restaurantId: result.submission.restaurant_id,
      event: approve ? 'funding_verified' : 'funding_rejected',
      referenceId: `submission-${sid}`,
    });
  }

  logger.info('manual funding verified', {
    submissionId: sid,
    restaurantId: result.submission?.restaurant_id,
    approved: approve,
    replayed: result.replayed,
    makerAdminId: approve ? String(makerAdminId) : null,
    checkerAdminId: adminUserId || null,
  });
  return {
    submission: formatSubmission(result.submission),
    replayed: result.replayed,
    rejected: result.rejected || false,
    reserve: result.reserve
      ? {
          restaurantId: result.reserve.restaurant_id,
          balanceCents: Number(result.reserve.balance_cents),
          currencyCode: result.reserve.currency_code,
        }
      : null,
    feeCents: result.feeCents,
    issuableCents: result.issuableCents,
  };
}

/**
 * Mark a Stripe-funded approval as funded (called after the existing
 * confirmReservePurchase succeeds).
 */
async function markStripeFundingComplete({ restaurantId }) {
  const id = parseRestaurantId(restaurantId);
  await pool.query(
    `UPDATE restaurant_credit_approvals
        SET funding_method = 'stripe', funding_status = 'funded',
            funded_at = NOW(), updated_at = NOW()
      WHERE restaurant_id = $1 AND funding_status = 'pending'`,
    [id]
  );
}

/**
 * List pending manual funding submissions (admin review queue).
 */
async function listPendingFundingSubmissions({ limit = 50 } = {}) {
  const { rows } = await pool.query(
    `SELECT s.*, r.display_name AS restaurant_name,q.created_at AS quote_created_at,q.expires_at AS quote_expires_at
       FROM restaurant_credit_funding_submissions s
       JOIN food_restaurants r ON r.id = s.restaurant_id
       LEFT JOIN restaurant_credit_funding_quotes q ON q.id=s.funding_quote_id
      WHERE s.status = 'pending'
      ORDER BY s.created_at ASC
      LIMIT $1`,
    [Math.min(Math.max(Number(limit) || 50, 1), 200)]
  );
  return rows.map((row) => ({ ...formatSubmission(row), restaurantName: row.restaurant_name }));
}

// Only the finance reviewer route calls this after real admin and grant
// checks. No signer for caller-provided keys, historical URLs or public URLs.
async function getFundingProofDownload({submissionId}) {
  const id=Number(submissionId);
  if(!Number.isSafeInteger(id)||id<=0)fail('Submission not found','credit_funding_submission_not_found',404);
  const {rows:[row]}=await pool.query(
    'SELECT id,restaurant_id,proof_storage_key,proof_submitted_by,proof_url FROM restaurant_credit_funding_submissions WHERE id=$1',[id]);
  if(!row)fail('Submission not found','credit_funding_submission_not_found',404);
  if(!validProofKey(row) || storage.isPublicKeyAllowed(row.proof_storage_key))
    fail('Proof unavailable. Ask the restaurant to submit the original file again.','credit_funding_proof_reupload_required',409);
  const stream=await storage.getObjectStream(row.proof_storage_key);
  if(!stream)fail('Proof unavailable. Ask the restaurant to submit the original file again.','credit_funding_proof_unavailable',409);
  stream.destroy(); // Existence only; the scoped download uses a short-lived URL.
  const url=await storage.getSignedDownloadUrl(row.proof_storage_key,900);
  if(!url)fail('Payment proof storage is unavailable','credit_funding_proof_storage_unavailable',503);
  return {url};
}

module.exports = {
  determineFundingPath,
  submitManualFundingProof,
  createManualFundingQuote,
  listManualFundingQuotes,
  transferEvidence,
  verifyManualFunding,
  markStripeFundingComplete,
  listPendingFundingSubmissions,
  getFundingProofDownload,
};

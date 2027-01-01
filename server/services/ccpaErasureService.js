'use strict';
const pool = require('../db');
const crypto = require('crypto');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const { sendEmail } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const { decryptUserContact, normalizeEmail } = require('../security/contactFields');
const { userContactRead: contactRead } = require('../security/userContactRead');

const COMPLETION_COPY = {
  en: ['Your privacy request has been completed', 'Your privacy request #{{id}} has been completed. Financial and audit records subject to retention requirements are retained. Contact support@oxsteed.com with questions.'],
  es: ['Tu solicitud de privacidad se ha completado', 'Tu solicitud de privacidad n.º {{id}} se ha completado. Se conservan los registros financieros y de auditoría sujetos a requisitos de conservación. Si tienes preguntas, contacta con support@oxsteed.com.'],
  fr: ['Votre demande de confidentialité est terminée', 'Votre demande de confidentialité n° {{id}} est terminée. Les registres financiers et d’audit soumis aux obligations de conservation sont conservés. Pour toute question, contactez support@oxsteed.com.'],
  ht: ['Demann konfidansyalite ou a fini', 'Demann konfidansyalite ou a #{{id}} fini. Dosye finansye ak odit ki gen obligasyon konsèvasyon rete konsève. Kontakte support@oxsteed.com si ou gen kesyon.'],
  ar: ['اكتمل طلب الخصوصية الخاص بك', 'اكتمل طلب الخصوصية رقم {{id}}. تُحتفظ بالسجلات المالية وسجلات التدقيق الخاضعة لمتطلبات الاحتفاظ. للاستفسارات، تواصل مع support@oxsteed.com.'],
};
async function preferredLanguage(request) {
  let language = request.completion_language;
  if (!language && request.user_id) {
    const { rows } = await pool.query('SELECT preferred_language FROM users WHERE id=$1', [request.user_id]);
    language = rows[0]?.preferred_language;
  }
  return language || 'en';
}
async function notifyCompleted(request, send = sendEmail) {
  const language = await preferredLanguage(request);
  const copy = COMPLETION_COPY[language] || COMPLETION_COPY.en;
  const text = copy[1].replace('{{id}}', String(request.id));
  const rendered = renderOxSteedEmail({ language, eyebrow: 'OXSTEED PRIVACY', title: copy[0], intro: text });
  const result = await send({ to: request.email, subject: copy[0],
    text, html: rendered.html, language,
    idempotencyKey: `ccpa-completed:${request.id}` });
  if (!result?.success) throw new Error('CCPA completion email was not accepted');
}
async function notifyDenied(request, reason, send = sendEmail) {
  const language = await preferredLanguage(request);
  const copy = {
    en: ['Your privacy request could not be completed', 'Request #{{id}}. Contact support@oxsteed.com for details.'],
    es: ['Tu solicitud de privacidad no se pudo completar', 'Solicitud n.º {{id}}. Contacta con support@oxsteed.com para obtener más información.'],
    fr: ['Votre demande de confidentialité n’a pas pu être traitée', 'Demande n° {{id}}. Contactez support@oxsteed.com pour plus d’informations.'],
    ht: ['Nou pa t kapab fini demann konfidansyalite ou a', 'Demann #{{id}}. Kontakte support@oxsteed.com pou plis detay.'],
    ar: ['تعذر إكمال طلب الخصوصية الخاص بك', 'الطلب رقم {{id}}. تواصل مع support@oxsteed.com لمزيد من التفاصيل.'],
  };
  const text = copy[language] || copy.en;
  const bodyText = text[1].replace('{{id}}', String(request.id)) + (reason ? `\n\n${reason}` : '');
  const rendered = renderOxSteedEmail({ language, eyebrow: 'OXSTEED PRIVACY', title: text[0], intro: bodyText });
  const result = await send({ to: request.email, subject: text[0],
    text: bodyText, html: rendered.html, language,
    idempotencyKey: `ccpa-denied:${request.id}` });
  if (!result?.success) throw new Error('CCPA decision email was not accepted');
}
const ERASURE_PROOF_METHOD = 'account_reauth';

function proofUnavailable() {
  return new AppError('Automated erasure requires the subject to sign in and confirm this exact deletion request. Unverified requests require manual privacy review.', 409, 'ccpa_subject_verification_required');
}

function hasErasureProof(request, subjectId, { allowMissingUser = false } = {}) {
  const verifiedAt = Date.parse(request?.erasure_verified_at);
  const submittedAt = Date.parse(request?.submitted_at);
  return Boolean(request?.request_type === 'deletion'
    && subjectId && String(request.erasure_verified_subject_id) === String(subjectId)
    && (String(request.user_id) === String(subjectId) || (allowMissingUser && request.user_id == null))
    && request.erasure_verification_method === ERASURE_PROOF_METHOD
    && Number.isFinite(verifiedAt) && Number.isFinite(submittedAt)
    && verifiedAt >= submittedAt && verifiedAt <= Date.now());
}

function assertErasureProof(request, subjectId, options) {
  if (!hasErasureProof(request, subjectId, options)) throw proofUnavailable();
}

// This is a separate explicit proof operation, not a property of public
// intake, email possession or an administrator's assertion. It never
// queues an erasure itself. The caller has already run sensitive reauth.
async function verifyErasureRequest({ requestId, userId, reauthenticatedAt }) {
  if (!userId || !(reauthenticatedAt instanceof Date)
    || !Number.isFinite(reauthenticatedAt.getTime())
    || Math.abs(Date.now() - reauthenticatedAt.getTime()) > 120000) throw proofUnavailable();
  if (!/^[1-9][0-9]{0,18}$/.test(String(requestId)) || BigInt(requestId) > 9223372036854775807n) {
    throw new AppError('Request not found', 404, 'not_found');
  }
  return withTransaction(pool, async client => {
    // User first; final deletion holds this user lock before the request.
    const { rows: [user] } = await client.query(
      `SELECT id,${contactRead.encrypted?contactRead.project(['email']):'email,email_encrypted'},email_verified,role,is_active,is_banned,deleted_at
         FROM users WHERE id=$1 FOR SHARE`, [userId]);
    if (!user || user.id !== userId || user.deleted_at || user.is_active !== true
      || user.email_verified !== true || user.is_banned === true
      || ['admin','super_admin'].includes(user.role)) throw proofUnavailable();
    const { rows:[request] }=await client.query(
      `SELECT * FROM ccpa_data_requests WHERE id=$1 AND user_id=$2 FOR UPDATE`, [requestId,userId]);
    if (!request) throw new AppError('Request not found',404,'not_found');
    if (request.request_type !== 'deletion' || !['pending','processing','awaiting_user'].includes(request.status)) throw proofUnavailable();

    // Leg 1 dual-read contract: an available authenticated ciphertext must
    // agree with the current canonical plaintext; corrupt/drifted fields
    // never authorize a destructive operation. A legacy-only current row
    // remains usable until the separately gated contact cutover. Strict
    // mode projects only the encrypted email and index, authenticating the
    // locked subject binding and current blind-index key via the shared
    // reader before comparing the exact request snapshot.
    let currentEmail;
    try{
      currentEmail=normalizeEmail(contactRead.encrypted
        ? contactRead.hydrate(user,['email'],{rowId:userId,matchedEmail:request.email}).email
        : decryptUserContact({id:user.id,email:user.email,email_encrypted:user.email_encrypted}).email);
    }catch(_){throw proofUnavailable();}
    if (!currentEmail || (!contactRead.encrypted && currentEmail !== normalizeEmail(user.email)) || currentEmail !== normalizeEmail(request.email)) throw proofUnavailable();
    if (hasErasureProof(request,userId)) return { requestId:String(request.id),verifiedAt:request.erasure_verified_at,verified:true };
    // Existing proof does not migrate to another subject. A malformed or
    // conflicting proof requires review, never an automatic overwrite.
    if (request.erasure_verified_subject_id || request.erasure_verified_at || request.erasure_verification_method) throw proofUnavailable();
    const {rows:[verified]}=await client.query(
      `UPDATE ccpa_data_requests SET erasure_verified_subject_id=$2, erasure_verified_at=NOW(),
          erasure_verification_method='account_reauth', updated_at=NOW()
        WHERE id=$1 AND user_id=$2 AND request_type='deletion'
          AND status IN ('pending','processing','awaiting_user')
          AND erasure_verified_subject_id IS NULL AND erasure_verified_at IS NULL AND erasure_verification_method IS NULL
        RETURNING erasure_verified_at`,[request.id,userId]);
    if(!verified)throw proofUnavailable();
    await client.query(`INSERT INTO legal_audit_log(action_type,user_id,actor_id,actor_role,resource_id,resource_type,status,metadata)
      VALUES('ccpa_request',$2,$2,$3,$1,'ccpa_request',$4,$5::jsonb)`,
      [String(request.id),userId,user.role,request.status,JSON.stringify({erasureSubjectVerified:true,method:ERASURE_PROOF_METHOD})]);
    return {requestId:String(request.id),verifiedAt:verified.erasure_verified_at,verified:true};
  },'ccpa_verify_erasure');
}

async function queueErasure(client, request, adminId) {
  assertErasureProof(request,request.user_id);
  const queued=await client.query(`INSERT INTO ccpa_erasure_jobs(request_id,subject_id,requested_by,language)
    VALUES($1,$2,$3,COALESCE((SELECT preferred_language FROM users WHERE id=$2),'en')) ON CONFLICT(request_id) DO UPDATE SET
      status=CASE WHEN ccpa_erasure_jobs.status='needs_review' THEN 'pending' ELSE ccpa_erasure_jobs.status END,
      next_attempt_at=NOW(),last_error=NULL
      WHERE ccpa_erasure_jobs.subject_id=EXCLUDED.subject_id AND ccpa_erasure_jobs.status IN ('pending','processing','needs_review')
      RETURNING request_id`, [request.id, request.user_id, adminId]);
  if(!queued.rows?.length)throw proofUnavailable();
  await client.query(`UPDATE ccpa_data_requests SET status='processing',fulfilled_by_id=$2,updated_at=NOW()
    WHERE id=$1 AND status IN ('pending','processing')`, [request.id, adminId]);
  await client.query(`INSERT INTO legal_audit_log(action_type,actor_id,actor_role,resource_id,resource_type,status,metadata)
    VALUES('ccpa_request',$2,'admin',$1,'ccpa_request','processing',$3::jsonb)`,
    [String(request.id), adminId, JSON.stringify({ erasureQueued: true })]);
}
async function recordOptOutSuppression(client, request, adminId) {
  // An opt-out completion must record a suppression action before the
  // request flips to completed: a status-only completion would leave
  // personalized targeting live. The durable, enforced record is the
  // growth suppression list (offer delivery skips suppressed subjects),
  // plus skipping any pending personalized deliveries, plus a legal
  // audit row and a suppression stamp on the request itself so the
  // action is visible even where the growth identity is unavailable
  // (no growth pepper, or an email-only request with no user id).
  let growthSuppression = 'unavailable';
  let skippedDeliveries = 0;
  let removedRecipients = 0;
  if (request.user_id && process.env.GROWTH_SUBJECT_PEPPER) {
    try {
      const subject = require('../growth/identity').key('subject', request.user_id);
      await client.query(`INSERT INTO marketing_suppressions(subject_key,source)
        VALUES($1,'ccpa_opt_out') ON CONFLICT(subject_key) DO NOTHING`, [subject]);
      const outcome = await require('../growth/rights').removePersonalizedOffers(client, request.user_id);
      skippedDeliveries = outcome.offer_deliveries_skipped || 0;
      removedRecipients = outcome.personalized_recipients_removed || 0;
      growthSuppression = 'recorded';
    } catch (err) {
      // The audit row and request stamp below still record the opt-out;
      // a growth failure must not silently void the suppression, so it
      // is named in the stamp rather than swallowed.
      growthSuppression = `failed:${err.code || err.message || 'unknown'}`;
    }
  }
  const suppression = {
    source: 'ccpa_opt_out', recorded_at: new Date().toISOString(),
    growth_suppression: growthSuppression,
    offer_deliveries_skipped: skippedDeliveries,
    personalized_recipients_removed: removedRecipients,
  };
  await client.query(`INSERT INTO legal_audit_log(action_type,actor_id,actor_role,resource_id,resource_type,status,metadata)
    VALUES('ccpa_opt_out_suppression',$2,'admin',$1,'ccpa_request','completed',$3::jsonb)`,
  [String(request.id), adminId, JSON.stringify({ suppression })]);
  await client.query(`UPDATE ccpa_data_requests SET
    data_provided = COALESCE(data_provided,'{}'::jsonb) || $2::jsonb, updated_at=NOW() WHERE id=$1`,
  [request.id, JSON.stringify({ suppression })]);
  return suppression;
}
async function completeRequest(requestId, adminId, fulfillmentDate) {
  return withTransaction(pool, async client => {
    const { rows: [request] } = await client.query('SELECT * FROM ccpa_data_requests WHERE id=$1 FOR UPDATE', [requestId]);
    if (!request || !['pending','processing'].includes(request.status)) return { skipped: true, id: requestId };
    if (request.request_type === 'deletion') {
      await queueErasure(client, request, adminId);
      return { queued: true, request };
    }
    assertAccessDelivery(request);
    let suppression = null;
    if (request.request_type === 'opt_out') suppression = await recordOptOutSuppression(client, request, adminId);
    await client.query(`UPDATE ccpa_data_requests SET status='completed',completed_at=NOW(),
      fulfillment_date=$2,fulfilled_by_id=$3,updated_at=NOW() WHERE id=$1`, [request.id, fulfillmentDate || new Date(), adminId]);
    await client.query(`INSERT INTO legal_audit_log(action_type,actor_id,actor_role,resource_id,resource_type,status,metadata)
      VALUES('ccpa_completed',$2,'admin',$1,'ccpa_request','completed','{}'::jsonb)`, [String(request.id), adminId]);
    return { completed: true, request, ...(suppression ? { suppression } : {}) };
  }, 'ccpa_complete');
}
function assertAccessDelivery(request) {
  if (request.request_type !== 'access') return;
  const delivery = request.data_provided?.delivery;
  if (delivery?.status !== 'accepted' || !delivery.provider_reference ||
      !/^[a-f0-9]{64}$/.test(delivery.sha256 || '') || !Number.isFinite(Date.parse(delivery.accepted_at))) {
    throw new AppError('Record accepted data delivery before completing an access request', 409, 'ccpa_data_delivery_required');
  }
}
// Non-money RESTRICT references, decided per reference:
// - credit_adjustments (migration 661) customer_id / proposed_by /
//   approved_by: BLOCKED. These are money-audit rows: reassigning a
//   proposer or approver to the sentinel would falsify who moved money,
//   and the customer is the money subject, so there is no safe target.
//   A hit throws 409 and lands the job in needs_review (see the catch
//   in processErasureJobs), never silently skipped.
// - business_events.created_by (migration 213): REASSIGNED, not blocked.
//   hardDeleteUser already reassigns it to the permanent sentinel user
//   before deleting the account, so the RESTRICT never fires.
// Any other unhandled RESTRICT surfaces as a 23503 from hardDeleteUser;
// processErasureJobs maps that to needs_review too, instead of leaving
// the job pending to retry forever.
async function assertNoRestrictReferences(userId, db = pool) {
  const { rows: [refs] } = await db.query(`SELECT
    EXISTS(SELECT 1 FROM credit_adjustments WHERE customer_id=$1) AS customer_ref,
    EXISTS(SELECT 1 FROM credit_adjustments WHERE proposed_by=$1) AS proposed_ref,
    EXISTS(SELECT 1 FROM credit_adjustments WHERE approved_by=$1) AS approved_ref`, [userId]);
  const hit = refs?.customer_ref ? 'credit_adjustments.customer_id'
    : refs?.proposed_ref ? 'credit_adjustments.proposed_by'
    : refs?.approved_ref ? 'credit_adjustments.approved_by' : null;
  if (hit) {
    const error = new AppError(`Restricted money-audit reference requires review: ${hit}`, 409, 'ccpa_restrict_reference');
    error.detail = hit;
    throw error;
  }
}
async function assertErasureSafe(userId, client, recheckClaim) {
  const guard = require('./accountDeletionGuard');
  const blockers = await guard.findFinancialBlockers(userId, client);
  if (blockers.some(require('./deliveryCustodyDeletionGuard').isCustodyBlocker)) throw new AppError('Active delivery or parcel custody requires review',409,'ccpa_active_custody');
  if (blockers.length) throw new AppError('Stored value or pending money requires review', 409, 'ccpa_financial_review');
  await assertNoRestrictReferences(userId, client);
  const { ACTIVE_JOB_STATUS_SQL_IN } = require('../utils/schemaProbe');
  const { rows } = await client.query(`SELECT id FROM jobs WHERE (client_id=$1 OR assigned_helper_id=$1)
    AND status IN ${ACTIVE_JOB_STATUS_SQL_IN} LIMIT 1`, [userId]);
  if (rows.length) throw new AppError('Active jobs require review', 409, 'ccpa_active_jobs');
  const pending = await client.query(`SELECT id FROM payments WHERE
    (payer_id=$1 AND status IN ('pending','authorized','processing')) OR
    (payee_id=$1 AND status IN ('pending','authorized','processing','captured')) LIMIT 1`, [userId]);
  if (pending.rows.length) throw new AppError('Pending payments require review', 409, 'ccpa_pending_payments');
  await recheckClaim();
  await guard.cancelSubscriptionsForDeletion(userId, { db: client, beforeCancel: recheckClaim });
}
// All stages use the same order (user, request, claimed job) when the
// user exists. Queueing locks only request then job; it never requests
// the subject user lock. The final callback runs in hardDeleteUser's
// transaction after it acquires that user lock and before erasing data.
async function assertClaimedErasure(client, job, token, user, { allowMissingUser = false } = {}) {
  const { rows:[request] }=await client.query('SELECT * FROM ccpa_data_requests WHERE id=$1 FOR UPDATE',[job.request_id]);
  if (!request || request.status !== 'processing') throw proofUnavailable();
  assertErasureProof(request,job.subject_id,{allowMissingUser});
  if (user && (String(user.id)!==String(job.subject_id) || ['admin','super_admin'].includes(user.role) || user.is_banned===true)) {
    throw new AppError('Account erasure requires manual review',409,'ccpa_admin_review');
  }
  const claimed=await client.query(`SELECT request_id FROM ccpa_erasure_jobs
      WHERE request_id=$1 AND subject_id=$2 AND lease_token=$3 AND status='processing' AND lease_until>clock_timestamp() FOR UPDATE`,
      [job.request_id,job.subject_id,token]);
  if(!claimed.rows?.length)throw new Error('Erasure lease lost');
}

async function prepareClaimedErasure(job,token) {
  return withTransaction(pool,async client=>{
    const {rows:[user]}=await client.query('SELECT id,role,is_banned FROM users WHERE id=$1 FOR UPDATE',[job.subject_id]);
    await assertClaimedErasure(client,job,token,user,{allowMissingUser:!user});
    // Provider mutation also requires current proof and lease. Hold the
    // subject/request/job locks through this preparatory step; use the same
    // transaction client for local subscription updates. Recheck wall-clock
    // lease before each provider call, not transaction-start NOW().
    if (user) await assertErasureSafe(user.id, client, () => assertClaimedErasure(client,job,token,user));
    return user;
  },'ccpa_erasure_prepare');
}

async function processErasureJobs({ db = pool, limit = 10 } = {}) {
  const token = crypto.randomUUID();
  const { rows } = await db.query(`WITH batch AS (SELECT request_id FROM ccpa_erasure_jobs
    WHERE status IN ('pending','processing') AND next_attempt_at<=NOW()
      AND (lease_until IS NULL OR lease_until<NOW()) ORDER BY created_at,request_id
    FOR UPDATE SKIP LOCKED LIMIT $1)
    UPDATE ccpa_erasure_jobs j SET status='processing',attempts=attempts+1,lease_token=$2,
      lease_until=NOW()+INTERVAL '15 minutes' FROM batch b WHERE j.request_id=b.request_id RETURNING j.*`,
  [Math.min(25, Math.max(1, parseInt(limit,10) || 10)), token]);
  for (const job of rows) {
    try {
      const user=await prepareClaimedErasure(job,token);
      if (user) {
        await require('../jobs/scheduledDeletionJob').hardDeleteUser(user, {
          throwOnError:true,
          beforeErase:async(client)=>{
            const {rows:[lockedUser]}=await client.query('SELECT id,role,is_banned FROM users WHERE id=$1',[job.subject_id]);
            if(!lockedUser)throw proofUnavailable();
            await assertClaimedErasure(client,job,token,lockedUser);
          },
        });
      }
      await withTransaction(pool, async client => {
        const done = await client.query(`UPDATE ccpa_erasure_jobs SET status='completed',completed_at=NOW(),lease_token=NULL,lease_until=NULL
          WHERE request_id=$1 AND lease_token=$2 RETURNING request_id`, [job.request_id, token]);
        if (!done.rows.length) throw new Error('Erasure lease lost');
        await client.query(`UPDATE ccpa_data_requests SET status='completed',completed_at=NOW(),fulfillment_date=NOW(),updated_at=NOW()
          WHERE id=$1 AND status='processing'`, [job.request_id]);
        await client.query(`INSERT INTO legal_audit_log(action_type,actor_id,actor_role,resource_id,resource_type,status,metadata)
          VALUES('ccpa_completed',$2,'admin',$1,'ccpa_request','completed',$3::jsonb)`,
        [String(job.request_id),job.requested_by,JSON.stringify({ erasureExecuted: true })]);
      }, 'ccpa_erasure_complete');
    } catch (err) {
      // A 409 (blocker, restrict reference) or an exhausted job lands in
      // needs_review. So does a 23503 from any RESTRICT reference
      // hardDeleteUser does not already handle: without this, the job
      // would stay pending and retry the same doomed delete hourly.
      const needsReview = err.statusCode === 409 || err.code === '23503' || job.attempts >= 8;
      const lastError = err.detail
        ? `${err.code || 'erasure_failed'}: ${String(err.detail).slice(0, 200)}`
        : (err.code || 'erasure_failed');
      await db.query(`UPDATE ccpa_erasure_jobs SET status=$3,last_error=$4,lease_token=NULL,lease_until=NULL,
        next_attempt_at=NOW()+INTERVAL '1 hour' WHERE request_id=$1 AND lease_token=$2`,
      [job.request_id, token, needsReview ? 'needs_review' : 'pending', lastError]);
      logger.error('CCPA erasure incomplete', { requestId: job.request_id, code: err.code || 'erasure_failed' });
    }
  }
  // Keep delivery separate from execution: provider failure cannot re-run erasure.
  const notifications = await db.query(`SELECT c.*,j.language AS completion_language FROM ccpa_erasure_jobs j JOIN ccpa_data_requests c ON c.id=j.request_id
    WHERE j.status='completed' AND j.notification_sent_at IS NULL ORDER BY j.completed_at LIMIT 25`);
  for (const request of notifications.rows) {
    try {
      await notifyCompleted(request);
      await db.query('UPDATE ccpa_erasure_jobs SET notification_sent_at=NOW() WHERE request_id=$1', [request.id]);
    } catch (err) { logger.error('CCPA completion notification pending', { requestId: request.id }); }
  }
  const review = await db.query("SELECT COUNT(*)::int AS count, MIN(created_at) AS oldest FROM ccpa_erasure_jobs WHERE status='needs_review'");
  if (Number(review.rows[0]?.count) > 0) await require('./incidentStore').recordIncident({
    type: 'privacy_erasure_needs_review', severity: 'high',
    message: 'Privacy erasure requests require operator review', dedupeKey: 'privacy:erasure:needs-review',
    details: { count: Number(review.rows[0].count), oldest: review.rows[0].oldest, queue: '/api/legal/ccpa-erasure-review' },
  });
  return { examined: rows.length };
}
module.exports = { verifyErasureRequest, hasErasureProof, queueErasure, completeRequest, notifyCompleted, notifyDenied, processErasureJobs, assertAccessDelivery, assertNoRestrictReferences, recordOptOutSuppression };

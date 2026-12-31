'use strict';
const guestMessageEncryption = require('../security/guestProfileMessageEncryption');
const intakeJsonbEncryption = require('../security/guestIntakeJsonbEncryption');

const pool = require('../db');
const socketService = require('../services/socketService');
const { broadcastGuestChatMessage } = socketService;
const { assertGuestInquiryAccess } = require('../services/chatThreadAccess');
const { withTransaction } = require('../utils/transaction');
const { loadVerifiedGuestSession, tokenMatchesProfile } = require('../services/guestProfileChatVerification');

const INTAKE_MARKER = '[[OXS_CLIENT_INTAKE]]';
const RESPONSE_MARKER = '[[OXS_CLIENT_INTAKE_RESPONSE]]';

function cleanText(value, max) {
  return String(value || '').trim().slice(0, max);
}

function normalizeFields(raw, startIndex = 0) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 12).map((field, index) => {
    const type = ['text', 'textarea', 'number', 'date', 'select'].includes(field?.type)
      ? field.type : 'text';
    const options = Array.isArray(field?.options)
      ? field.options.map((option) => cleanText(option, 80)).filter(Boolean).slice(0, 20)
      : [];
    return {
      id: cleanText(field?.id || `field_${startIndex + index + 1}`, 60).replace(/[^a-zA-Z0-9_-]/g, '_'),
      label: cleanText(field?.label, 160) || `Question ${startIndex + index + 1}`,
      type,
      required: field?.required !== false,
      options,
    };
  });
}

// D-2486: canonical guest-inquiry access (live membership + message
// scope). Creating an intake posts into the thread, so reply scope.
async function assertProviderAccess(userId, sessionId, client = null) {
  const session = client
    ? await assertGuestInquiryAccess(userId, sessionId, 'reply', { client, lock: true })
    : await assertGuestInquiryAccess(userId, sessionId, 'reply');
  if (session) return session;
  const lookup = (client || pool).query(
    'SELECT id FROM guest_profile_chat_inbound WHERE id = $1', [sessionId],
  );
  const { rows } = client ? await lookup : await lookup.catch(() => ({ rows: [] }));
  if (!rows[0]) return null;
  const error = new Error('Forbidden');
  error.status = 403;
  throw error;
}

function encodeMarker(prefix, payload) {
  return `${prefix}${JSON.stringify(payload)}`;
}

// A rejected result occurs before any write. All successful intake, marker
// and parent-counter mutations commit together; only then broadcast.
function reject(status, body) { return { rejected: true, status, body }; }
function senderNameFor(req) {
  return `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() || 'Helper';
}

async function updateParentForMarker(client, sessionId, senderType, message) {
  if (message.rows.length !== 1) throw new Error('Intake marker insert failed');
  const counterSql = senderType === 'helper'
    ? `UPDATE guest_profile_chat_inbound
          SET last_helper_message_at = NOW(), last_activity_at = NOW(),
              helper_messages_count = COALESCE(helper_messages_count, 0) + 1
        WHERE id = $1`
    : `UPDATE guest_profile_chat_inbound
          SET last_guest_message_at = NOW(), last_activity_at = NOW(),
              guest_messages_count = COALESCE(guest_messages_count, 0) + 1
        WHERE id = $1`;
  const result = await client.query(counterSql, [sessionId]);
  if (result.rowCount !== 1) throw new Error('Intake session counter update failed');
  return message.rows[0];
}

function publishIntake(result, res, status) {
  if (result.rejected) return res.status(result.status).json(result.body);
  const { intake, msg, sessionId, senderType, senderName, marker } = result;
  broadcastGuestChatMessage(sessionId, {
    messageId: msg.id,
    senderType,
    senderName,
    message: marker,
    createdAt: msg.created_at instanceof Date ? msg.created_at.toISOString() : msg.created_at,
  });
  if (status === 201) return res.status(201).json({ intake, messageId: msg.id });
  return res.json({ intake, messageId: msg.id });
}

async function createIntake(req, res, next) {
  try {
    const body = req.body || {};
    const sessionId = String(body.guestSessionId || body.sessionId || '').trim();
    if (!sessionId) return res.status(400).json({ error: 'guestSessionId is required' });
    const result = await withTransaction(pool, async (client) => {
      // All writers use parent -> intake -> marker order, consistent with
      // existing guest chat parent-locked flows.
      const session = await assertProviderAccess(req.user.id, sessionId, client);
      if (!session) return reject(404, { error: 'Guest session not found' });
      const title = cleanText(body.title, 160);
      if (!title) return reject(400, { error: 'A title is required' });
      const fields = normalizeFields(body.fields);
      if (!fields.length) return reject(400, { error: 'Add at least one intake question' });
      const description = cleanText(body.description, 1000) || null;
      const { rows } = await client.query(
        `INSERT INTO guest_profile_chat_intakes
           (session_id, helper_id, business_id, title, description, fields)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         RETURNING id, session_id, helper_id, business_id, title, description, fields, status, created_at`,
        [sessionId, session.helper_id, session.business_id || null, title, description, JSON.stringify(fields)],
      );
      if (rows.length !== 1) throw new Error('Intake insert failed');
      let intake = rows[0];
      await intakeJsonbEncryption.captureIfStaged(client, intake.id, sessionId);
      intake = await intakeJsonbEncryption.hydrateIfStrict(client,intake);
      const marker = encodeMarker(INTAKE_MARKER, {
        id: intake.id,
        title: intake.title,
        description: intake.description,
        fields: intake.fields,
        status: intake.status,
      });
      const senderName = senderNameFor(req);
      const message = await guestMessageEncryption.insertGuestMessage(client, 'intakeHelper', [sessionId, senderName, marker], { transactional: true });
      const msg = await updateParentForMarker(client, sessionId, 'helper', message);
      return { intake, msg, sessionId, senderType: 'helper', senderName, marker };
    }, 'create_guest_intake');
    return publishIntake(result, res, 201);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
}

// P2-10-F13: append a follow-up round to the same intake; retain prior answers.
async function addFollowUpRound(req, res, next) {
  try {
    const intakeId = String(req.params.id || '').trim();
    if (!intakeId) return res.status(400).json({ error: 'Intake id is required' });
    const result = await withTransaction(pool, async (client) => {
      // Discover only the parent ID; never take an intake lock ahead of
      // the parent. Re-read the exact scoped intake after parent ACL lock.
      const { rows: targetRows } = await client.query(
        'SELECT session_id FROM guest_profile_chat_intakes WHERE id = $1',
        [intakeId],
      );
      const target = targetRows[0];
      if (!target) return reject(404, { error: 'Intake not found' });
      const session = await assertProviderAccess(req.user.id, target.session_id, client);
      if (!session) return reject(404, { error: 'Guest session not found' });
      const { rows } = await client.query(
        'SELECT * FROM guest_profile_chat_intakes WHERE id = $1 AND session_id = $2 FOR UPDATE',
        [intakeId, target.session_id],
      );
      let intake = rows[0];
      if (!intake) return reject(404, { error: 'Intake not found' });
      if (intake.status === 'withdrawn') {
        return reject(409, { error: 'This intake is withdrawn and cannot be reopened', code: 'intake_withdrawn' });
      }

      intake = await intakeJsonbEncryption.hydrateIfStrict(client,intake);
      const body = req.body || {};
      const existingFields = Array.isArray(intake.fields) ? intake.fields : [];
      const newFields = normalizeFields(body.fields, existingFields.length);
      if (!newFields.length) return reject(400, { error: 'Add at least one follow-up question', code: 'validation_failed' });
      const seenIds = new Set(existingFields.map((field) => field.id));
      for (const field of newFields) {
        let candidate = field.id;
        let suffix = 2;
        while (seenIds.has(candidate)) candidate = `${field.id}_${suffix++}`;
        field.id = candidate;
        seenIds.add(candidate);
      }
      const mergedFields = [...existingFields, ...newFields];
      const { rows: updatedRows } = await client.query(
        `UPDATE guest_profile_chat_intakes
            SET fields = $2::jsonb, status = 'open', completed_at = NULL, updated_at = NOW()
          WHERE id = $1 AND session_id = $3 AND status <> 'withdrawn'
          RETURNING id, session_id, helper_id, business_id, title, description,
                    fields, responses, status, created_at`,
        [intake.id, JSON.stringify(mergedFields), intake.session_id],
      );
      if (updatedRows.length !== 1) throw new Error('Intake follow-up update failed');
      let updated = updatedRows[0];
      await intakeJsonbEncryption.captureIfStaged(client, updated.id, intake.session_id);
      updated = await intakeJsonbEncryption.hydrateIfStrict(client,updated);
      const senderName = senderNameFor(req);
      const marker = encodeMarker(INTAKE_MARKER, {
        id: updated.id,
        title: cleanText(body.title, 160) || updated.title,
        description: cleanText(body.description, 1000) || updated.description,
        fields: updated.fields,
        responses: updated.responses || {},
        status: updated.status,
        followUp: true,
      });
      const message = await guestMessageEncryption.insertGuestMessage(client, 'intakeHelper', [intake.session_id, senderName, marker], { transactional: true });
      const msg = await updateParentForMarker(client, intake.session_id, 'helper', message);
      return { intake: updated, msg, sessionId: intake.session_id, senderType: 'helper', senderName, marker };
    }, 'follow_up_guest_intake');
    return publishIntake(result, res, 201);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
}

async function getIntakeStrict(req,res,next){
  try{
    const result=await withTransaction(pool,async client=>{
      // Discover parent only; authorize against current locked parent
      // before accessing private fields or decrypting any snapshot.
      const target=await client.query('SELECT session_id FROM guest_profile_chat_intakes WHERE id=$1',[req.params.id]);
      if(!target.rows[0])return reject(404,{error:'Intake not found'});
      const sessionId=target.rows[0].session_id;
      let isGuest=false,isProvider=false;
      if(req.guestSession&&req.guestToken&&String(req.guestSession.id)===String(sessionId)){
        isGuest=Boolean(await loadVerifiedGuestSession(req.guestToken,sessionId,{client,lock:true}));
      }
      if(req.user){
        try{isProvider=Boolean(await assertProviderAccess(req.user.id,sessionId,client));}
        catch(error){if(error.status!==403)throw error;}
      }
      if(!isGuest&&!isProvider)return reject(403,{error:'Forbidden'});
      const {rows}=await client.query(`SELECT i.*, g.guest_name, g.guest_email, g.helper_id AS session_helper_id
       FROM guest_profile_chat_intakes i JOIN guest_profile_chat_inbound g ON g.id=i.session_id
       WHERE i.id=$1 AND i.session_id=$2 FOR UPDATE OF i`,[req.params.id,sessionId]);
      if(!rows[0])return reject(404,{error:'Intake not found'});
      return {intake:await intakeJsonbEncryption.hydrateIfStrict(client,rows[0])};
    },'get_guest_intake_strict');
    if(result.rejected)return res.status(result.status).json(result.body);
    return res.json(result);
  }catch(error){next(error);}
}
async function getIntake(req, res, next) {
  if(intakeJsonbEncryption.STRICT_GUEST_INTAKE_JSONB_READS)return getIntakeStrict(req,res,next);
  try {
    const { rows } = await pool.query(
      `SELECT i.*, g.guest_name, g.guest_email, g.helper_id AS session_helper_id
         FROM guest_profile_chat_intakes i
         JOIN guest_profile_chat_inbound g ON g.id = i.session_id
        WHERE i.id = $1`,
      [req.params.id],
    );
    const intake = rows[0];
    if (!intake) return res.status(404).json({ error: 'Intake not found' });
    const isGuest = req.guestSession && String(req.guestSession.id) === String(intake.session_id);
    let isProvider = false;
    if (req.user) {
      try {
        await assertProviderAccess(req.user.id, intake.session_id);
        isProvider = true;
      } catch (error) {
        if (error.status !== 403) throw error;
      }
    }
    if (!isGuest && !isProvider) return res.status(403).json({ error: 'Forbidden' });
    res.json({ intake });
  } catch (error) { next(error); }
}

async function respondToIntake(req, res, next) {
  try {
    const verified = req.guestSession;
    if (!verified || !req.guestToken) return res.status(401).json({ error: 'Verified guest session required', code: 'auth_error' });
    const result = await withTransaction(pool, async (client) => {
      // Recheck the same actual middleware token/profile predicate after
      // acquiring the parent lock. An expired/revoked token or changed
      // binding cannot race the intake write while waiting on another tx.
      const session = await loadVerifiedGuestSession(req.guestToken, verified.id, { client, lock: true });
      const helperId = req.body?.helperId || req.body?.helper_id;
      const businessId = req.body?.businessId ?? req.body?.business_id ?? null;
      if (!session || (helperId && !tokenMatchesProfile(session, { helperId, businessId }))) {
        return reject(401, { error: 'Verified guest session required', code: 'auth_error' });
      }
      const { rows } = await client.query(
        `SELECT i.* FROM guest_profile_chat_intakes i
          WHERE i.id = $1 AND i.session_id = $2 FOR UPDATE`,
        [req.params.id, session.id],
      );
      let intake = rows[0];
      if (!intake) return reject(404, { error: 'Intake not found' });
      if (intake.status !== 'open') return reject(409, { error: 'This intake is no longer accepting responses' });
      intake = await intakeJsonbEncryption.hydrateIfStrict(client,intake);
      const input = req.body?.responses && typeof req.body.responses === 'object' ? req.body.responses : {};
      // Preserve exact existing merging, field limits and required checks.
      const existingResponses = intake.responses && typeof intake.responses === 'object' ? intake.responses : {};
      const responses = {};
      for (const field of Array.isArray(intake.fields) ? intake.fields : []) {
        const value = cleanText(input[field.id], field.type === 'textarea' ? 3000 : 500);
        const effective = value || cleanText(existingResponses[field.id], field.type === 'textarea' ? 3000 : 500);
        if (field.required && !effective) return reject(400, { error: `${field.label} is required`, field: field.id });
        responses[field.id] = effective;
      }
      const updated = await client.query(
        `UPDATE guest_profile_chat_intakes
            SET responses = $2::jsonb, status = 'completed', completed_at = NOW(), updated_at = NOW()
          WHERE id = $1 AND session_id = $3 AND status = 'open'`,
        [intake.id, JSON.stringify(responses), session.id],
      );
      if (updated.rowCount !== 1) throw new Error('Intake response update failed');
      await intakeJsonbEncryption.captureIfStaged(client, intake.id, session.id);
      await intakeJsonbEncryption.verifyIfStrict(client,intake.id,session.id);
      const marker = encodeMarker(RESPONSE_MARKER, {
        id: intake.id,
        title: intake.title,
        fields: intake.fields,
        responses,
      });
      const message = await guestMessageEncryption.insertGuestMessage(client, 'intakeGuest', [session.id, session.guest_name, marker], { transactional: true });
      const msg = await updateParentForMarker(client, session.id, 'guest', message);
      return { intake: { ...intake, responses, status: 'completed' }, msg, sessionId: session.id,
        senderType: 'guest', senderName: session.guest_name, marker };
    }, 'respond_guest_intake');
    return publishIntake(result, res, 200);
  } catch (error) { next(error); }
}

module.exports = { createIntake, getIntake, respondToIntake, addFollowUpRound, INTAKE_MARKER, RESPONSE_MARKER };

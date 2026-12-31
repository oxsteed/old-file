'use strict';
const {userContactRead: contactRead}=require('../security/userContactRead');
const REQUESTER_CONTACT=[{alias:'u',prefix:'requester',fields:{email:'requester_email'},deleted:'null'}];

// Slice C item 29 (G18-A6): callback requests.
//
// The flow is the request, the agent queue, and the record. There is no
// phone-call integration: in-app contact is the default channel and a
// phone call happens only when the user explicitly asks for it
// (channel 'phone'). The agent queue is the admin support surface; the
// requester sees their own requests only.

const db = require('../db');
const logger = require('../utils/logger');
const { sendNotification } = require('../services/notificationService');
const { notifySupportStaff } = require('../services/supportNotificationService');
const { withTransaction } = require('../utils/transaction');

const CALLBACK_STATUSES = Object.freeze(['pending', 'contacted', 'completed', 'cancelled']);
const CALLBACK_CHANNELS = Object.freeze(['in_app', 'phone']);

function validTimezone(value) {
  try {
    // Throws on an unknown IANA zone; the empty string is not a zone.
    Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function presentCallback(row) {
  if (!row) return row;
  const { total_count, ...rest } = row;
  return rest;
}

// ─── USER: REQUEST A CALLBACK ───────────────────────────────────────
// POST /api/support/callbacks
async function requestCallback(req, res) {
  try {
    const userId = req.user?.id || null;
    const submittedPhone = String(req.body?.phone || '').trim();
    const requestId = req.body?.clientRequestId || null;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const timezone = String(req.body?.timezone || '').trim();
    const requestedWindow = String(req.body?.requested_window || req.body?.requestedWindow || '').trim();
    // In-app first; phone only when the user asks for it explicitly.
    const channel = String(req.body?.channel || 'in_app').trim().toLowerCase() === 'phone' ? 'phone' : 'in_app';

    const phone = channel === 'phone' ? submittedPhone : null;
    const fields = {};
    if (requestId && !uuid.test(requestId)) fields.clientRequestId = 'Invalid request ID';
    if (channel === 'phone' && (!phone || phone.length < 7 || phone.length > 40)) fields.phone = 'A phone number (7-40 characters) is required.';
    if (!timezone || timezone.length > 80 || !validTimezone(timezone)) fields.timezone = 'A valid timezone is required.';
    if (!requestedWindow || requestedWindow.length < 3 || requestedWindow.length > 120) {
      fields.requested_window = 'A requested window (3-120 characters) is required.';
    }
    if (Object.keys(fields).length) {
      return res.status(400).json({ error: 'Validation failed', fields });
    }

    const { rows } = await db.query(
      `INSERT INTO support_callback_requests (user_id, phone, timezone, requested_window, channel, id)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6::uuid,gen_random_uuid())) ON CONFLICT (id) DO NOTHING RETURNING *`,
      [userId, phone, timezone, requestedWindow, channel, requestId]
    );
    const callback = rows[0];
    if (!callback) {
      const { rows: [prior] } = await db.query('SELECT * FROM support_callback_requests WHERE id=$1 AND user_id=$2', [requestId,userId]);
      if (!prior || prior.phone !== phone || prior.timezone !== timezone || prior.requested_window !== requestedWindow || prior.channel !== channel)
        return res.status(409).json({error:'Callback request ID already used'});
      return res.status(200).json({ callback: presentCallback(prior), replayed: true });
    }

    // The queue is the surface, but a request nobody is told about is a
    // dead letter: tell support staff (best effort, never fails the
    // request itself).
    try {
      await notifySupportStaff({
        type: 'support_callback_requested',
        data: {
          callbackId: String(callback.id),
          requested_window: requestedWindow,
          channel,
        },
        action_url: '/admin/support/callbacks',
        idempotencyKeyPrefix: `support-callback:${callback.id}:staff`,
      });
    } catch (notifyErr) {
      logger.warn('Callback request staff notification failed', { callbackId: callback.id, error: notifyErr.message });
    }

    return res.status(201).json({ callback: presentCallback(callback) });
  } catch (err) {
    logger.error('Request callback error', { err });
    return res.status(500).json({ error: 'Failed to request a callback.' });
  }
}

// ─── USER: MY CALLBACK REQUESTS ──────────────────────────────────────
// GET /api/support/callbacks/my
async function listMyCallbacks(req, res) {
  try {
    const before = req.query?.before || null;
    if (before && !/^[0-9a-f-]{36}$/i.test(before)) return res.status(400).json({error:'Invalid cursor'});
    const { rows } = await db.query(
      `SELECT * FROM support_callback_requests c
        WHERE user_id = $1 AND ($2::uuid IS NULL OR (c.created_at, c.id) <
          (SELECT created_at,id FROM support_callback_requests WHERE id=$2 AND user_id=$1))
        ORDER BY created_at DESC, id DESC LIMIT 51`, [req.user.id,before]);
    const page = rows.slice(0,50);
    return res.json({ callbacks: page.map(presentCallback), nextBefore: rows.length > 50 ? page[49].id : null });
  } catch (err) {
    logger.error('List my callbacks error', { err });
    return res.status(500).json({ error: 'Failed to fetch callback requests.' });
  }
}

// ─── AGENT QUEUE ────────────────────────────────────────────────────
// GET /api/admin/support/callbacks?status=pending
async function listCallbacks(req, res) {
  try {
    const status = String(req.query?.status || 'pending').toLowerCase();
    if (![...CALLBACK_STATUSES, 'all'].includes(status)) {
      return res.status(400).json({ error: 'Unsupported callback status. Use: pending, contacted, completed, cancelled, or all.' });
    }
    const { rows } = await db.query(
      `SELECT c.*, COUNT(*) OVER() AS total_count,
              u.first_name || ' ' || u.last_name AS requester_name,
              ${contactRead.projectJoined(REQUESTER_CONTACT)},
              sa.user_id AS agent_user_id,
              ua.first_name || ' ' || ua.last_name AS agent_name
         FROM support_callback_requests c
         LEFT JOIN users u ON u.id = c.user_id
         LEFT JOIN support_agents sa ON sa.id = c.agent_id
         LEFT JOIN users ua ON ua.id = sa.user_id
        WHERE ($1 = 'all' OR c.status = $1)
        ORDER BY c.created_at ASC
        LIMIT 100`,
      [status]
    );
    // G18R2-A4: the queue cap is signalled, never silent. total is the
    // full matching count; truncated tells the UI rows are missing.
    const total = rows.length ? Number(rows[0].total_count) : 0;
    return res.json({
      callbacks: rows.map(row=>presentCallback(contactRead.hydrateJoined(row,REQUESTER_CONTACT))),
      total,
      truncated: total > rows.length,
    });
  } catch (err) {
    logger.error('List callbacks error', { err });
    return res.status(500).json({ error: 'Failed to fetch callback requests.' });
  }
}

// ─── AGENT: UPDATE A CALLBACK REQUEST ───────────────────────────────
// PATCH /api/admin/support/callbacks/:id
// pending -> contacted -> completed, or pending/contacted -> cancelled.
// The requester is told in-app when an agent picks the request up.
async function updateCallback(req, res) {
  try {
    const { id } = req.params;
    const status = String(req.body?.status || '').trim().toLowerCase();
    const notes = req.body?.notes != null ? String(req.body.notes).slice(0, 2000) : undefined;
    const agentId = req.body?.agent_id || req.body?.agentId || null;

    if (!CALLBACK_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Unsupported callback status. Use: ${CALLBACK_STATUSES.join(', ')}.` });
    }

    // G18R-A4: the SELECT ... FOR UPDATE must run inside a transaction
    // or the lock is released the instant the statement finishes and two
    // agents can both pass the transition check. The UPDATE also
    // re-checks the status it transitioned from.
    const callback = await withTransaction(db, async (client) => {
      const { rows: currentRows } = await client.query(
        'SELECT * FROM support_callback_requests WHERE id = $1 FOR UPDATE',
        [id]
      );
      if (!currentRows.length) {
        const err = new Error('Callback request not found.');
        err.status = 404;
        throw err;
      }
      const current = currentRows[0];
      const allowed = {
        pending: ['contacted', 'cancelled'],
        contacted: ['completed', 'cancelled'],
        completed: [],
        cancelled: [],
      };
      if (!allowed[current.status].includes(status)) {
        const err = new Error(`A ${current.status} callback request cannot move to ${status}.`);
        err.status = 409;
        throw err;
      }

      // An agent who picks the request up owns it: resolve the agent row
      // for the acting admin when none is supplied. Fails closed: if the
      // admin has no agent row, the request stays unassigned.
      let resolvedAgentId = status === 'contacted' ? agentId : null;
      if (status === 'contacted' && !resolvedAgentId) {
        const { rows: agentRows } = await client.query(
          'SELECT sa.id FROM support_agents sa JOIN support_employers se ON se.id=sa.employer_id WHERE sa.user_id=$1 AND se.kind=\'platform\' AND sa.status=\'active\' ORDER BY sa.id LIMIT 1',
          [req.user.id]
        );
        resolvedAgentId = agentRows[0]?.id || null;
      }

      const { rows } = await client.query(
        `UPDATE support_callback_requests
            SET status = $1::varchar,
                notes = COALESCE($2, notes),
                agent_id = COALESCE($3, agent_id),
                contacted_at = CASE WHEN $1::varchar = 'contacted' THEN NOW() ELSE contacted_at END,
                completed_at = CASE WHEN $1::varchar = 'completed' THEN NOW() ELSE completed_at END,
                updated_at = NOW()
          WHERE id = $4 AND status = $5 RETURNING *`,
        [status, notes ?? null, resolvedAgentId, id, current.status]
      );
      if (!rows.length) {
        const err = new Error('Callback request state changed during update.');
        err.status = 409;
        throw err;
      }
      return rows[0];
    }, 'update_support_callback');

    if (status === 'contacted' && callback.user_id) {
      await sendNotification({
        userId: callback.user_id,
        type: 'support_callback_contacted',
        data: { callback_id: String(callback.id) },
        action_url: '/support/callbacks',
        idempotencyKey: `support-callback:${callback.id}:contacted`,
      }).catch((err) => logger.warn('Callback contacted notification failed', { callbackId: id, error: err.message }));
    }

    return res.json({ callback: presentCallback(callback) });
  } catch (err) {
    if (err.status === 404 || err.status === 409) {
      return res.status(err.status).json({ error: err.message });
    }
    logger.error('Update callback error', { err });
    return res.status(500).json({ error: 'Failed to update callback request.' });
  }
}

module.exports = { requestCallback, listMyCallbacks, listCallbacks, updateCallback };

// Agent Shifts Controller
// Manages shift scheduling, clock in/out, breaks, and shift tracking

const db = require('../db');
const { encrypt, decrypt } = require('../utils/encryption');
const breakReplayContext = breakId => ({ purpose: 'jsonb', table: 'support_shift_break_completions', column: 'result_ciphertext', rowId: breakId });
const { query } = db;
const { withTransaction } = require('../utils/transaction');
const { sendError, sendValidationError } = require('../utils/apiError');
const logger = require('../utils/logger');
const supportEmployerService = require('../services/supportEmployerService');

async function loadAuthorizedAgent(req, { manage = false } = {}) {
  const { businessId, agentId } = req.params;
  const result = await query(
    `SELECT id, employer_id, business_id, user_id
     FROM support_agents
     WHERE id = $1 AND business_id = $2`,
    [agentId, businessId]
  );
  if (!result.rows.length) return null;

  const agent = result.rows[0];
  if (req.user.id === agent.user_id || supportEmployerService.isPlatformAdmin(req.user.role)) {
    return agent;
  }

  const allowed = manage
    ? await supportEmployerService.userCanManageEmployer(agent.employer_id, req.user.id, req.user.role)
    : await supportEmployerService.userCanAccessBusinessConversations(
      businessId,
      req.user.id,
      req.user.role
    );
  return allowed ? agent : null;
}

function hasMismatchedBusinessBody(req) {
  const bodyBusinessId = req.body?.businessId || req.body?.business_id;
  return bodyBusinessId != null && String(bodyBusinessId) !== String(req.params.businessId);
}

// Get agent's shifts for a date range
async function getAgentShifts(req, res) {
  try {
    const { agentId } = req.params;
    const { startDate, endDate, limit = 30 } = req.query;

    if (!startDate || !endDate) {
      return sendValidationError(res, {
        startDate: 'Required',
        endDate: 'Required'
      });
    }

    const agent = await loadAuthorizedAgent(req);
    if (!agent) return sendError(res, 404, 'Agent not found');

    const result = await query(
      `SELECT * FROM agent_shifts
       WHERE agent_id = $1 AND business_id = $2
       AND shift_date BETWEEN $3 AND $4
       ORDER BY shift_date DESC
       LIMIT $5`,
      [agentId, req.params.businessId, startDate, endDate, Math.min(100, Math.max(1, parseInt(limit, 10) || 30))]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getAgentShifts error', { error: err.message });
    sendError(res, 500, 'Failed to get shifts');
  }
}

// Create a scheduled shift
async function createShift(req, res) {
  try {
    const { agentId } = req.params;
    const { businessId, shiftDate, scheduledStart, scheduledEnd } = req.body;

    if (!businessId || !shiftDate || !scheduledStart || !scheduledEnd) {
      return sendValidationError(res, {
        businessId: 'Required',
        shiftDate: 'Required',
        scheduledStart: 'Required',
        scheduledEnd: 'Required'
      });
    }

    if (hasMismatchedBusinessBody(req)) {
      return sendValidationError(res, { businessId: 'Must match the route business' });
    }

    const agent = await loadAuthorizedAgent(req, { manage: true });
    if (!agent) return sendError(res, 403, 'Access denied');

    // Create shift
    const result = await query(
      `INSERT INTO agent_shifts
       (agent_id, business_id, shift_date, scheduled_start, scheduled_end, status)
       VALUES ($1, $2, $3, $4, $5, 'scheduled')
       RETURNING *`,
      [agentId, req.params.businessId, shiftDate, scheduledStart, scheduledEnd]
    );

    logger.info('Shift created', { agentId, shiftDate });

    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    logger.error('createShift error', { error: err.message });
    sendError(res, 500, 'Failed to create shift');
  }
}

// A per-agent row lock serializes all shift punches, including those on
// different dates. Shift, availability, and availability history commit
// together. Completed punches are never overwritten by a retry.
async function shiftAction(req, res, name, action) {
  try {
    const agent = await loadAuthorizedAgent(req);
    if (!agent) return sendError(res, 403, 'Access denied');
    const result = await withTransaction(db, async (client) => {
      const { rows } = await client.query(
        `SELECT sa.id, sa.is_available,
          (CURRENT_TIMESTAMP AT TIME ZONE COALESCE(tz.name, 'UTC'))::date AS local_date
         FROM support_agents sa
         JOIN businesses b ON b.id = sa.business_id
         LEFT JOIN pg_timezone_names tz ON tz.name = b.timezone
         WHERE sa.id = $1 AND sa.business_id = $2 FOR UPDATE OF sa`,
        [agent.id, agent.business_id],
      );
      if (!rows.length) return { error: 'Agent not found', code: 404 };
      const locked = rows[0];
      const active = await client.query(
        `SELECT * FROM agent_shifts WHERE agent_id = $1 AND business_id = $2
          AND actual_clock_in IS NOT NULL AND actual_clock_out IS NULL
          ORDER BY actual_clock_in DESC, id DESC FOR UPDATE`,
        [agent.id, agent.business_id],
      );
      if (active.rows.length > 1) {
        // Existing inconsistent historical data must be reconciled by a
        // manager; do not invent clock-out times or silently erase shifts.
        return { error: 'Multiple active shifts require correction', code: 409 };
      }
      return action(client, agent, locked, active.rows[0]);
    }, name);
    if (result.error) return sendError(res, result.code || 400, result.error);
    return res.json({ success: true, data: result.shift });
  } catch (err) {
    logger.error(name + ' error', { error: err.message });
    return sendError(res, 500, 'Failed to update shift');
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hasOpenBreak = (shift) => Boolean(shift?.break_start && !shift.break_end);

async function setPunchAvailability(client, agent, available, status, reason) {
  await client.query(
    'UPDATE support_agents SET is_available = $2 WHERE id = $1',
    [agent.id, available],
  );
  await client.query(
    'INSERT INTO agent_availability_log (agent_id, status, reason) VALUES ($1, $2, $3)',
    [agent.id, status, reason],
  );
}

async function clockIn(req, res) {
  return shiftAction(req, res, 'clockIn', async (client, agent, locked, active) => {
    const requestedShift = req.body?.shiftId;
    if (requestedShift && !UUID.test(requestedShift)) return { error: 'Invalid shift ID' };
    if (active) {
      if (requestedShift && requestedShift !== active.id) return { error: 'An active shift already exists', code: 409 };
      const available = !hasOpenBreak(active);
      if (locked.is_available !== available) {
        await setPunchAvailability(client, agent, available, available ? 'available' : 'break', 'Clock-in recovery');
      }
      return { shift: active };
    }
    // Only use an unstarted scheduled shift; a finished shift never blocks
    // a legitimate split shift later on the same local calendar date.
    const { rows } = await client.query(
      `SELECT id FROM agent_shifts WHERE agent_id = $1 AND business_id = $2
        AND shift_date = $3 AND actual_clock_in IS NULL AND status = 'scheduled'
        AND ($4::uuid IS NULL OR id = $4::uuid)
        ORDER BY scheduled_start NULLS LAST, id LIMIT 2 FOR UPDATE`,
      [agent.id, agent.business_id, locked.local_date, requestedShift || null],
    );
    if (requestedShift && !rows.length) return { error: 'Selected scheduled shift is unavailable', code: 409 };
    if (rows.length > 1) return { error: 'Select a scheduled shift', code: 409 };
    const shift = rows.length
      ? await client.query(
        `UPDATE agent_shifts SET actual_clock_in = statement_timestamp()::timestamp, status = 'clocked_in',
          updated_at = statement_timestamp()::timestamp WHERE id = $1 RETURNING *`, [rows[0].id])
      : await client.query(
        `INSERT INTO agent_shifts (agent_id, business_id, shift_date, status, actual_clock_in)
          VALUES ($1, $2, $3, 'clocked_in', statement_timestamp()::timestamp) RETURNING *`,
        [agent.id, agent.business_id, locked.local_date]);
    await setPunchAvailability(client, agent, true, 'available', 'Clocked in');
    return { shift: shift.rows[0] };
  });
}

async function clockOut(req, res) {
  const shiftId = req.body?.shiftId;
  if (!UUID.test(shiftId || '')) return sendValidationError(res, { shiftId: 'Valid shift ID required' });
  return shiftAction(req, res, 'clockOut', async (client, agent, _locked, active) => {
    if (!active || active.id !== shiftId) {
      // A lost-response replay returns the completed punch without changing
      // its timestamps or adding another availability event.
      const { rows } = await client.query(
        `SELECT * FROM agent_shifts WHERE agent_id = $1 AND business_id = $2
          AND id = $3 AND actual_clock_out IS NOT NULL LIMIT 1`,
        [agent.id, agent.business_id, shiftId],
      );
      return rows.length ? { shift: rows[0] } : { error: 'No active shift found' };
    }
    const result = await client.query(
      `UPDATE agent_shifts
         SET actual_clock_out = statement_timestamp()::timestamp, status = 'clocked_out',
             break_end = CASE WHEN break_start IS NOT NULL AND break_end IS NULL
                              THEN statement_timestamp()::timestamp ELSE break_end END,
             total_break_minutes = COALESCE(total_break_minutes, 0) +
               CASE WHEN break_start IS NOT NULL AND break_end IS NULL
                    THEN GREATEST(0, ROUND(EXTRACT(EPOCH FROM statement_timestamp()::timestamp - break_start) / 60)::int)
                    ELSE 0 END,
             total_worked_minutes = GREATEST(0,
               ROUND(EXTRACT(EPOCH FROM statement_timestamp()::timestamp - actual_clock_in) / 60)::int
               - COALESCE(total_break_minutes, 0)
               - CASE WHEN break_start IS NOT NULL AND break_end IS NULL
                      THEN GREATEST(0, ROUND(EXTRACT(EPOCH FROM statement_timestamp()::timestamp - break_start) / 60)::int)
                      ELSE 0 END),
             updated_at = statement_timestamp()::timestamp
       WHERE id = $1 AND actual_clock_out IS NULL RETURNING *`,
      [active.id],
    );
    await setPunchAvailability(client, agent, false, 'offline', 'Clocked out');
    return { shift: result.rows[0] };
  });
}

async function startBreak(req, res) {
  return shiftAction(req, res, 'startBreak', async (client, agent, _locked, active) => {
    if (!active) return { error: 'No active shift' };
    if (hasOpenBreak(active)) return { shift: active };
    // The last interval is represented by break_start/end; the completed
    // duration accumulates, and each new interval clears its old end.
    const { rows } = await client.query(
      `UPDATE agent_shifts SET break_start = statement_timestamp()::timestamp, break_end = NULL, break_id = gen_random_uuid(),
          status = 'on_break', updated_at = statement_timestamp()::timestamp WHERE id = $1 RETURNING *`,
      [active.id],
    );
    await setPunchAvailability(client, agent, false, 'break', req.body?.reason || 'Break');
    return { shift: rows[0] };
  });
}

async function endBreak(req, res) {
  const { shiftId, breakId } = req.body || {};
  if (!UUID.test(shiftId || '') || !UUID.test(breakId || '')) return sendValidationError(res, { shiftId: 'Valid shift ID required', breakId: 'Valid break ID required' });
  return shiftAction(req, res, 'endBreak', async (client, agent, _locked, active) => {
    if (active?.id !== shiftId || active?.break_id !== breakId) {
      const completed = await client.query(
        `SELECT c.result_ciphertext FROM support_shift_break_completions c JOIN agent_shifts s ON s.id=c.shift_id
          WHERE c.break_id=$1 AND s.id=$2 AND s.agent_id=$3 AND s.business_id=$4`, [breakId, shiftId, agent.id, agent.business_id]);
      return completed.rows.length ? { shift: JSON.parse(decrypt(completed.rows[0].result_ciphertext, breakReplayContext(breakId))) } : { error: 'Break no longer active', code: 409 };
    }
    if (!active?.break_start) return { error: 'No active break' };
    if (active.break_end) return { shift: active };
    const { rows } = await client.query(
      `UPDATE agent_shifts SET break_end = statement_timestamp()::timestamp,
          total_break_minutes = COALESCE(total_break_minutes, 0)
            + GREATEST(0, ROUND(EXTRACT(EPOCH FROM statement_timestamp()::timestamp - break_start) / 60)::int),
          status = 'clocked_in', updated_at = statement_timestamp()::timestamp
        WHERE id = $1 AND break_end IS NULL RETURNING *`,
      [active.id],
    );
    await client.query(
      'INSERT INTO support_shift_break_completions (break_id, shift_id, result_ciphertext) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
      [breakId, shiftId, encrypt(JSON.stringify(rows[0]), breakReplayContext(breakId))]);
    await setPunchAvailability(client, agent, true, 'available', 'Break ended');
    return { shift: rows[0] };
  });
}

// Get shift template for recurring schedules
async function getShiftTemplate(req, res) {
  try {
    const { agentId } = req.params;

    const agent = await loadAuthorizedAgent(req);
    if (!agent) return sendError(res, 404, 'Agent not found');

    const result = await query(
      'SELECT * FROM shift_templates WHERE agent_id = $1 AND business_id = $2 ORDER BY day_of_week',
      [agentId, req.params.businessId]
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    logger.error('getShiftTemplate error', { error: err.message });
    sendError(res, 500, 'Failed to get shift template');
  }
}

// Set shift template (recurring schedule)
async function setShiftTemplate(req, res) {
  try {
    const { agentId } = req.params;
    const { businessId, dayOfWeek, startTime, endTime } = req.body;

    if (dayOfWeek === undefined || !startTime || !endTime) {
      return sendValidationError(res, {
        dayOfWeek: 'Required',
        startTime: 'Required',
        endTime: 'Required'
      });
    }

    if (dayOfWeek < 0 || dayOfWeek > 6) {
      return sendValidationError(res, { dayOfWeek: 'Must be 0-6' });
    }

    if (!businessId || String(businessId) !== String(req.params.businessId)) {
      return sendValidationError(res, { businessId: 'Must match the route business' });
    }

    const agent = await loadAuthorizedAgent(req, { manage: true });
    if (!agent) return sendError(res, 403, 'Access denied');

    const result = await query(
      `INSERT INTO shift_templates
       (business_id, agent_id, day_of_week, start_time, end_time)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (business_id, agent_id, day_of_week) DO UPDATE SET
        start_time = $4, end_time = $5, updated_at = NOW()
       RETURNING *`,
      [businessId, agentId, dayOfWeek, startTime, endTime]
    );

    logger.info('Shift template updated', { agentId, dayOfWeek });

    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    logger.error('setShiftTemplate error', { error: err.message });
    sendError(res, 500, 'Failed to set shift template');
  }
}

module.exports = {
  getAgentShifts,
  createShift,
  clockIn,
  clockOut,
  startBreak,
  endBreak,
  getShiftTemplate,
  setShiftTemplate
};

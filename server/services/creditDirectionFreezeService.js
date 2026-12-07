'use strict';

/**
 * Partial kill switches for OxSteed Credit (#76, D-1474).
 *
 * The operator freeze (oxsteed_credit_rail_freezes) stops ALL new money
 * initiation. Operators also need to stop one direction while the other
 * keeps working, e.g. pause new loads during a card-testing wave while
 * people can still cash out what they already hold:
 *
 *   money_in  card / bank top-ups (OxSteed Credit and Restaurant Credit,
 *             self-service and business-funded) and manual Restaurant
 *             Credit load requests
 *   cash_out  helper cash-outs and customer money-out
 *
 * Same contract as the rail freeze: freezing is one super admin with a
 * reason; unfreezing needs a fresh step-up (controller). One open freeze
 * per direction (partial unique index), audited in
 * oxsteed_credit_audit_events. Unknown state fails closed. In-flight
 * completions (webhooks, settlement) are never blocked.
 */

const pool = require('../db');
const AppError = require('../utils/appError');
const { withTransaction } = require('../utils/transaction');

const DIRECTIONS = Object.freeze(['money_in', 'cash_out']);
const CODES = Object.freeze({ money_in: 'credit_money_in_paused', cash_out: 'credit_cash_out_paused' });
const MESSAGES = Object.freeze({
  money_in: 'Adding money is paused for a moment. Please try again later.',
  cash_out: 'Cash-out is paused for a moment. Please try again later.',
});

function requireDirection(direction) {
  if (!DIRECTIONS.includes(direction)) throw new AppError('Unknown direction.', 400, 'credit_direction_invalid');
  return direction;
}

function format(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    direction: row.direction,
    reason: row.reason,
    frozenBy: row.frozen_by || null,
    frozenAt: row.frozen_at,
    clearedAt: row.cleared_at || null,
    clearedBy: row.cleared_by || null,
    clearReason: row.clear_reason || null,
  };
}

async function getDirectionFreezes(client = pool) {
  const { rows } = await client.query(
    `SELECT * FROM oxsteed_credit_direction_freezes WHERE cleared_at IS NULL ORDER BY frozen_at DESC`,
  );
  const open = new Map((rows || []).map((r) => [r.direction, format(r)]));
  return DIRECTIONS.map((direction) => ({ direction, frozen: open.has(direction), freeze: open.get(direction) || null }));
}

/** Throws 503 when the direction is paused (or its state is unreadable). */
async function assertDirectionOpen(client, direction) {
  requireDirection(direction);
  let rows;
  try {
    ({ rows } = await (client || pool).query(
      'SELECT id FROM oxsteed_credit_direction_freezes WHERE direction = $1 AND cleared_at IS NULL LIMIT 1',
      [direction],
    ));
  } catch (err) {
    throw new AppError(MESSAGES[direction], 503, CODES[direction]);
  }
  if (rows && rows[0]) throw new AppError(MESSAGES[direction], 503, CODES[direction]);
}

async function audit(client, { actionType, actorUserId, reason, requestIp, before, after }) {
  await client.query(
    `INSERT INTO oxsteed_credit_audit_events
       (action_type, actor_user_id, resource_type, resource_id, reason, request_ip, before_state, after_state, metadata)
     VALUES ($1, $2, 'credit_rail', 'oxsteed_credit_direction_freeze', $3, $4, $5::jsonb, $6::jsonb, '{"operatorFreeze":true}'::jsonb)`,
    [actionType, actorUserId || null, reason, requestIp || null, JSON.stringify(before || {}), JSON.stringify(after || {})],
  );
}

function cleanReason(reason) {
  const text = String(reason || '').trim();
  if (text.length < 3) throw new AppError('A reason is required.', 400, 'credit_direction_reason_required');
  return text.slice(0, 1000);
}

async function freezeDirection({ direction, reason, actorUserId, requestIp = null }) {
  requireDirection(direction);
  const why = cleanReason(reason);
  if (!actorUserId) throw new AppError('An identified administrator is required.', 403, 'credit_direction_actor_required');
  return withTransaction(pool, async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('oxsteed-credit-direction-freeze:' || $1))`, [direction]);
    const { rows: open } = await client.query(
      'SELECT * FROM oxsteed_credit_direction_freezes WHERE direction = $1 AND cleared_at IS NULL LIMIT 1',
      [direction],
    );
    if (open[0]) return { freeze: format(open[0]), engaged: false, replayed: true };
    const { rows } = await client.query(
      `INSERT INTO oxsteed_credit_direction_freezes (direction, reason, frozen_by) VALUES ($1, $2, $3) RETURNING *`,
      [direction, why, actorUserId],
    );
    await audit(client, {
      actionType: `credit.rail.${direction}.frozen`, actorUserId, reason: why, requestIp,
      before: { frozen: false, direction }, after: { frozen: true, direction, freezeId: String(rows[0].id) },
    });
    return { freeze: format(rows[0]), engaged: true, replayed: false };
  }, 'credit_direction_freeze');
}

async function unfreezeDirection({ direction, reason, actorUserId, requestIp = null }) {
  requireDirection(direction);
  const why = cleanReason(reason);
  if (!actorUserId) throw new AppError('An identified administrator is required.', 403, 'credit_direction_actor_required');
  return withTransaction(pool, async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('oxsteed-credit-direction-freeze:' || $1))`, [direction]);
    const { rows } = await client.query(
      `UPDATE oxsteed_credit_direction_freezes
          SET cleared_at = NOW(), cleared_by = $2, clear_reason = $3
        WHERE direction = $1 AND cleared_at IS NULL
        RETURNING *`,
      [direction, actorUserId, why],
    );
    if (!rows[0]) return { freeze: null, cleared: false, replayed: true };
    await audit(client, {
      actionType: `credit.rail.${direction}.unfrozen`, actorUserId, reason: why, requestIp,
      before: { frozen: true, direction, freezeId: String(rows[0].id) }, after: { frozen: false, direction },
    });
    return { freeze: format(rows[0]), cleared: true, replayed: false };
  }, 'credit_direction_unfreeze');
}

module.exports = {
  DIRECTIONS,
  CODES,
  getDirectionFreezes,
  assertDirectionOpen,
  freezeDirection,
  unfreezeDirection,
};

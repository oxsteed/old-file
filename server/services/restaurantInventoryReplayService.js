'use strict';

// Durable, append-only operation replay records for inventory writes
// whose entity row is mutable (lot quarantine/release, supplier and area
// upserts). The entity row's own client_operation_id is overwritten by
// the next action, so it can never prove an earlier operation; this
// record is written once, in the action's transaction, and a retry of
// the original operation replays the recorded response even after later
// actions moved the entity on. A different payload under the same
// operation id is a conflict, never a silent replay.

const { AppError } = require('../middleware/errorHandler');

async function findOperationReplay(client, { restaurantId, clientOperationId, entityType = null }) {
  if (!clientOperationId) return null;
  const { rows: [record] } = await client.query(
    `SELECT * FROM restaurant_inventory_operation_replays
      WHERE restaurant_id = $1 AND client_operation_id = $2
        AND ($3::text IS NULL OR entity_type = $3)`,
    [restaurantId, clientOperationId, entityType]
  );
  return record || null;
}

// Returns the recorded response (with replayed: true) when this exact
// operation already landed, null when it has not, and throws a 409 when
// the operation id was used for a different operation or payload.
// assertLocation, when supplied, runs against the recorded location
// before the response is handed back: a replay never bypasses the
// store-scope check the original write passed.
async function replayOperation(client, {
  restaurantId, clientOperationId, operationType, payloadHash, entityType = null, assertLocation = null,
}) {
  const record = await findOperationReplay(client, { restaurantId, clientOperationId, entityType });
  if (!record) return null;
  // Location first: a caller without store access gets 403, never a
  // conflict oracle about another store's recorded operation.
  if (assertLocation) await assertLocation(record.location_id);
  if (record.operation_type !== operationType || record.payload_hash !== payloadHash) {
    throw new AppError(
      'Retry payload does not match the recorded operation',
      409, 'idempotency_conflict'
    );
  }
  return { ...record.response, replayed: true };
}

async function recordOperationReplay(client, {
  restaurantId, clientOperationId, operationType, payloadHash,
  entityType, entityId = null, locationId = null, actorUserId = null, response,
}) {
  if (!clientOperationId) return null;
  const { rows: [record] } = await client.query(
    `INSERT INTO restaurant_inventory_operation_replays
       (restaurant_id, client_operation_id, operation_type, payload_hash,
        entity_type, entity_id, location_id, actor_user_id, response)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
     RETURNING *`,
    [
      restaurantId, clientOperationId, operationType, payloadHash,
      entityType, entityId, locationId, actorUserId,
      JSON.stringify(response),
    ]
  );
  return record;
}

module.exports = { findOperationReplay, replayOperation, recordOperationReplay };

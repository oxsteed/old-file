'use strict';

// PostgreSQL BIGINT references must remain exact through authorization and write.
// undefined means invalid; null means an absent/cleared optional reference.
function exactPrimaryKey(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return undefined;
  if (!['number', 'string'].includes(typeof value)) return undefined;
  const decimal = String(value).trim();
  if (!/^[+-]?\d+$/.test(decimal)) return undefined;
  const id = BigInt(decimal);
  if (id < -9223372036854775808n || id > 9223372036854775807n) return undefined;
  return id.toString();
}

function exactReferenceId(value) {
  const id=exactPrimaryKey(value);
  return id==='0'?null:id;
}

async function ownedLifeReferences(queryable, userId, vehicle, home) {
  const vehicleId = exactReferenceId(vehicle);
  const homeId = exactReferenceId(home);
  for (const [id, table, label] of [[vehicleId, 'user_vehicles', 'vehicle'], [homeId, 'user_homes', 'home']]) {
    if (id === undefined) return { error: label + '_not_found' };
    if (id === null) continue;
    const { rows } = await queryable.query(
      `SELECT 1 FROM ${table} WHERE id = $1 AND user_id = $2 LIMIT 1`, [id, userId],
    );
    if (!rows.length) return { error: label + '_not_found' };
  }
  return { vehicleId, homeId };
}

module.exports = { exactPrimaryKey, exactReferenceId, ownedLifeReferences };

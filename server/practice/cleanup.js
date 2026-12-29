'use strict';

const { validatePracticeMigrationTarget, verifyPracticeMigrationIdentity } = require('./runtime');
const { withPracticeWorld, normalizeWorldId } = require('./worldScope');

function quoteIdentifier(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function qualifiedName(row) {
  return `${quoteIdentifier(row.schema_name)}.${quoteIdentifier(row.relation_name)}`;
}

async function deletePracticeWorldRows(client, worldId, { env = process.env } = {}) {
  validatePracticeMigrationTarget(env);
  await verifyPracticeMigrationIdentity(client, env);
  if (!normalizeWorldId(worldId)) throw new Error('A valid retired practice world ID is required');
  const { rows: retired } = await client.query("SELECT practice_world_id FROM practice_worlds WHERE practice_world_id = $1 AND status = 'deleted'", [worldId]);
  if (retired.length !== 1) throw new Error('Practice purge can only remove a previously retired world');
  const { rows: tableRows } = await client.query(
    `SELECT c.oid::text AS relation_oid, n.nspname AS schema_name,
            c.relname AS relation_name
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'practice_world_id' AND NOT a.attisdropped
      WHERE c.relkind IN ('r', 'p')
        AND c.relname <> '_migrations'
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
      ORDER BY n.nspname, c.relname`,
  );

  const { rows: disabledRows } = await client.query(
    `SELECT t.tgname, c.relname, n.nspname
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE t.tgrelid = ANY($1::oid[]) AND t.tgenabled = 'D'
      LIMIT 1`,
    [tableRows.map((table) => table.relation_oid)],
  );
  if (disabledRows.length) {
    const error = new Error('Practice world purge found a trigger disabled before cleanup');
    error.code = 'PRACTICE_PURGE_TRIGGER_STATE';
    throw error;
  }

  const { rows: enabledTriggerRows } = await client.query(
    `SELECT t.tgname, t.tgenabled, c.oid::text AS relation_oid,
            n.nspname AS schema_name, c.relname AS relation_name
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE t.tgrelid = ANY($1::oid[]) AND t.tgenabled IN ('A', 'R')
        AND NOT t.tgisinternal
      ORDER BY n.nspname, c.relname, t.tgname`,
    [tableRows.map((table) => table.relation_oid)],
  );

  // Practice Credit journals stay append-only while a world exists. Once a
  // world is retired for reset, expiry, or account erasure, privacy cleanup
  // deletes that world's rows as one transaction. The dedicated practice
  // migration role is a superuser so it can disable FK and append-only
  // triggers transactionally; the practice app role cannot do either.
  for (const table of tableRows) {
    await client.query(`ALTER TABLE ${qualifiedName(table)} DISABLE TRIGGER ALL`);
  }
  let rowCount = 0;
  for (const table of tableRows) {
    const result = await client.query(
      `DELETE FROM ${qualifiedName(table)} WHERE practice_world_id = $1`,
      [worldId],
    );
    rowCount += Number(result.rowCount || 0);
  }
  for (const table of tableRows) {
    await client.query(`ALTER TABLE ${qualifiedName(table)} ENABLE TRIGGER ALL`);
  }
  for (const trigger of enabledTriggerRows) {
    const mode = trigger.tgenabled === 'A' ? 'ALWAYS' : trigger.tgenabled === 'R' ? 'REPLICA' : null;
    await client.query(
      `ALTER TABLE ${qualifiedName(trigger)} ENABLE ${mode ? `${mode} ` : ''}TRIGGER ${quoteIdentifier(trigger.tgname)}`,
    );
  }
  return { rowCount };
}

async function purgeOnePracticeWorld(client, worldId, { env } = {}) {
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('app.practice_world_id', '', true)");
    await client.query("SELECT set_config('app.practice_system', 'on', true)");
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [worldId]);
    const { rows: worldRows } = await client.query(
      `UPDATE practice_worlds
          SET status = 'deleted', deleted_at = COALESCE(deleted_at, NOW()),
              retired_at = COALESCE(retired_at, NOW())
        WHERE practice_world_id = $1
          AND (status = 'retired' OR (status = 'active' AND last_used_at < NOW() - interval '60 days'))
        RETURNING practice_world_id`,
      [worldId],
    );
    if (!worldRows[0]) {
      await client.query('ROLLBACK');
      return { deleted: false, rowCount: 0, uploadCount: 0 };
    }

    // Uploads are world-prefixed at write time. Remove them before deleting
    // the world rows so a storage outage rolls this transaction back and the
    // next maintenance pass can retry against the still-retired world.
    const storage = require('../utils/storage');
    const uploadPrefix = `practice-worlds/${worldId}`;
    let uploadPasses = 0;
    let uploadCount = 0;
    while (uploadPasses < 1000) {
      const objects = await withPracticeWorld(worldId, () =>
        storage.listObjectsByPrefix(uploadPrefix, { limit: 5000 }));
      if (!objects.length) break;
      for (const object of objects) {
        await withPracticeWorld(worldId, () => storage.deleteFile(object.key));
        uploadCount += 1;
      }
      uploadPasses += 1;
    }
    if (uploadPasses >= 1000) throw new Error('Practice world upload purge exceeded its safety pass limit');

    const { rowCount } = await deletePracticeWorldRows(client, worldId, { env });
    await client.query('COMMIT');
    return { deleted: true, rowCount, uploadCount };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

async function purgeRetiredPracticeWorlds(pool, { env = process.env, limit = 10 } = {}) {
  validatePracticeMigrationTarget(env);
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('Practice cleanup requires a migration-role database pool');
  const client = await pool.connect();
  try {
    await verifyPracticeMigrationIdentity(client, env);
    await client.query("SELECT set_config('app.practice_system', 'on', false)");
    const { rows } = await client.query(
      `SELECT practice_world_id
         FROM practice_worlds
        WHERE status = 'retired'
           OR (status = 'active' AND last_used_at < NOW() - interval '60 days')
        ORDER BY COALESCE(retired_at, last_used_at), practice_world_id
        LIMIT $1`,
      [Math.max(1, Math.min(Number(limit) || 10, 100))],
    );
    const results = [];
    for (const row of rows) {
      results.push({ worldId: row.practice_world_id, ...(await purgeOnePracticeWorld(client, row.practice_world_id, { env })) });
    }
    return { examined: rows.length, results };
  } finally {
    await client.query("SELECT set_config('app.practice_system', 'off', false)").catch(() => {});
    client.release();
  }
}

module.exports = { deletePracticeWorldRows, purgeRetiredPracticeWorlds };

'use strict';

const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');
const incidentStore = require('../services/incidentStore');
const pgliteModule = process.env.PGLITE_MODULE;
const maybeDb = pgliteModule ? test : test.skip;

beforeEach(() => resetMocks());

maybeDb('native-compatible SQL resolves only exact canonical/validated aliases after ordinary recovery proof', async () => {
  const { PGlite } = await import(pgliteModule);
  const db = new PGlite();
  const migration = name => fs.readFileSync(path.join(__dirname, '../migrations', name), 'utf8');
  try {
    await db.exec('CREATE TABLE users(id uuid PRIMARY KEY)');
    await db.exec(migration('206_incident_log.sql'));
    await db.exec(migration('412_durable_incident_alerts.sql'));
    await db.exec(migration('413_incident_notification_cooldown.sql'));
    await db.exec(migration('713_incident_investigation_trail.sql'));
    await db.exec(`ALTER TABLE incident_log ADD COLUMN commander_id uuid,
      ADD COLUMN verified_by uuid, ADD COLUMN verified_at timestamptz,
      ADD COLUMN notification_claimed_at timestamptz, ADD COLUMN dispatch_lease_token uuid,
      ADD COLUMN dispatch_lease_until timestamptz`);
    const canonicalId = '9007199254740993'; // IDs never pass through Number or JSON numeric conversion.
    const aliasId = '9007199254740994';
    const marker = (id, canonical = canonicalId, key = 'worker:failed') => ({
      version: 1, originalDedupeKey: key, canonicalIncidentId: canonical, aliasIncidentId: id,
    });
    const aliasKey = id => 'integrity-duplicate:' + id;
    const insert = async (id, key, details, { type = 'worker', resolved = false } = {}) =>
      db.query(`INSERT INTO incident_log(id,type,severity,message,details,dedupe_key,occurrence_count,
        notification_count,resolved_at) VALUES($1,$2,'warning','fixture',$3::jsonb,$4,5,7,
        CASE WHEN $5::boolean THEN NOW() ELSE NULL END)`, [id, type, JSON.stringify(details), key, resolved]);
    await insert(canonicalId, 'worker:failed', { source: 'canonical' });
    await insert(aliasId, aliasKey(aliasId), { important: 'preserve', integrityDuplicate: marker(aliasId) });
    // Canonical already closed manually is still provenance for a later real
    // recovery by the ORIGINAL key (not the alias).
    await insert('40', 'already:closed', {}, { resolved: true });
    await insert('41', aliasKey('41'), { integrityDuplicate: marker('41', '40', 'already:closed') });
    // Malformed and transplanted markers never authorize closure.
    await insert('10', 'unrelated:key', { integrityDuplicate: marker('10') });
    await insert('11', aliasKey('11'), { integrityDuplicate: marker('10') });
    await insert('12', aliasKey('12'), { integrityDuplicate: { ...marker('12'), extra: true } });
    await insert('13', aliasKey('13'), { integrityDuplicate: marker('13', 'not-a-bigint') });
    await insert('14', aliasKey('14'), { integrityDuplicate: marker('14') }, { type: 'different' });
    await insert('15', aliasKey('15'), { integrityDuplicate: marker('15', canonicalId, 'wrong:key') });
    await insert('16', 'integrity-duplicate:17', { integrityDuplicate: marker('16') });
    await insert('18', aliasKey('18'), { integrityDuplicate: { ...marker('18'), version: '1' } });
    await insert('19', aliasKey('19'), { integrityDuplicate: { ...marker('19'), canonicalIncidentId: Number(canonicalId) } });
    await insert('20', 'other:worker', { source: 'other' });
    await db.query("INSERT INTO incident_notes(incident_id,note) VALUES($1,'fixture note')", [aliasId]);
    mockQuery.mockImplementation((sql, values) => db.query(sql, values));

    expect(await incidentStore.resolveOpenIncidentsByDedupeKeys(['worker:failed'], '')).toEqual([]);
    expect(await incidentStore.resolveOpenIncidentsByDedupeKeys([aliasKey(aliasId)], 'Recovery proven')).toEqual([]);
    expect(mockQuery).not.toHaveBeenCalled();
    const resolved = await incidentStore.resolveOpenIncidentsByDedupeKeys(
      ['worker:failed', aliasKey('11')], 'Recovery proven',
    );
    expect(resolved.map(row => String(row.id)).sort()).toEqual([canonicalId, aliasId].sort());
    expect(resolved.every(row => row.details && row.occurrence_count === 5 && row.notification_count === 7)).toBe(true);
    const stillOpen = await db.query("SELECT id::text AS id FROM incident_log WHERE resolved_at IS NULL ORDER BY id");
    expect(stillOpen.rows.map(row => row.id)).toEqual(['10','11','12','13','14','15','16','18','19','20','41']);
    const evidence = await db.query('SELECT details,resolution_notes FROM incident_log WHERE id=$1', [aliasId]);
    expect(evidence.rows[0]).toEqual({
      details: { important: 'preserve', integrityDuplicate: marker(aliasId) }, resolution_notes: 'Recovery proven',
    });
    const notes = await db.query('SELECT note FROM incident_notes WHERE incident_id=$1', [aliasId]);
    expect(notes.rows).toEqual([{ note: 'fixture note' }]);
    const closedCanonicalAlias = await incidentStore.resolveOpenIncidentsByDedupeKeys(['already:closed'], 'Confirmed recovered');
    expect(closedCanonicalAlias.map(row => String(row.id))).toEqual(['41']);
    expect(await incidentStore.resolveOpenIncidentsByDedupeKeys(['wrong:key'], 'Confirmed recovered')).toEqual([]);
  } finally {
    await db.close();
  }
});

'use strict';

const { mockQuery, resetMocks } = require('./setup');
const incidentStore = require('../services/incidentStore');

beforeEach(() => resetMocks());

describe('incidentStore', () => {
  test('creates stable keys and respects an explicit dedupe key', () => {
    expect(incidentStore.incidentDedupeKey('HIGH_ERROR_RATE', 'critical')).toHaveLength(64);
    expect(incidentStore.incidentDedupeKey('HIGH_ERROR_RATE', 'critical'))
      .toBe(incidentStore.incidentDedupeKey('HIGH_ERROR_RATE', 'critical'));
    expect(incidentStore.incidentDedupeKey('x', 'warning', '  alert-key  ')).toBe('alert-key');
  });

  test('upserts an open incident instead of creating duplicate alert rows', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 7, occurrence_count: 2 }] })
      .mockResolvedValueOnce({ rows: [{ id: 7, notification_count: 1 }] });

    const result = await incidentStore.recordIncident({
      type: 'HIGH_ERROR_RATE',
      severity: 'critical',
      message: 'Error rate is high',
      details: { total: 10 },
      dedupeKey: 'HIGH_ERROR_RATE',
    });

    expect(result).toEqual({
      persisted: true,
      incident: { id: 7, occurrence_count: 2 },
      notificationClaimed: true,
    });
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('ON CONFLICT (dedupe_key)'),
      expect.arrayContaining(['HIGH_ERROR_RATE', 'critical', 'Error rate is high', JSON.stringify({ total: 10 }), 'HIGH_ERROR_RATE'])
    );
  });

  test('suppresses a notification when another replica already claimed the window', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 7, occurrence_count: 3 }] })
      .mockResolvedValueOnce({ rows: [] });

    const result = await incidentStore.recordIncident({
      type: 'HIGH_ERROR_RATE',
      severity: 'critical',
      message: 'Error rate is still high',
      dedupeKey: 'HIGH_ERROR_RATE',
    });

    expect(result.notificationClaimed).toBe(false);
    expect(mockQuery.mock.calls[1][0]).toContain('last_notified_at');
    expect(mockQuery.mock.calls[1][1]).toEqual([7, incidentStore.DEFAULT_NOTIFICATION_COOLDOWN_MINUTES]);
  });

  test('item 22: a warning is persisted but never claims a notification window', async () => {
    // Warnings have no operator dispatch leg (email/Slack return early
    // for non-critical), so claiming a window just pushes the lease +5
    // minutes forever. The row is durable; it simply never enters the
    // dispatch queue.
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9, occurrence_count: 1 }] });

    const result = await incidentStore.recordIncident({
      type: 'SLOW_QUERY',
      severity: 'warning',
      message: 'Query is slow',
      dedupeKey: 'SLOW_QUERY',
    });

    expect(result).toEqual({
      persisted: true,
      incident: { id: 9, occurrence_count: 1 },
      notificationClaimed: false,
    });
    // No claim UPDATE ran at all: the upsert is the only query.
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][0]).toContain('ON CONFLICT (dedupe_key)');
  });

  test('item 22: a high-severity incident still claims a window', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 8, occurrence_count: 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: 8, notification_count: 0 }] });

    const result = await incidentStore.recordIncident({
      type: 'SOME_HIGH_RISK',
      severity: 'high',
      message: 'High risk event',
      dedupeKey: 'SOME_HIGH_RISK',
    });

    expect(result.notificationClaimed).toBe(true);
  });

  test('caps durable incident list queries', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await incidentStore.listIncidents({ hours: 9999, limit: 9999 });

    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('FROM incident_log'), [720, 500]);
  });

  test('G18-B1: includeUnresolved keeps old unresolved incidents past the window', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 3, resolved_at: null }] });

    const rows = await incidentStore.listIncidents({ hours: 24, limit: 200, includeUnresolved: true });

    expect(rows).toHaveLength(1);
    const sql = mockQuery.mock.calls[0][0];
    expect(sql).toContain('OR resolved_at IS NULL');
    // Unresolved first so the LIMIT cannot crowd them out.
    expect(sql).toContain('ORDER BY (resolved_at IS NULL) DESC');
    expect(mockQuery.mock.calls[0][1]).toEqual([24, 200]);
  });

  test('G18-B1: default list stays window-only (other callers unchanged)', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await incidentStore.listIncidents({ hours: 24, limit: 200 });

    expect(mockQuery.mock.calls[0][0]).not.toContain('OR resolved_at IS NULL');
  });

  test('auto-resolves only open incidents for the supplied health keys', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 7, dedupe_key: 'credit-worker:failed', resolved_at: '2026-09-13T12:00:00.000Z' }] });

    await expect(incidentStore.resolveOpenIncidentsByDedupeKeys([
      'credit-worker:failed',
      'credit-worker:failed',
      '',
    ], 'Worker recovered')).resolves.toMatchObject([{ id: 7 }]);
    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('resolved_at IS NULL'), [
      ['credit-worker:failed'],
      'Worker recovered',
    ]);
  });

  test('never writes a reserved integrity alias or caller-supplied marker', async () => {
    const event = { type: 'worker', severity: 'warning', message: 'Worker failed' };
    for (const attempt of [
      { ...event, dedupeKey: '  integrity-duplicate:123  ' },
      { ...event, dedupeKey: 'worker:failed', details: { integrityDuplicate: {} } },
    ]) {
      await expect(incidentStore.recordIncident(attempt)).resolves.toEqual({
        persisted: false, error: 'Reserved incident integrity metadata',
      });
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('ignores direct integrity alias recovery input without hiding normal keys', async () => {
    await expect(incidentStore.resolveOpenIncidentsByDedupeKeys(
      [' integrity-duplicate:123 '], 'Recovery proven',
    )).resolves.toEqual([]);
    expect(mockQuery).not.toHaveBeenCalled();
    mockQuery.mockResolvedValueOnce({ rows: [] });
    await incidentStore.resolveOpenIncidentsByDedupeKeys(
      ['integrity-duplicate:123', 'normal:key', 'normal:key'], 'Recovery proven',
    );
    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('canonicalIncidentId'), [
      ['normal:key'], 'Recovery proven',
    ]);
  });

  test('acknowledges and resolves only open incidents', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 7, acknowledged_by: 'admin-id' }] })
      .mockResolvedValueOnce({ rows: [{ id: 7, resolved_at: '2026-09-11T00:00:00.000Z' }] });

    await expect(incidentStore.acknowledgeIncident(7, 'admin-id')).resolves.toMatchObject({ id: 7 });
    await expect(incidentStore.resolveIncident(7, 'admin-id', 'Fixed')).resolves.toMatchObject({ id: 7 });
    expect(mockQuery.mock.calls[0][0]).toContain('resolved_at IS NULL');
    expect(mockQuery.mock.calls[1][1]).toEqual([7, 'Fixed', 'admin-id']);
  });
});

describe('incident investigation trail', () => {
  test('addIncidentNote persists and listIncidentNotes returns them', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 1, incident_id: 5, author_user_id: 9, note: 'Looking into it', created_at: '2026-10-07' }] })
      .mockResolvedValueOnce({ rows: [{ id: 1, incident_id: 5, author_user_id: 9, note: 'Looking into it', created_at: '2026-10-07', first_name: 'A', last_name: 'B' }] });

    const added = await incidentStore.addIncidentNote(5, 9, 'Looking into it');
    expect(added.persisted).toBe(true);
    expect(added.note.note).toBe('Looking into it');

    const notes = await incidentStore.listIncidentNotes(5);
    expect(notes).toHaveLength(1);
    expect(notes[0].note).toBe('Looking into it');
  });

  test('addIncidentNote rejects empty note', async () => {
    const result = await incidentStore.addIncidentNote(5, 9, '   ');
    expect(result.persisted).toBe(false);
  });

  test('watermark round-trip', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ consumer: 'alerts', watermark: '2026-10-07', updated_at: '2026-10-07' }] })
      .mockResolvedValueOnce({ rows: [{ consumer: 'alerts', watermark: '2026-10-07', updated_at: '2026-10-07' }] });

    expect(await incidentStore.getWatermark('alerts')).toBeNull();
    const set = await incidentStore.setWatermark('alerts', '2026-10-07');
    expect(set.consumer).toBe('alerts');
    expect(await incidentStore.getWatermark('alerts')).toBeTruthy();
  });
});

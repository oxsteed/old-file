'use strict';

const { mockQuery, resetMocks } = require('./setup');
jest.unmock('../utils/transaction');
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue(undefined) }));
const { updateRequestStatusById, createSessionManually } = require('../controllers/adminConsultingController');
function response() { return { status: jest.fn().mockReturnThis(), json: jest.fn() }; }
const requests = () => mockQuery.mock.calls.map(([sql, params]) => [String(sql), params]);
const has = str => requests().some(([sql]) => sql.includes(str));
const admin = { id: 'fixture-admin' };
const scheduled_at = '2026-11-20T10:30:00-05:00';
const meeting_url = 'https://example.invalid/fixture';
function fixture({ status='pending', child=false, conflict=false, insertFailure=false } = {}) {
  mockQuery.mockImplementation(async (query, params) => {
    const sql = String(query);
    if (['BEGIN','COMMIT','ROLLBACK'].includes(sql)) return { rows: [] };
    if (sql.includes('SELECT status, consultant_assigned_id FROM consulting_sessions')) return { rows: [{ status, consultant_assigned_id: 'fixture-consultant-user' }] };
    if (sql.includes('SELECT id FROM consulting_sessions_scheduled')) return { rows: child ? [{ id: 88 }] : [] };
    if (sql.includes('UPDATE consulting_sessions SET')) return { rows: [{ id: 5, status: params[0] }] };
    if (sql.includes('INSERT INTO consulting_sessions\n')) return { rows: [{ id: 5, status: params[11] }] };
    if (sql.includes('INSERT INTO consulting_sessions_scheduled')) {
      if (insertFailure) throw new Error('fixture child write failed');
      return { rows: conflict ? [] : [{ id: 6 }] };
    }
    throw new Error('Unexpected fixture query: '+sql);
  });
}
beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

test.each(['scheduled', 'in_progress', 'completed', 'cancelled', 'archived'])(
  'same-status %s alias cannot overwrite an appointment date',
  async status => {
    fixture({ status });
    const res = response();
    await updateRequestStatusById({ params: { id: '5' }, body: { status, scheduled_at }, user: admin }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'scheduled_at_change_request_only' }));
    expect(has('UPDATE consulting_sessions SET')).toBe(false);
    expect(has('INSERT INTO consulting_sessions_scheduled')).toBe(false);
  }
);

test('moving a contacted request back to scheduled cannot change a canonical child date', async () => {
  fixture({ status: 'contacted', child: true });
  const res = response();
  await updateRequestStatusById({ params: { id: '5' }, body: { status: 'scheduled', scheduled_at }, user: admin }, res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'scheduled_at_change_request_only' }));
  expect(has('FOR UPDATE')).toBe(true);
  expect(has('UPDATE consulting_sessions SET')).toBe(false);
});

test('initial appointment creates canonical UTC slot in the same transaction', async () => {
  fixture();
  const res = response();
  await updateRequestStatusById({ params: { id: '5' }, body: { status: 'scheduled', scheduled_at, meeting_url }, user: admin }, res);
  expect(res.status).not.toHaveBeenCalled();
  const queries = requests();
  expect(queries[0][0]).toBe('BEGIN');
  expect(queries.find(([sql]) => sql.includes('SELECT status, consultant_assigned_id'))[0]).toContain('FOR UPDATE');
  expect(queries.find(([sql]) => sql.includes('UPDATE consulting_sessions SET'))[1]).toContain('2026-11-20T15:30:00.000Z');
  const [mirror, values] = queries.find(([sql]) => sql.includes('INSERT INTO consulting_sessions_scheduled'));
  expect(mirror).toContain("'confirmed', 'UTC'");
  expect(mirror).toContain('ON CONFLICT (session_id) DO NOTHING');
  expect(values).toEqual(['5', '2026-11-20', '15:30:00', 'fixture-consultant-user', meeting_url]);
  expect(queries.at(-1)[0]).toBe('COMMIT');
});

test('concurrent canonical insertion rejects and rolls back the parent, never overwrites', async () => {
  fixture({ conflict: true });
  const res = response();
  await updateRequestStatusById({ params: { id: '5' }, body: { status: 'scheduled', scheduled_at }, user: admin }, res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'scheduled_at_change_request_only' }));
  expect(has('ROLLBACK')).toBe(true);
  expect(has('COMMIT')).toBe(false);
});

test('status-only change remains an allowed update without a date or child write', async () => {
  fixture({ status: 'pending' });
  const res = response();
  await updateRequestStatusById({ params: { id: '5' }, body: { status: 'contacted' }, user: admin }, res);
  expect(res.status).not.toHaveBeenCalled();
  expect(has('UPDATE consulting_sessions SET')).toBe(true);
  expect(has('INSERT INTO consulting_sessions_scheduled')).toBe(false);
  expect(has('COMMIT')).toBe(true);
});

test('manual scheduled creation validates date and creates its child atomically', async () => {
  fixture();
  const res = response();
  await createSessionManually({ body: { email: 'fixture@example.invalid', status: 'scheduled', scheduled_at, meeting_url }, user: admin }, res);
  expect(res.status).toHaveBeenCalledWith(201);
  const queries = requests();
  expect(queries[0][0]).toBe('BEGIN');
  const [mirror, values] = queries.find(([sql]) => sql.includes('INSERT INTO consulting_sessions_scheduled'));
  expect(mirror).toContain("'confirmed', 'UTC'");
  expect(values).toEqual([5, '2026-11-20', '15:30:00', null, meeting_url]);
  expect(queries.at(-1)[0]).toBe('COMMIT');
});

test('manual creation without explicitly scheduled status has no canonical appointment', async () => {
  fixture();
  const res = response();
  await createSessionManually({ body: { email: 'fixture@example.invalid', scheduled_at }, user: admin }, res);
  expect(res.status).toHaveBeenCalledWith(201);
  expect(has('INSERT INTO consulting_sessions_scheduled')).toBe(false);
});

test('manual scheduled creation without date or with invalid date is refused before writes', async () => {
  for (const date of [undefined, 'not-a-date']) {
    const res = response();
    await createSessionManually({ body: { email: 'fixture@example.invalid', status: 'scheduled', scheduled_at: date }, user: admin }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  }
  expect(mockQuery).not.toHaveBeenCalled();
});

test('manual creation cannot create a terminal session without dedicated lifecycle actions', async () => {
  const res = response();
  await createSessionManually({ body: { email: 'fixture@example.invalid', status: 'completed' }, user: admin }, res);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('manual create with failed child insertion rolls back its parent', async () => {
  fixture({ insertFailure: true });
  const res = response();
  await createSessionManually({ body: { email: 'fixture@example.invalid', status: 'scheduled', scheduled_at }, user: admin }, res);
  expect(res.status).toHaveBeenCalledWith(500);
  expect(has('ROLLBACK')).toBe(true);
  expect(has('COMMIT')).toBe(false);
});

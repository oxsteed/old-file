'use strict';

const { mockQuery, resetMocks } = require('./setup');
const cases = require('../controllers/supportCasesController');

const req = {
  params: { caseId: 'case1' },
  user: { id: 7, email: 'synthetic@example.test' },
  body: { content: 'reply', clientMessageId: 'c3a055ca-f1a9-476a-bab8-98489fcf4100' },
  get: () => null,
};
const row = { id: 'case1', status: 'resolved', priority: 'normal', business_id: 3, agent_id: null };
const respond = async (handler, request = req) => {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const next = jest.fn();
  await handler(request, res, next);
  return { res, next };
};
beforeEach(resetMocks);

test('locked closed case rejects a new message without insertion', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rows: [] });
  const { next } = await respond(cases.replyToMyCase);
  expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 409 });
  expect(mockQuery.mock.calls[0][0]).toContain('FOR UPDATE');
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT'))).toBe(false);
});

test('identical delivered reply can replay after resolution, changed content cannot', async () => {
  const message = { id: 'm', content: 'reply', sender_id: 7, sender_email: 'synthetic@example.test', is_from_admin: false };
  mockQuery.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rows: [message] });
  const { res } = await respond(cases.replyToMyCase);
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.json).toHaveBeenCalledWith({ message: { id: 'm', content: 'reply', is_from_admin: false } });
  mockQuery.mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rows: [message] });
  const { next } = await respond(cases.replyToMyCase, { ...req, body: { ...req.body, content: 'changed' } });
  expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 409 });
});

test('delayed reopen cannot erase a new assignment', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ ...row, status: 'in_progress', agent_id: 'a2' }] });
  const { next } = await respond(cases.reopenMyCase);
  expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 409 });
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('resolution retires queue and releases assignments', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ ...row, status: 'open' }] })
    .mockResolvedValueOnce({ rows: [row] }).mockResolvedValue({ rows: [] });
  const { res } = await respond(cases.resolveMyCase);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ case: expect.objectContaining({ status: 'resolved' }) }));
  expect(mockQuery.mock.calls.map(([sql]) => sql).join('\n')).toMatch(/UPDATE support_queue[\s\S]+UPDATE conversation_assignments/);
});

test('reopen delegates the atomic queue/cycle restore to the canonical status transition', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [row] })
    .mockResolvedValueOnce({ rows: [{ ...row, status: 'open' }] });
  const { res } = await respond(cases.reopenMyCase);
  expect(res.json).toHaveBeenCalled();
  expect(mockQuery.mock.calls[1][0]).toContain('resolution_summary = NULL');
  // Actual single-row queue restoration is exercised on migrated PostgreSQL
  // in supportSlaLifecycle.db.test.js. No second noncanonical restore here.
  expect(mockQuery.mock.calls[1][0]).toContain("status = 'open'");
  expect(mockQuery).toHaveBeenCalledTimes(2);
});

test('merged case cannot receive a new reply', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ ...row, status: 'merged' }] }).mockResolvedValueOnce({ rows: [] });
  const { next } = await respond(cases.replyToMyCase);
  expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 409 });
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT'))).toBe(false);
});

test('merged destination is exposed only when the signed-in account independently owns it', async () => {
  const source = { ...row, status: 'merged', merged_into_conversation_id: 'target' };
  mockQuery.mockResolvedValueOnce({ rows: [source] }).mockResolvedValueOnce({ rows: [{ id: 'target' }] })
    .mockResolvedValueOnce({ rows: [] });
  const first = await respond(cases.getMyCase);
  expect(first.res.json.mock.calls[0][0].case.merged_into_case_id).toBe('target');
  expect(mockQuery.mock.calls[1][1]).toEqual(['target', req.user.id]);
  mockQuery.mockResolvedValueOnce({ rows: [source] }).mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [] });
  const second = await respond(cases.getMyCase);
  expect(second.res.json.mock.calls[0][0].case).not.toHaveProperty('merged_into_case_id');
});

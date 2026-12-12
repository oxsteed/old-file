'use strict';
const { mockQuery, resetMocks } = require('./setup');
// A2 (2026-12-12 Group 6): admission is linked-crew/manager scoped;
// effective permissions are stubbed per test.
jest.mock('../services/permissionsService', () => ({ getEffectivePermissions: jest.fn() }));
const { getEffectivePermissions } = require('../services/permissionsService');
const { getOrCreateJobConversation } = require('../controllers/messageController');

const res = () => { const r = {}; r.status = jest.fn(() => r); r.json = jest.fn(() => r); return r; };
beforeEach(resetMocks);

describe('job conversation entry point (P1-136)', () => {
  const job = { id: 'j1', client_id: 'c1', assigned_helper_id: 'h1' };

  test('non-participants are refused', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [job] })
      // G5-14 (271): the helper belongs to no business, so no crew
      // admission is possible.
      .mockResolvedValueOnce({ rows: [] });
    const r = res();
    await getOrCreateJobConversation({ user: { id: 'x' }, params: { jobId: 'j1' } }, r);
    expect(r.status).toHaveBeenCalledWith(403);
  });

  test('jobs without a helper return 409', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ ...job, assigned_helper_id: null }] });
    const r = res();
    await getOrCreateJobConversation({ user: { id: 'c1' }, params: { jobId: 'j1' } }, r);
    expect(r.status).toHaveBeenCalledWith(409);
  });

  test('helper gets the job-keyed conversation between client and helper', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [job] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: 'conv' }] });
    const r = res();
    await getOrCreateJobConversation({ user: { id: 'h1' }, params: { jobId: 'j1' } }, r);
    expect(mockQuery.mock.calls[1][1]).toEqual(['c1', 'h1', 'j1']);
    expect(r.json).toHaveBeenCalledWith({ id: 'conv' });
  });

  // A2 (2026-12-12 Group 6): only crew actually linked to this job
  // (task assignee / booking staff) or a jobs.view_all manager may open
  // the job conversation, and messaging also needs messages.reply.
  // Ordinary members of the helper's business are no longer admitted.
  const linkedCrew = [{ business_id: 7, role: 'employee', membership_id: 99, linked: true, manager_candidate: false }];
  test('linked crew member with messages.reply is admitted', async () => {
    getEffectivePermissions.mockResolvedValue({ permissions: new Set(['messages.reply']) });
    mockQuery
      .mockResolvedValueOnce({ rows: [job] })
      .mockResolvedValueOnce({ rows: linkedCrew })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'conv' }] });
    const r = res();
    await getOrCreateJobConversation({ user: { id: 'crew1' }, params: { jobId: 'j1' } }, r);
    expect(r.json).toHaveBeenCalledWith({ id: 'conv' });
  });

  test('linked crew member without messages.reply is refused', async () => {
    getEffectivePermissions.mockResolvedValue({ permissions: new Set(['messages.view_assigned']) });
    mockQuery
      .mockResolvedValueOnce({ rows: [job] })
      .mockResolvedValueOnce({ rows: linkedCrew });
    const r = res();
    await getOrCreateJobConversation({ user: { id: 'crew2' }, params: { jobId: 'j1' } }, r);
    expect(r.status).toHaveBeenCalledWith(403);
  });

  test('member of another business is refused', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [job] })
      .mockResolvedValueOnce({ rows: [] });
    const r = res();
    await getOrCreateJobConversation({ user: { id: 'outsider' }, params: { jobId: 'j1' } }, r);
    expect(r.status).toHaveBeenCalledWith(403);
  });
});

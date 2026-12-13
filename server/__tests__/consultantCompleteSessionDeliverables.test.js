'use strict';

// G10-16: admin completeSession must block while deliverables are
// non-completed, mirroring the closeout checklist keys
// (all_drafts_delivered + all_milestones_accepted) that already gate
// closeout confirmation and archive. A session with no milestones passes
// vacuously, exactly as the checklist does.

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn().mockReturnValue({ html: '<p>hi</p>', text: 'hi' }),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));

const { completeSession } = require('../controllers/adminConsultingController');

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

function routeComplete(deliverables, sessionStatus = 'scheduled') {
  mockQuery.mockImplementation(async (sql) => {
    const t = String(sql);
    if (t.includes('SELECT id, status, user_id, email, first_name, consultant_assigned_id FROM consulting_sessions')) {
      return { rows: [{ id: 55, status: sessionStatus }] };
    }
    // G10-1 manual settlement leg (D-1449): completeSession now selects
    // consultant_assigned_id for the payable leg. This test's session has
    // no consultant, so the leg is a no-op (fail closed, no row).
    if (t.includes('SELECT id, status, consultant_assigned_id FROM consulting_sessions')) {
      return { rows: [{ id: 55, status: sessionStatus }] };
    }
    if (t.includes('SELECT id, status FROM consulting_sessions')) {
      return { rows: [{ id: 55, status: sessionStatus }] };
    }
    if (t.includes('SELECT scheduled_date, scheduled_time, timezone, status')) {
      return { rows: [] };
    }
    if (t.includes('SELECT status FROM consulting_deliverables')) {
      return { rows: deliverables };
    }
    if (t.includes("UPDATE consulting_sessions") && t.includes("SET status = 'completed'")) {
      return { rows: [{ id: 55, status: 'completed' }] };
    }
    if (t.includes("UPDATE consulting_sessions_scheduled") && t.includes("SET status = 'completed'")) {
      return { rows: [] };
    }
    return { rows: [] };
  });
}

function resMock() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn() };
}

test('blocks completion while a milestone is still pending', async () => {
  routeComplete([{ status: 'pending' }, { status: 'accepted' }]);
  const res = resMock();
  await completeSession({ params: { sessionId: '55' }, user: { id: 'admin-1' } }, res);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith({
    error: 'The final deliverable checklist is not complete',
    code: 'checklist_incomplete',
    unmet: ['all_drafts_delivered', 'all_milestones_accepted'],
  });
  expect(mockQuery).not.toHaveBeenCalledWith(
    expect.stringContaining("SET status = 'completed'"),
    expect.anything(),
  );
});

test('blocks completion when milestones are delivered but not accepted', async () => {
  routeComplete([{ status: 'draft_delivered' }, { status: 'completed' }]);
  const res = resMock();
  await completeSession({ params: { sessionId: '55' }, user: { id: 'admin-1' } }, res);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    code: 'checklist_incomplete',
    unmet: ['all_milestones_accepted'],
  }));
});

test('completes when every milestone is accepted', async () => {
  routeComplete([{ status: 'accepted' }, { status: 'accepted' }]);
  const res = resMock();
  await completeSession({ params: { sessionId: '55' }, user: { id: 'admin-1' } }, res);
  expect(res.status).not.toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    message: expect.stringContaining('marked as completed'),
  }));
});

test('completes a session with no milestones at all', async () => {
  routeComplete([]);
  const res = resMock();
  await completeSession({ params: { sessionId: '55' }, user: { id: 'admin-1' } }, res);
  expect(res.status).not.toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    message: expect.stringContaining('marked as completed'),
  }));
});

test('a paused engagement still refuses completion before the gate runs', async () => {
  routeComplete([], 'paused');
  const res = resMock();
  await completeSession({ params: { sessionId: '55' }, user: { id: 'admin-1' } }, res);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'engagement_paused' }));
});

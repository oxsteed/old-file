'use strict';

/**
 * Reproduction tests for audit finding T10-F01.
 *
 * The ticket-era claimTicket read status/assigned_to, checked
 * authorization, then issued an UPDATE constrained only by ID. Two
 * admins reading an unassigned ticket could both pass the checks; the
 * later write silently replaced the first owner.
 *
 * One Case (Phase 4): tickets are gone; the claim lives in
 * conversationAssignmentController.claimConversation. The fix pattern
 * is the same and is what these tests now pin: an atomic conditional
 * UPDATE (agent_id IS NULL) with RETURNING. A lost race returns zero
 * rows and the claimant gets a typed 409 instead of overwriting
 * ownership. A closed case still refuses the claim before any write.
 */

const { mockQuery, resetMocks } = require('./setup');
const controller = require('../controllers/conversationAssignmentController');
const supportEmployerService = require('../services/supportEmployerService');

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  jest.spyOn(supportEmployerService, 'findAgentForConversationBusiness')
    .mockResolvedValue({ id: 'agent-b' });
});
afterEach(() => jest.restoreAllMocks());

function makeRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

const req = () => ({
  params: { conversationId: 'case-1' },
  user: { id: 'user-b', role: 'admin' },
});

const openCase = { id: 'case-1', business_id: null, status: 'open', agent_id: null };
const availableAgent = { id: 'agent-b', is_available: true, max_concurrent_chats: 5 };

function queueThroughCapacityCheck() {
  mockQuery
    // Conversation read: still open and unassigned at read time.
    .mockResolvedValueOnce({ rows: [openCase] })
    // Agent row lock inside the claim transaction.
    .mockResolvedValueOnce({ rows: [availableAgent] })
    // Capacity check: no active chats.
    .mockResolvedValueOnce({ rows: [{ chat_count: 0 }] });
}

describe('T10-F01: case claim race', () => {
  test('winning a claim on an unassigned case succeeds', async () => {
    queueThroughCapacityCheck();
    mockQuery
      // Atomic claim UPDATE matches (agent_id IS NULL): one row.
      .mockResolvedValueOnce({ rows: [{ id: 'case-1' }] })
      // Assignment insert.
      .mockResolvedValueOnce({ rows: [{ id: 'assignment-1', conversation_id: 'case-1', agent_id: 'agent-b' }] })
      // Queue + queue-event updates, audit log write.
      .mockResolvedValue({ rows: [] });

    const res = makeRes();
    await controller.claimConversation(req(), res);

    expect(res.status).not.toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    const claimCall = mockQuery.mock.calls.find(([sql]) => /UPDATE support_conversations/.test(sql));
    expect(claimCall[0]).toContain('agent_id IS NULL');
  });

  test('losing a claim race returns 409 instead of overwriting the owner', async () => {
    queueThroughCapacityCheck();
    // Atomic UPDATE finds the case already claimed by agent A: zero rows.
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = makeRes();
    await controller.claimConversation(req(), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO conversation_assignments/.test(sql))).toBe(false);
  });

  test('claiming a closed case still returns 409 before any write', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 'case-1', business_id: null, status: 'closed', agent_id: null }],
    });

    const res = makeRes();
    await controller.claimConversation(req(), res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});

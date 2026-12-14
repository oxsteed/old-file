'use strict';

// S-C1 (D-2112): the QA review history read caps at 50 rows; the cap
// must be signalled with a total and a truncated flag, the same
// pattern as the callback queue (D-2110), instead of silently hiding
// older history entries.

const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');

const supportQualityController = require('../controllers/supportQualityController');

const USER_ID = '00000000-0000-4000-8000-000000000123';
const CONVERSATION_ID = '00000000-0000-4000-8000-000000000999';

function resDouble() {
  return {
    statusCode: null,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.payload = body; return this; },
  };
}

function mockConversationLeg(historyRows) {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes('FROM support_conversations\n')) {
      return { rows: [{ id: CONVERSATION_ID, business_id: null, subject: 'Help', status: 'closed' }] };
    }
    if (text.includes('FROM support_conversation_messages')) {
      return { rows: [{ id: 1, content: 'Hi', is_agent: true }] };
    }
    if (text.includes('FROM support_conversation_qa_review_history')) {
      return { rows: historyRows };
    }
    return { rows: [] };
  });
}

beforeEach(() => {
  resetMocks();
});

describe('S-C1 QA history truncation is signalled', () => {
  test('history past the cap returns total and truncated, rows carry no total_count', async () => {
    mockConversationLeg([
      { id: 2, score: 90, notes: null, reviewer_name: 'Reviewer B', total_count: '73' },
      { id: 1, score: 80, notes: null, reviewer_name: 'Reviewer A', total_count: '73' },
    ]);
    const res = resDouble();
    await supportQualityController.getReviewConversation(
      { params: { conversationId: CONVERSATION_ID }, user: { id: USER_ID, role: 'admin' } },
      res,
    );
    expect(res.payload.reviewHistoryTotal).toBe(73);
    expect(res.payload.reviewHistoryTruncated).toBe(true);
    expect(res.payload.reviewHistory).toHaveLength(2);
    expect(res.payload.reviewHistory[0]).not.toHaveProperty('total_count');
    const historySql = mockQuery.mock.calls
      .map(([sql]) => String(sql))
      .find((sql) => sql.includes('support_conversation_qa_review_history'));
    expect(historySql).toContain('COUNT(*) OVER()');
    expect(historySql).toContain('LIMIT 50');
  });

  test('not truncated when the whole history fits', async () => {
    mockConversationLeg([
      { id: 1, score: 80, notes: null, reviewer_name: 'Reviewer A', total_count: '1' },
    ]);
    const res = resDouble();
    await supportQualityController.getReviewConversation(
      { params: { conversationId: CONVERSATION_ID }, user: { id: USER_ID, role: 'admin' } },
      res,
    );
    expect(res.payload).toMatchObject({ reviewHistoryTotal: 1, reviewHistoryTruncated: false });
  });

  test('empty history reports total 0 and not truncated', async () => {
    mockConversationLeg([]);
    const res = resDouble();
    await supportQualityController.getReviewConversation(
      { params: { conversationId: CONVERSATION_ID }, user: { id: USER_ID, role: 'admin' } },
      res,
    );
    expect(res.payload).toMatchObject({
      reviewHistory: [],
      reviewHistoryTotal: 0,
      reviewHistoryTruncated: false,
    });
  });

  test('admin UI shows the truncated notice with shown and total', () => {
    const root = path.resolve(__dirname, '../..');
    const ui = fs.readFileSync(path.join(root, 'client/src/admin/pages/SupportQAReviews.jsx'), 'utf8');
    expect(ui).toContain('reviewHistoryTruncated === true');
    expect(ui).toContain("t('adminSupportQA.historyTruncated'");
    expect(ui).toContain('shown: reviewHistory.length');
    expect(ui).toContain('total: reviewHistoryTotal');
  });
});

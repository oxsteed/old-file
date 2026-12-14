'use strict';

// C-3: the QA transcript read caps at the first 500 messages (ASC, so
// the newest are the ones hidden); the cap must be signalled with a
// total and a truncated flag, the same pattern as the review history
// cap (S-C1, D-2112), instead of presenting a partial conversation as
// the whole one being scored.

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

function mockConversationLeg(messageRows) {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes('FROM support_conversations\n')) {
      return { rows: [{ id: CONVERSATION_ID, business_id: null, subject: 'Help', status: 'closed' }] };
    }
    if (text.includes('FROM support_conversation_messages')) {
      return { rows: messageRows };
    }
    if (text.includes('FROM support_conversation_qa_review_history')) {
      return { rows: [] };
    }
    return { rows: [] };
  });
}

async function loadConversation() {
  const res = resDouble();
  await supportQualityController.getReviewConversation(
    { params: { conversationId: CONVERSATION_ID }, user: { id: USER_ID, role: 'admin' } },
    res,
  );
  return res;
}

beforeEach(() => {
  resetMocks();
});

describe('C-3 QA transcript truncation is signalled', () => {
  test('transcript past the cap returns total and truncated, rows carry no total_count', async () => {
    mockConversationLeg([
      { id: 1, content: 'First', is_agent: false, total_count: '640' },
      { id: 2, content: 'Second', is_agent: true, total_count: '640' },
    ]);
    const res = await loadConversation();
    expect(res.payload.messagesTotal).toBe(640);
    expect(res.payload.messagesTruncated).toBe(true);
    expect(res.payload.messages).toHaveLength(2);
    expect(res.payload.messages[0]).not.toHaveProperty('total_count');
    const messagesSql = mockQuery.mock.calls
      .map(([sql]) => String(sql))
      .find((sql) => sql.includes('support_conversation_messages'));
    expect(messagesSql).toContain('COUNT(*) OVER()');
    expect(messagesSql).toContain('LIMIT 500');
  });

  test('not truncated when the whole transcript fits', async () => {
    mockConversationLeg([
      { id: 1, content: 'Only', is_agent: false, total_count: '1' },
    ]);
    const res = await loadConversation();
    expect(res.payload).toMatchObject({ messagesTotal: 1, messagesTruncated: false });
  });

  test('empty transcript reports total 0 and not truncated', async () => {
    mockConversationLeg([]);
    const res = await loadConversation();
    expect(res.payload).toMatchObject({
      messages: [],
      messagesTotal: 0,
      messagesTruncated: false,
    });
  });

  test('admin UI shows the truncated notice with shown and total, cleared on error', () => {
    const root = path.resolve(__dirname, '../..');
    const ui = fs.readFileSync(path.join(root, 'client/src/admin/pages/SupportQAReviews.jsx'), 'utf8');
    expect(ui).toContain('setMessagesTruncated(response.data.messagesTruncated === true)');
    expect(ui).toContain("t('adminSupportQA.transcriptTruncated'");
    expect(ui).toContain('shown: transcript?.length ?? 0');
    expect(ui).toContain('total: messagesTotal ?? transcript?.length ?? 0');
    expect(ui).toContain('setMessagesTotal(null);');
    expect(ui).toContain('setMessagesTruncated(false);');
    for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(
        fs.readFileSync(path.join(root, `client/src/locales/${locale}.json`), 'utf8'),
      );
      expect(catalog.adminSupportQA.transcriptTruncated).toContain('{{shown}}');
      expect(catalog.adminSupportQA.transcriptTruncated).toContain('{{total}}');
    }
  });
});

'use strict';

const { mockQuery, resetMocks } = require('./setup');
const controller = require('../controllers/adminMessageController');

function makeRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

test('getThread marks only visible messages read without using a nonexistent updated_at column', async () => {
  const visible = [
    { id: '11111111-1111-4111-8111-111111111111', sender_id: 'user-1', content: 'one', message_type: 'text', is_read: false, created_at: '2026-11-11T10:00:00.000Z', updated_at: null, read_at: null, sender_first_name: 'User', sender_last_name: 'One', sender_role: 'helper' },
    { id: '22222222-2222-4222-8222-222222222222', sender_id: 'admin-1', content: 'two', message_type: 'system', is_read: true, created_at: '2026-11-11T10:01:00.000Z', updated_at: null, read_at: null, sender_first_name: 'Admin', sender_last_name: 'One', sender_role: 'admin' },
  ];

  mockQuery.mockImplementation(async (sql) => {
    if (sql.includes('FROM users')) return { rows: [{ id: 'user-1', first_name: 'User', last_name: 'One', email: 'user@example.test', role: 'helper' }] };
    if (sql.includes('FROM conversations')) return { rows: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }] };
    if (sql.includes('FROM messages m')) return { rows: visible };
    if (sql.includes('COUNT(*) FROM messages')) return { rows: [{ count: '3' }] };
    if (sql.startsWith('UPDATE messages')) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });

  const res = makeRes();
  await controller.getThread({
    user: { id: 'admin-1', role: 'admin' },
    params: { userId: 'user-1' },
    query: { limit: '2', offset: '0' },
  }, res);

  expect(res.status).not.toHaveBeenCalledWith(500);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ total: 3, messages: visible }));
  const [updateSql, values] = mockQuery.mock.calls.find(([sql]) => sql.startsWith('UPDATE messages'));
  expect(updateSql).toContain('id = ANY($1::uuid[])');
  expect(updateSql).toContain('read_at = COALESCE(read_at, NOW())');
  expect(updateSql).toContain('updated_at = NOW()');
  expect(values).toEqual([[visible[0].id, visible[1].id], 'admin-1']);
});

test('getThread does not issue a read acknowledgement for an empty page', async () => {
  mockQuery.mockImplementation(async (sql) => {
    if (sql.includes('FROM users')) return { rows: [{ id: 'user-1', first_name: 'User', last_name: 'One', email: 'user@example.test', role: 'helper' }] };
    if (sql.includes('FROM conversations')) return { rows: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }] };
    if (sql.includes('FROM messages m')) return { rows: [] };
    if (sql.includes('COUNT(*) FROM messages')) return { rows: [{ count: '4' }] };
    return { rows: [], rowCount: 0 };
  });

  const res = makeRes();
  await controller.getThread({ user: { id: 'admin-1', role: 'admin' }, params: { userId: 'user-1' }, query: {} }, res);

  expect(res.status).not.toHaveBeenCalledWith(500);
  expect(mockQuery.mock.calls.some(([sql]) => sql.startsWith('UPDATE messages'))).toBe(false);
});

test('getThread opens the exact listed conversation for a super-admin', async () => {
  const conversationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const target = { id: 'user-2', first_name: 'Other', last_name: 'User', email: 'other@example.test', role: 'helper' };
  mockQuery.mockImplementation(async (sql) => {
    if (sql.includes('JOIN users a ON a.id = c.customer_id')) return { rows: [{ conversation_id: conversationId, user_id: target.id, ...target }] };
    if (sql.includes('FROM messages m')) return { rows: [] };
    if (sql.includes('COUNT(*) FROM messages')) return { rows: [{ count: '0' }] };
    return { rows: [], rowCount: 0 };
  });

  const res = makeRes();
  await controller.getThread({
    user: { id: 'super-admin-1', role: 'super_admin' },
    params: { userId: 'user-2' },
    query: { conversationId },
  }, res);

  expect(res.status).not.toHaveBeenCalledWith(404);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ conversation_id: conversationId, user: target }));
  const conversationCall = mockQuery.mock.calls.find(([sql]) => sql.includes('JOIN users a ON a.id = c.customer_id'));
  expect(conversationCall[1]).toEqual([conversationId, true, 'super-admin-1']);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('WHERE id::text = $1'))).toBe(false);
});

test('getThread rejects malformed conversation identity before querying', async () => {
  const res = makeRes();
  await controller.getThread({
    user: { id: 'super-admin-1', role: 'super_admin' },
    params: { userId: 'user-2' },
    query: { conversationId: 'not-a-uuid' },
  }, res);

  expect(res.status).toHaveBeenCalledWith(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

// Dec 1 audit batch (B2, D-1133): the admin conversation user search
// escapes LIKE wildcards.
test('listConversations escapes the user search term', async () => {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes('SELECT COUNT(*) FROM conversations c')) return { rows: [{ count: '0' }] };
    if (text.includes('FROM conversations c')) return { rows: [] };
    return { rows: [], rowCount: 0 };
  });
  const res = makeRes();
  await controller.listConversations(
    { user: { id: 'admin-1', role: 'admin' }, query: { q: '100%_x' } },
    res,
  );
  const listCall = mockQuery.mock.calls.find(([sql]) =>
    String(sql).includes('FROM conversations c') && !String(sql).includes('SELECT COUNT(*) FROM conversations c'));
  expect(listCall).toBeDefined();
  expect(listCall[0]).toContain("ESCAPE '\\'");
  expect(listCall[1][3]).toBe('%100\\%\\_x%');
});

// ADMIN-A2 (D-1972): recipient search honors q, escapes LIKE, caps the
// limit, and projects only the minimal fields.
test('searchRecipients escapes q, caps limit at 25, minimal projection', async () => {
  mockQuery.mockImplementation(async () => ({
    rows: [{ id: 'admin-2', first_name: 'Other', last_name: 'Admin', email: 'other@example.test', role: 'admin' }],
  }));
  const res = makeRes();
  await controller.searchRecipients(
    { user: { id: 'admin-1', role: 'admin' }, query: { q: '100%_x', limit: '999' } },
    res,
  );
  expect(res.json).toHaveBeenCalledWith({
    users: [{ id: 'admin-2', first_name: 'Other', last_name: 'Admin', email: 'other@example.test', role: 'admin' }],
  });
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).toContain('SELECT id, first_name, last_name, email, role');
  expect(sql).not.toContain('password');
  expect(sql).toContain('deleted_at IS NULL');
  expect(sql).toContain('@oxsteed.internal');
  expect(sql).toContain("ORDER BY (role IN ('admin', 'super_admin')) DESC");
  // ADMIN-B1 (D-2114): admin recipients must be able to open the inbox:
  // active, and super-admin or holding a global message_users grant
  // (direct region-free, or delegated with grantor authority).
  expect(sql).toContain('is_active = TRUE');
  expect(sql).toContain('FROM admin_permission_grants g');
  expect(sql).toContain('g.region_id IS NULL');
  expect(sql).toContain('FROM delegation_grants d');
  expect(sql).toContain("grantor.role = 'super_admin' OR grantor_grant.id IS NOT NULL");
  expect(params).toEqual(['admin-1', '%100\\%\\_x%', 25, 'message_users']);
});

test('searchRecipients returns empty without querying for a short q', async () => {
  const res = makeRes();
  await controller.searchRecipients(
    { user: { id: 'admin-1', role: 'admin' }, query: { q: 'a' } },
    res,
  );
  expect(res.json).toHaveBeenCalledWith({ users: [] });
  expect(mockQuery).not.toHaveBeenCalled();
});

// ADMIN-A1 (D-1971): the list no longer excludes admin helpers, scopes a
// plain admin to own + helper-side admin threads, and reports the
// counterpart relative to the current admin.
test('listConversations includes admin counterparts with helper-side scope', async () => {
  mockQuery.mockImplementation(async (sql) => {
    if (String(sql).includes('SELECT COUNT(*) FROM conversations c')) return { rows: [{ count: '0' }] };
    return { rows: [] };
  });
  const res = makeRes();
  await controller.listConversations({ user: { id: 'admin-1', role: 'admin' }, query: {} }, res);
  const [sql] = mockQuery.mock.calls.find(([text]) =>
    String(text).includes('FROM conversations c')
    && !String(text).trimStart().startsWith('SELECT COUNT(*)'));
  expect(sql).not.toContain("u.role NOT IN ('admin','super_admin')");
  expect(sql).toContain('CASE WHEN c.helper_id = $1 THEN a.id ELSE u.id END');
  expect(sql).toContain("c.helper_id = $1 AND a.role IN ('admin','super_admin')");
  expect(sql).toContain('c.business_id IS NULL');
});

// ADMIN-A1: opening a thread with an admin target looks in both
// directions, so the reply lands in the thread the other admin opened.
test('getThread resolves an admin target in both directions', async () => {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes('FROM users')) {
      return { rows: [{ id: 'admin-2', first_name: 'Other', last_name: 'Admin', email: 'other@example.test', role: 'admin' }] };
    }
    if (text.includes('FROM conversations')) return { rows: [{ id: 'conv-admin-admin' }] };
    if (text.includes('FROM messages m')) return { rows: [] };
    if (text.includes('COUNT(*) FROM messages')) return { rows: [{ count: '0' }] };
    return { rows: [], rowCount: 0 };
  });
  const res = makeRes();
  await controller.getThread(
    { user: { id: 'admin-1', role: 'admin' }, params: { userId: 'admin-2' }, query: {} },
    res,
  );
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ conversation_id: 'conv-admin-admin' }));
  const convCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM conversations'));
  expect(convCall[0]).toContain('customer_id = $2 AND helper_id = $1');
  expect(convCall[0]).toContain('business_id IS NULL');
});

// ADMIN-A1: a plain admin who is the helper side can open the exact
// listed conversation, and the counterpart is the customer-side admin.
test('getThread by conversationId gives helper-side admin the counterpart', async () => {
  const conversationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes('JOIN users a ON a.id = c.customer_id')) {
      return {
        rows: [{
          conversation_id: conversationId,
          customer_id: 'admin-2', helper_id: 'admin-1',
          user_id: 'admin-1', first_name: 'Me', last_name: 'Admin', email: 'me@example.test', role: 'admin',
          admin_user_id: 'admin-2', admin_first_name: 'Other', admin_last_name: 'Admin',
          admin_email: 'other@example.test', admin_role: 'super_admin',
        }],
      };
    }
    if (text.includes('FROM messages m')) return { rows: [] };
    if (text.includes('COUNT(*) FROM messages')) return { rows: [{ count: '0' }] };
    return { rows: [], rowCount: 0 };
  });
  const res = makeRes();
  await controller.getThread({
    user: { id: 'admin-1', role: 'admin' },
    params: { userId: 'admin-2' },
    query: { conversationId },
  }, res);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    conversation_id: conversationId,
    user: {
      id: 'admin-2', first_name: 'Other', last_name: 'Admin',
      email: 'other@example.test', role: 'super_admin',
    },
  }));
  const [sql, params] = mockQuery.mock.calls.find(([text]) =>
    String(text).includes('JOIN users a ON a.id = c.customer_id'));
  expect(sql).toContain('c.helper_id = $3');
  expect(params).toEqual([conversationId, false, 'admin-1']);
});

// ADMIN-A1: self-send is refused before any database work.
test('send refuses a message to yourself', async () => {
  const res = makeRes();
  await controller.send({
    user: { id: 'admin-1', role: 'admin', first_name: 'Me', last_name: 'Admin' },
    params: { userId: 'admin-1' },
    body: { content: 'hello me' },
    get: () => undefined,
  }, res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

// ADMIN-A1: sending to another admin locks the sorted pair, reuses the
// both-directions thread, and notifies under the sender's real name.
test('send to an admin target locks the pair and uses the real sender name', async () => {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes('FROM admin_permission_grants')) {
      // ADMIN-B1: the target holds a direct global message_users grant.
      return { rows: [{ id: 'grant-1', region_id: null, grant_source: 'direct' }] };
    }
    if (text.includes('FROM users')) {
      return { rows: [{ id: 'admin-2', first_name: 'Other', last_name: 'Admin', email: 'other@example.test', role: 'admin', is_active: true }] };
    }
    if (text.includes('FROM conversations')) return { rows: [{ id: 'conv-admin-admin' }] };
    if (text.includes('INSERT INTO messages')) {
      return { rows: [{ id: 'msg-1', created_at: '2026-12-11T12:00:00.000Z' }] };
    }
    return { rows: [], rowCount: 0 };
  });
  const res = makeRes();
  await controller.send({
    user: { id: 'admin-1', role: 'admin', first_name: 'Me', last_name: 'Admin' },
    params: { userId: 'admin-2' },
    body: { content: 'ping' },
    get: () => undefined,
    headers: {},
  }, res);
  expect(res.status).toHaveBeenCalledWith(201);
  const lockCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('pg_advisory_xact_lock'));
  expect(lockCall).toBeDefined();
  expect(lockCall[1]).toEqual(['admin-message:admin-1', 'admin-2']);
  const convCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM conversations'));
  expect(convCall[0]).toContain('customer_id = $2 AND helper_id = $1');
  expect(convCall[0]).toContain('business_id IS NULL');
  const outboxCall = mockQuery.mock.calls.find(([sql]) =>
    String(sql).includes('INSERT INTO message_notification_outbox'));
  expect(outboxCall).toBeDefined();
  const payload = JSON.parse(outboxCall[1][3]);
  expect(payload.senderName).toBe('Me Admin');
  expect(payload.actionUrl).toBe('/admin/messages?conversation=conv-admin-admin');
});

// ADMIN-B1 (D-2114): send refuses admin targets who cannot open the
// inbox, fail-closed, before any conversation or message is written.
function mockSendTarget(target, grantRows = []) {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes('FROM admin_permission_grants')) return { rows: grantRows };
    if (text.includes('FROM users')) return { rows: [target] };
    if (text.includes('FROM conversations')) return { rows: [{ id: 'conv-1' }] };
    if (text.includes('INSERT INTO messages')) {
      return { rows: [{ id: 'msg-1', created_at: '2026-12-14T12:00:00.000Z' }] };
    }
    return { rows: [], rowCount: 0 };
  });
}

function sendTo(userId) {
  const res = makeRes();
  return controller.send({
    user: { id: 'admin-1', role: 'admin', first_name: 'Me', last_name: 'Admin' },
    params: { userId },
    body: { content: 'ping' },
    get: () => undefined,
    headers: {},
  }, res).then(() => res);
}

test('send refuses a plain admin without the message_users grant', async () => {
  mockSendTarget(
    { id: 'admin-2', first_name: 'Other', last_name: 'Admin', email: 'other@example.test', role: 'admin', is_active: true },
    [],
  );
  const res = await sendTo('admin-2');
  expect(res.status).toHaveBeenCalledWith(403);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    code: 'admin_recipient_ineligible',
  }));
  const grantCall = mockQuery.mock.calls.find(([sql]) =>
    String(sql).includes('FROM admin_permission_grants'));
  expect(grantCall[1]).toEqual(['admin-2', 'message_users']);
  expect(mockQuery.mock.calls.some(([sql]) =>
    String(sql).includes('INSERT INTO messages'))).toBe(false);
});

test('send refuses a plain admin whose grant is region-scoped only', async () => {
  mockSendTarget(
    { id: 'admin-2', first_name: 'Other', last_name: 'Admin', email: 'other@example.test', role: 'admin', is_active: true },
    [{ id: 'grant-1', region_id: 'region-1', grant_source: 'direct' }],
  );
  const res = await sendTo('admin-2');
  expect(res.status).toHaveBeenCalledWith(403);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    code: 'admin_recipient_ineligible',
  }));
});

test('send refuses a disabled admin even with a grant', async () => {
  mockSendTarget(
    { id: 'admin-2', first_name: 'Other', last_name: 'Admin', email: 'other@example.test', role: 'admin', is_active: false },
    [{ id: 'grant-1', region_id: null, grant_source: 'direct' }],
  );
  const res = await sendTo('admin-2');
  expect(res.status).toHaveBeenCalledWith(403);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    code: 'admin_recipient_ineligible',
  }));
  expect(mockQuery.mock.calls.some(([sql]) =>
    String(sql).includes('INSERT INTO messages'))).toBe(false);
});

test('send refuses a disabled super-admin', async () => {
  mockSendTarget(
    { id: 'super-2', first_name: 'Super', last_name: 'Admin', email: 'super@example.test', role: 'super_admin', is_active: false },
  );
  const res = await sendTo('super-2');
  expect(res.status).toHaveBeenCalledWith(403);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    code: 'admin_recipient_ineligible',
  }));
});

test('send to an active super-admin needs no grant lookup', async () => {
  mockSendTarget(
    { id: 'super-2', first_name: 'Super', last_name: 'Admin', email: 'super@example.test', role: 'super_admin', is_active: true },
  );
  const res = await sendTo('super-2');
  expect(res.status).toHaveBeenCalledWith(201);
  expect(mockQuery.mock.calls.some(([sql]) =>
    String(sql).includes('FROM admin_permission_grants'))).toBe(false);
});

test('send to a delegated-grant admin is allowed', async () => {
  mockSendTarget(
    { id: 'admin-2', first_name: 'Other', last_name: 'Admin', email: 'other@example.test', role: 'admin', is_active: true },
    [{ id: 'delegation-1', region_id: null, grant_source: 'delegated' }],
  );
  const res = await sendTo('admin-2');
  expect(res.status).toHaveBeenCalledWith(201);
});

// ADMIN-B1 scope: non-admin recipients are unchanged, including a
// disabled non-admin account.
test('send to a non-admin recipient is unchanged', async () => {
  mockSendTarget(
    { id: 'user-2', first_name: 'Some', last_name: 'Helper', email: 'helper@example.test', role: 'helper', is_active: false },
  );
  const res = await sendTo('user-2');
  expect(res.status).toHaveBeenCalledWith(201);
  expect(mockQuery.mock.calls.some(([sql]) =>
    String(sql).includes('FROM admin_permission_grants'))).toBe(false);
});

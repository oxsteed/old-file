'use strict';

/**
 * Bundle E (admin audit): Support & messaging fixes.
 *
 *  ADM-033: guest ticket HTML injection + account planting via email
 *  ADM-094: regional isolation on ticket mutation endpoints
 *  ADM-124: break-glass grant bypass on conversation detail
 *  ADM-126: webhook secrets encrypted at rest, masked in API responses
 *  ADM-023: moderation_queue reader (mobile flags were write-only)
 */

const { mockQuery, resetMocks } = require('./setup');

const supportController = require('../controllers/supportController');
const conversationsAdminController = require('../controllers/conversationsAdminController');
const moderationController = require('../controllers/moderationController');
const secrets = require('../utils/supportIntegrationSecrets');
const { sendEmail } = require('../utils/email');

const REGION_US = {
  id: 7,
  name: 'US South',
  boundary_definition: { type: 'country_only', countries: ['US'] },
};

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

// ─── ADM-033 ────────────────────────────────────────────────────────────────

describe('ADM-033 guest ticket submission', () => {
  function mockSubmitQueries({ ticketUserId = null } = {}) {
    mockQuery.mockImplementation(async (sql, params) => {
      const q = String(sql);
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') return { rows: [] };
      // One Case (Phase 2): the door writes a case; identity is the
      // customer_id param, guest name/email ride as guest fields.
      if (q.includes('INSERT INTO support_conversations')) {
        return {
          rows: [{
            id: 'case-1', case_number: 1001, status: 'open',
            priority: params[7], created_at: new Date().toISOString(),
          }],
        };
      }
      if (q.includes('INSERT INTO support_conversation_messages')) return { rows: [{ id: 'm1' }] };
      if (q.includes("WHERE role IN ('admin', 'super_admin')")) return { rows: [] };
      return { rows: [], rowCount: 0 };
    });
  }

  const guestReq = () => ({
    body: {
      name: '<script>alert("xss")</script>',
      email: 'victim@example.com',
      subject: '<img src=x onerror=alert(1)> Help',
      message: 'hello',
      category: 'general',
    },
    user: undefined,
    get: () => null,
  });

  test('guest ticket is NOT linked to an account by email (no planting)', async () => {
    mockSubmitQueries();
    const req = guestReq();
    const res = mockRes();
    await supportController.submitSupportRequest(req, res, jest.fn());
    await flush();

    expect(res.status).toHaveBeenCalledWith(201);
    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO support_conversations'));
    expect(insertCall).toBeDefined();
    expect(insertCall[1][1]).toBeNull(); // customer_id param
    // No email-based account lookup may run for guests.
    const emailLookups = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes('LOWER(email)'));
    expect(emailLookups).toHaveLength(0);
  });

  test('authenticated submission links to the session user', async () => {
    mockSubmitQueries();
    const req = { ...guestReq(), user: { id: 'user-9' } };
    const res = mockRes();
    await supportController.submitSupportRequest(req, res, jest.fn());
    await flush();

    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO support_conversations'));
    expect(insertCall[1][1]).toBe('user-9');
  });

  test('confirmation email escapes guest-controlled name/subject', async () => {
    mockSubmitQueries();
    const req = guestReq();
    const res = mockRes();
    await supportController.submitSupportRequest(req, res, jest.fn());
    await flush();

    const confirmation = sendEmail.mock.calls.find(([args]) =>
      String(args.to).includes('victim@example.com'));
    expect(confirmation).toBeDefined();
    const html = confirmation[0].html;
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});

// ─── ADM-094 ────────────────────────────────────────────────────────────────

describe('ADM-094 regional isolation on ticket mutations', () => {
  const regionalReq = (overrides = {}) => ({
    user: { id: 'admin-1', role: 'admin', first_name: 'A', last_name: 'B' },
    isSuper: false,
    assigned_regions: [REGION_US],
    params: { ticketId: 't1' },
    body: {},
    get: () => null,
    ...overrides,
  });

  function mockRegionQueries({ ticketUserId, ticketCountry }) {
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('FROM support_tickets')) {
        return { rows: [{ id: 't1', user_id: ticketUserId, status: 'open', assigned_to: null, ticket_number: 42 }] };
      }
      if (q.includes('FROM users WHERE id')) {
        return ticketUserId
          ? { rows: [{ id: ticketUserId, country: ticketCountry }] }
          : { rows: [] };
      }
      return { rows: [], rowCount: 0 };
    });
  }

  test('claimTicket 403s for a ticket outside the admin region', async () => {
    mockRegionQueries({ ticketUserId: 'user-ca', ticketCountry: 'CA' });
    const res = mockRes();
    await supportController.claimTicket(regionalReq(), res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.stringContaining('outside your assigned region') })
    );
    const updates = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes('UPDATE support_tickets'));
    expect(updates).toHaveLength(0);
  });

  test('claimTicket 403s for a guest ticket (fail closed)', async () => {
    mockRegionQueries({ ticketUserId: null });
    const res = mockRes();
    await supportController.claimTicket(regionalReq(), res);

    expect(res.status).toHaveBeenCalledWith(403);
  });

  test('claimTicket proceeds for a ticket inside the admin region', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('FROM support_tickets') && q.includes('SELECT id, user_id')) {
        return { rows: [{ id: 't1', user_id: 'user-us', status: 'open', assigned_to: null, ticket_number: 42 }] };
      }
      if (q.includes('FROM users WHERE id')) {
        return { rows: [{ id: 'user-us', country: 'US' }] };
      }
      if (q.includes('UPDATE support_tickets')) return { rows: [{ id: 't1' }] };
      if (q.includes('SELECT') && q.includes('t.*')) {
        return { rows: [{ id: 't1', user_id: 'user-us', ticket_number: 42 }] };
      }
      return { rows: [], rowCount: 0 };
    });
    const res = mockRes();
    await supportController.claimTicket(regionalReq(), res);

    expect(res.status).not.toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ticket: expect.anything() }));
  });

  test('updateStatus 403s for a ticket outside the admin region', async () => {
    mockRegionQueries({ ticketUserId: 'user-ca', ticketCountry: 'CA' });
    const res = mockRes();
    await supportController.updateStatus(
      regionalReq({ body: { status: 'in_progress' } }), res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(403);
  });

  test('adminReply 403s for a ticket outside the admin region', async () => {
    mockRegionQueries({ ticketUserId: 'user-ca', ticketCountry: 'CA' });
    const res = mockRes();
    await supportController.adminReply(
      regionalReq({ body: { content: 'hello', is_internal: false } }), res);

    expect(res.status).toHaveBeenCalledWith(403);
    const inserts = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes('INSERT INTO support_messages'));
    expect(inserts).toHaveLength(0);
  });

  test('missing scope fails closed with 503 on mutations', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('FROM support_tickets')) {
        return { rows: [{ id: 't1', user_id: 'user-us' }] };
      }
      return { rows: [], rowCount: 0 };
    });
    const req = {
      user: { id: 'admin-1', role: 'admin' },
      isSuper: false,
      // assigned_regions never loaded: the route forgot the middleware
      params: { ticketId: 't1' },
      body: { priority: 'high' },
    };
    const res = mockRes();
    await supportController.updatePriority(req, res);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'SCOPE_UNAVAILABLE' }));
  });
});

// ─── ADM-124 ────────────────────────────────────────────────────────────────

describe('ADM-124 break-glass conversation access', () => {
  const superReq = (overrides = {}) => ({
    user: { id: 'super-1', role: 'super_admin' },
    isSuper: true,
    params: { id: 'conv-1' },
    query: {},
    body: {},
    headers: {},
    ...overrides,
  });

  test('query-string reason is rejected (URL lands in proxy logs)', async () => {
    const res = mockRes();
    await conversationsAdminController.getThread(
      superReq({ query: { reason: 'investigating fraud case number 12345' } }), res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'break_glass_reason_required' }));
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('body reason is accepted', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('FROM conversations c')) {
        return { rows: [{ id: 'conv-1', status: 'active', customer_id: 'c1', helper_id: 'h1' }] };
      }
      // Dec 1 audit batch (B11): getThread counts the history first.
      if (q.includes('COUNT(*)') && q.includes('FROM messages')) return { rows: [{ count: '0' }] };
      if (q.includes('FROM messages m')) return { rows: [] };
      if (q.includes('INSERT INTO')) return { rows: [{ id: 'log-1' }] };
      return { rows: [], rowCount: 0 };
    });
    // getThread also calls writeBreakGlassLog + loadLinkedArtifacts; stub via empty results.
    const res = mockRes();
    await conversationsAdminController.getThread(
      superReq({ body: { reason: 'investigating a reported fraud case' } }), res);

    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ break_glass: expect.objectContaining({ admin_id: 'super-1' }) }));
  });

  test('route requires the investigate_conversations grant', () => {
    const fs = require('fs');
    const src = fs.readFileSync(
      require('path').join(__dirname, '..', 'routes', 'admin.js'), 'utf8');
    const line = src.split('\n').find((l) =>
      l.includes("get('/super/conversations/:id'") && l.includes('getThread'));
    expect(line).toBeDefined();
    expect(line).toContain("requirePermission('investigate_conversations')");
  });
});

// ─── Dec 1 batch B11: thread history pagination ─────────────────────────
describe('B11 thread history pagination (Dec 1 batch)', () => {
  const superReq = (overrides = {}) => ({
    user: { id: 'super-1', role: 'super_admin' },
    isSuper: true,
    params: { id: 'conv-1' },
    query: {},
    body: { reason: 'investigating a reported fraud case' },
    headers: {},
    ...overrides,
  });

  // 120-message thread; the page query returns the slice its LIMIT/OFFSET asks for.
  function mockThreadQueries({ total = 120 } = {}) {
    const all = Array.from({ length: total }, (_, i) => ({ id: `m${i + 1}`, content: `msg ${i + 1}` }));
    mockQuery.mockImplementation(async (sql, params) => {
      const q = String(sql);
      if (q.includes('FROM conversations c')) {
        return { rows: [{ id: 'conv-1', status: 'active', customer_id: 'c1', helper_id: 'h1' }] };
      }
      if (q.includes('COUNT(*)') && q.includes('FROM messages')) return { rows: [{ count: String(total) }] };
      if (q.includes('FROM messages m')) {
        const [, limit, offset] = params;
        return { rows: all.slice(offset, offset + limit) };
      }
      if (q.includes('FROM chat_agreements')) {
        return { rows: [{ id: 'ag-1', title: 'Terms', body_text: 'FULL AGREEMENT BODY', version: 1, status: 'shared', token: 'tok', conversation_id: 'conv-1' }] };
      }
      if (q.includes('INSERT INTO')) return { rows: [{ id: 'log-1' }] };
      return { rows: [], rowCount: 0 };
    });
    return all;
  }

  test('no page requested serves the last page (most recent messages)', async () => {
    mockThreadQueries();
    const res = mockRes();
    await conversationsAdminController.getThread(superReq(), res);

    const body = res.json.mock.calls[0][0];
    expect(body.messages_total).toBe(120);
    expect(body.messages_page).toBe(3);
    expect(body.messages_limit).toBe(50);
    expect(body.messages).toHaveLength(20);
    expect(body.messages[0].id).toBe('m101');
    expect(body.messages[19].id).toBe('m120');
    const pageCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM messages m'));
    expect(pageCall[1]).toEqual(['conv-1', 50, 100]);
  });

  test('an explicit page is honored', async () => {
    mockThreadQueries();
    const res = mockRes();
    await conversationsAdminController.getThread(superReq({ query: { page: '1', limit: '10' } }), res);

    const body = res.json.mock.calls[0][0];
    expect(body.messages_total).toBe(120);
    expect(body.messages_page).toBe(1);
    expect(body.messages_limit).toBe(10);
    expect(body.messages).toHaveLength(10);
    expect(body.messages[0].id).toBe('m1');
  });

  test('limit caps at 100', async () => {
    mockThreadQueries({ total: 0 });
    const res = mockRes();
    await conversationsAdminController.getThread(superReq({ query: { limit: '500' } }), res);

    const body = res.json.mock.calls[0][0];
    expect(body.messages_limit).toBe(100);
    const pageCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM messages m'));
    expect(pageCall[1]).toEqual(['conv-1', 100, 0]);
  });

  test('linked agreement cards carry no body text', async () => {
    mockThreadQueries({ total: 0 });
    const res = mockRes();
    await conversationsAdminController.getThread(superReq(), res);

    const body = res.json.mock.calls[0][0];
    expect(body.agreements).toHaveLength(1);
    expect(body.agreements[0].title).toBe('Terms');
    expect(body.agreements[0].body_text).toBeUndefined();
  });

  test('guest inquiry history paginates and its agreement cards carry no body', async () => {
    const guestRows = Array.from({ length: 65 }, (_, i) => ({ id: `g${i + 1}`, content: `guest ${i + 1}` }));
    mockQuery.mockImplementation(async (sql, params) => {
      const q = String(sql);
      if (q.includes('FROM guest_profile_chat_inbound')) {
        return { rows: [{ id: 'gs-1', guest_name: 'Guest' }] };
      }
      if (q.includes('COUNT(*)') && q.includes('guest_profile_chat_messages')) {
        return { rows: [{ count: '65' }] };
      }
      if (q.includes('FROM guest_profile_chat_messages')) {
        const [, limit, offset] = params;
        return { rows: guestRows.slice(offset, offset + limit) };
      }
      if (q.includes('FROM chat_agreements')) {
        return { rows: [{ id: 'ag-1', title: 'Terms', body_text: 'FULL AGREEMENT BODY', version: 1, status: 'shared', token: 'tok', guest_session_id: 'gs-1' }] };
      }
      if (q.includes('INSERT INTO')) return { rows: [{ id: 'log-1' }] };
      return { rows: [], rowCount: 0 };
    });
    const res = mockRes();
    await conversationsAdminController.getGuestInquiry(
      { user: { id: 'super-1' }, params: { id: 'gs-1' }, query: {}, body: { reason: 'reviewing a guest inquiry' }, headers: {} },
      res,
    );

    const body = res.json.mock.calls[0][0];
    expect(body.messages_total).toBe(65);
    expect(body.messages_page).toBe(2);
    expect(body.messages_limit).toBe(50);
    expect(body.messages).toHaveLength(15);
    expect(body.messages[0].id).toBe('g51');
    expect(body.agreements).toHaveLength(1);
    expect(body.agreements[0].body_text).toBeUndefined();
  });
});

// ─── ADM-126 ────────────────────────────────────────────────────────────────

describe('ADM-126 webhook secret handling', () => {
  test('secret fields are encrypted at rest on write', () => {
    const out = secrets.prepareSecretFieldsForWrite({
      slack_webhook_url: 'https://hooks.slack.com/services/T000/B000/SECRET1234',
      zapier_webhook_url: '',
      email_provider: 'resend',
    });
    expect(out.slack_webhook_url).toMatch(/^enc:v1:/);
    expect(out.slack_webhook_url).not.toContain('SECRET1234');
    expect(out.zapier_webhook_url).toBe(''); // explicit clear passes through
    expect(out.email_provider).toBe('resend'); // non-secret untouched
  });

  test('masked placeholder round-trips without destroying the stored secret', () => {
    const out = secrets.prepareSecretFieldsForWrite({
      slack_webhook_url: '••••••••1234',
      email_provider: 'resend',
    });
    expect(out).not.toHaveProperty('slack_webhook_url');
    expect(out.email_provider).toBe('resend');
  });

  test('API responses mask secrets to last-4 only', () => {
    const encrypted = secrets.prepareSecretFieldsForWrite({
      slack_webhook_url: 'https://hooks.slack.com/services/T000/B000/SECRET1234',
    }).slack_webhook_url;
    const masked = secrets.maskSecretsForRead({
      slack_webhook_url: encrypted,
      email_provider: 'resend',
    });
    expect(masked.slack_webhook_url).toBe('••••••••1234');
    expect(masked.email_provider).toBe('resend');
  });

  test('legacy plaintext secrets are masked too', () => {
    const masked = secrets.maskSecretsForRead({
      slack_webhook_url: 'https://hooks.slack.com/services/T000/B000/OLDSECRET',
    });
    expect(masked.slack_webhook_url).toBe('••••••••CRET');
    expect(masked.slack_webhook_url).not.toContain('hooks.slack.com');
  });
});

// ─── ADM-023 ────────────────────────────────────────────────────────────────

describe('ADM-023 moderation_queue reader', () => {
  test('listContentFlags returns pending flags with pagination', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('FROM moderation_queue q')) {
        return { rows: [{ id: 1, type: 'content_flag', status: 'pending', priority: 'high' }] };
      }
      return { rows: [{ total: 1 }] };
    });
    const res = mockRes();
    await moderationController.listContentFlags(
      { query: { status: 'pending', page: '1', limit: '25' } }, res);

    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ flags: expect.any(Array), total: 1, page: 1, limit: 25 }));
  });

  test('listContentFlags rejects an invalid status', async () => {
    const res = mockRes();
    await moderationController.listContentFlags({ query: { status: 'bogus' } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  test('reviewContentFlag resolves a pending flag', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('UPDATE moderation_queue')) {
        return { rows: [{ id: 5, type: 'content_flag', status: 'resolved' }] };
      }
      if (q.includes('INSERT INTO admin_audit_log')) return { rows: [] };
      return { rows: [], rowCount: 0 };
    });
    const res = mockRes();
    await moderationController.reviewContentFlag(
      { params: { id: '5' }, body: { decision: 'resolved', resolution: 'spam' }, user: { id: 'admin-1' } },
      res);

    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ flag: expect.objectContaining({ status: 'resolved' }) }));
  });

  test('reviewContentFlag 409s when the flag is already decided', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('UPDATE moderation_queue')) return { rows: [] };
      if (q.includes('SELECT id, status FROM moderation_queue')) {
        return { rows: [{ id: 5, status: 'dismissed' }] };
      }
      return { rows: [], rowCount: 0 };
    });
    const res = mockRes();
    await moderationController.reviewContentFlag(
      { params: { id: '5' }, body: { decision: 'resolved' }, user: { id: 'admin-1' } },
      res);

    expect(res.status).toHaveBeenCalledWith(409);
  });

  test('G18-B6: dismissing without a reason is 400 and writes nothing', async () => {
    for (const body of [{ decision: 'dismissed' }, { decision: 'dismissed', resolution: '   ' }]) {
      mockQuery.mockClear();
      const res = mockRes();
      await moderationController.reviewContentFlag(
        { params: { id: '5' }, body, user: { id: 'admin-1' } }, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(mockQuery).not.toHaveBeenCalled();
    }
  });

  test('G18-B6: dismissing with a reason stores it trimmed', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('UPDATE moderation_queue')) {
        return { rows: [{ id: 5, type: 'content_flag', status: 'dismissed' }] };
      }
      return { rows: [], rowCount: 0 };
    });
    const res = mockRes();
    await moderationController.reviewContentFlag(
      { params: { id: '5' }, body: { decision: 'dismissed', resolution: '  Not a violation  ' }, user: { id: 'admin-1' } },
      res);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ flag: expect.objectContaining({ status: 'dismissed' }) }));
    const update = mockQuery.mock.calls.find(([sql]) => String(sql).includes('UPDATE moderation_queue'));
    expect(update[1][1]).toBe('Not a violation');
  });

  test('reviewContentFlag rejects an invalid decision', async () => {
    const res = mockRes();
    await moderationController.reviewContentFlag(
      { params: { id: '5' }, body: { decision: 'ban' }, user: { id: 'admin-1' } },
      res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  test('routes are mounted behind moderate_content', () => {
    const fs = require('fs');
    const src = fs.readFileSync(
      require('path').join(__dirname, '..', 'routes', 'admin.js'), 'utf8');
    expect(src).toContain("router.get('/moderation-flags'");
    expect(src).toContain("router.post('/moderation-flags/:id/review'");
    for (const line of src.split('\n')) {
      if (line.includes('/moderation-flags')) {
        expect(line).toContain("requirePermission('moderate_content')");
      }
    }
  });
});

// ─── Dec 1 audit batch A8: blocking a thread ─────────────────────────────────
describe('Dec 1 audit batch A8: setConversationStatus block hardening', () => {
  const CONV = 'conv-block-1';
  const ADMIN = 'super-1';

  const statusReq = (status, reason) => ({
    params: { id: CONV },
    body: { status, reason },
    user: { id: ADMIN },
    isSuper: true,
    ip: '127.0.0.1',
    headers: {},
  });

  test('blocking without a reason is refused', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: CONV, status: 'active' }] });
    const res = mockRes();
    await conversationsAdminController.setConversationStatus(statusReq('blocked'), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: expect.stringContaining('reason is required'),
    }));
  });

  test('blocking without fresh step-up is refused', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: CONV, status: 'active' }] })
      .mockResolvedValueOnce({ rows: [] }); // no fresh conversation_block event
    const res = mockRes();
    await conversationsAdminController.setConversationStatus(
      statusReq('blocked', 'Harassment in the thread'),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'fresh_auth_required' }));
  });

  test('blocking with a reason and fresh step-up succeeds', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: CONV, status: 'active' }] })
      .mockResolvedValueOnce({ rows: [{ completed_at: new Date().toISOString(), auth_hash: 'h', method: 'totp' }] })
      .mockResolvedValueOnce({ rows: [] }); // UPDATE conversations
    const res = mockRes();
    await conversationsAdminController.setConversationStatus(
      statusReq('blocked', 'Harassment in the thread'),
      res,
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('blocked'),
    }));
    expect(mockQuery.mock.calls.some(([sql, params]) =>
      /UPDATE conversations SET status/.test(sql) && params?.[0] === 'blocked' && params?.[1] === CONV,
    )).toBe(true);
  });
});

// ─── Dec 1 audit batch A15 (D-1131) ─────────────────────────────────────────

describe('Dec 1 audit batch A15: admin conversation list hardening', () => {
  const listReq = (query = {}) => ({
    user: { id: 'super-1', role: 'super_admin' },
    isSuper: true,
    params: {},
    query,
    body: {},
    headers: {},
  });

  const listRows = [{
    id: 'conv-1', status: 'active', last_message_at: '2026-12-01T00:00:00.000Z',
    created_at: '2026-12-01T00:00:00.000Z', job_id: null, business_id: null,
    job_title: null, customer_id: 'c1', customer_name: 'Alice A',
    customer_email: 'alice@example.com', helper_id: 'h1', helper_name: 'Bob B',
    helper_email: 'bob@work.org', message_count: 3,
  }];

  function mockListQuery() {
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      // The list SELECT embeds a COUNT(*) subquery for message_count, so
      // match the count query by its own SELECT shape, not by COUNT(*).
      if (q.includes('SELECT COUNT(*) FROM conversations c')) return { rows: [{ count: '1' }] };
      if (q.includes('FROM conversations c')) return { rows: listRows };
      return { rows: [], rowCount: 0 };
    });
  }

  test('list masks customer and helper emails', async () => {
    mockListQuery();
    const res = mockRes();
    await conversationsAdminController.listConversations(listReq({}), res);
    const payload = res.json.mock.calls[0][0];
    expect(payload.conversations[0].customer_email).toBe('a***@e***.com');
    expect(payload.conversations[0].helper_email).toBe('b***@w***.org');
    expect(payload.conversations[0].customer_name).toBe('Alice A');
  });

  test('list caps limit at 100', async () => {
    mockListQuery();
    const res = mockRes();
    await conversationsAdminController.listConversations(listReq({ limit: '500' }), res);
    const listCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM conversations c'));
    expect(listCall[1][listCall[1].length - 2]).toBe(100);
  });

  test('list escapes LIKE wildcards in the search term', async () => {
    mockListQuery();
    const res = mockRes();
    await conversationsAdminController.listConversations(listReq({ search: '100%_x' }), res);
    const listCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM conversations c'));
    expect(listCall[0]).toContain("ESCAPE '\\'");
    expect(listCall[1][0]).toBe('%100\\%\\_x%');
  });

  test('guest-inquiry query-string reason is rejected', async () => {
    const res = mockRes();
    await conversationsAdminController.getGuestInquiry({
      user: { id: 'super-1', role: 'super_admin' },
      isSuper: true,
      params: { id: 'gs-1' },
      query: { reason: 'investigating a guest complaint' },
      body: {},
      headers: {},
    }, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'break_glass_reason_required' }));
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('guest-inquiry never returns token hashes', async () => {
    // The mock simulates the DB honoring the explicit column list: the
    // row it returns carries no hash fields, because the SQL never asks
    // for them. The SQL assertions below are the real guard.
    const sessionRow = {
      id: 'gs-1', guest_name: 'Guest', guest_email: 'g@example.com',
      guest_token_expires_at: null, verification_status: 'verified',
    };
    mockQuery.mockImplementation(async (sql) => {
      const q = String(sql);
      if (q.includes('guest_profile_chat_inbound')) return { rows: [sessionRow] };
      if (q.includes('INSERT INTO')) return { rows: [{ id: 'log-1' }] };
      return { rows: [], rowCount: 0 };
    });
    const res = mockRes();
    await conversationsAdminController.getGuestInquiry({
      user: { id: 'super-1', role: 'super_admin' },
      isSuper: true,
      params: { id: 'gs-1' },
      query: {},
      body: { reason: 'investigating a guest complaint' },
      headers: {},
    }, res);
    const sessionCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes('guest_profile_chat_inbound'));
    expect(sessionCall[0]).not.toContain('SELECT *');
    expect(sessionCall[0]).not.toContain('guest_access_token_hash');
    expect(sessionCall[0]).not.toContain('guest_history_access_code_hash');
    const payload = res.json.mock.calls[0][0];
    expect(payload.guest_inquiry).not.toHaveProperty('guest_access_token_hash');
    expect(payload.guest_inquiry).not.toHaveProperty('guest_history_access_code_hash');
    expect(payload.guest_inquiry.guest_email).toBe('g@example.com');
  });

  test('list and guest-inquiry routes require the investigate_conversations grant', () => {
    const fs = require('fs');
    const src = fs.readFileSync(
      require('path').join(__dirname, '..', 'routes', 'admin.js'), 'utf8');
    const listLine = src.split('\n').find((l) =>
      l.includes("get('/super/conversations'") && l.includes('listConversations'));
    const guestLine = src.split('\n').find((l) =>
      l.includes("get('/super/guest-inquiries/:id'") && l.includes('getGuestInquiry'));
    expect(listLine).toBeDefined();
    expect(guestLine).toBeDefined();
    expect(listLine).toContain("requirePermission('investigate_conversations')");
    expect(guestLine).toContain("requirePermission('investigate_conversations')");
  });
});

// ─── Dec 1 audit batch B4 (D-1135) ─────────────────────────────────────────

describe('Dec 1 audit batch B4: admin user write routes carry rejectImpersonated + strictLimiter', () => {
  // Route: [method, path] — the audit's ranges, minus the verify route
  // (deleted in A2) and plus the force-logout route in the same span.
  const ROUTES = [
    ['put', '/users/:userId/name'],
    ['put', '/users/:userId/didit-enforcement'],
    ['post', '/users/bulk-ban'],
    ['post', '/users/:userId/ban'],
    ['put', '/users/:userId/role'],
    ['delete', '/users/:userId'],
    ['post', '/users/:userId/cancel-pending-deletion'],
    ['post', '/users/:userId/restore'],
    ['post', '/super/force-logout/:userId'],
    ['post', '/users/:userId/password'],
    ['post', '/users/:userId/notes'],
    ['put', '/users/:userId/notes/:noteId'],
    ['delete', '/users/:userId/notes/:noteId'],
    ['post', '/users/:userId/suspend'],
    ['post', '/users/:userId/restrict'],
    ['post', '/users/:userId/warn'],
    ['post', '/users/:userId/reactivate'],
    ['put', '/users/:userId/profile'],
  ];

  test.each(ROUTES)('%s %s carries both middlewares', (method, path) => {
    const fs = require('fs');
    const src = fs.readFileSync(
      require('path').join(__dirname, '..', 'routes', 'admin.js'), 'utf8');
    const line = src.split('\n').find((l) =>
      l.includes(`router.${method}('${path}'`));
    expect(line).toBeDefined();
    expect(line).toContain('rejectImpersonated');
    expect(line).toContain('strictLimiter');
  });
});

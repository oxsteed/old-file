'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const messageController = require('../controllers/messageController');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'customer-1', first_name: 'Customer', last_name: 'One' };
    next();
  });
  app.get('/api/messages/conversations', messageController.getConversations);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

function convRow(id, total) {
  return {
    id,
    job_id: null,
    customer_id: 'customer-1',
    helper_id: 'helper-1',
    business_id: null,
    status: 'active',
    archived_at: null,
    last_message_at: '2026-10-02T12:00:00.000Z',
    created_at: '2026-10-01T12:00:00.000Z',
    updated_at: '2026-10-02T12:00:00.000Z',
    other_user_name: 'Helper One',
    other_user_id: 'helper-1',
    job_title: null,
    last_message: 'hi',
    last_message_sender_id: 'helper-1',
    helper_business_name: null,
    conversation_business_name: null,
    unread_count: '0',
    _total_count: String(total),
  };
}

beforeEach(() => resetMocks());

describe('getConversations pagination', () => {
  test('returns the paginated envelope with hasMore', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [convRow('c1', 3), convRow('c2', 3)] });

    const res = await request(buildApp()).get('/api/messages/conversations?limit=2');

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.limit).toBe(2);
    expect(res.body.offset).toBe(0);
    expect(res.body.hasMore).toBe(true);
    expect(res.body.conversations).toHaveLength(2);
    // Internal window-function column is stripped from the response
    expect(res.body.conversations[0]).not.toHaveProperty('_total_count');
    expect(res.body.conversations[0].id).toBe('c1');
  });

  test('hasMore is false on the last page', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [convRow('c3', 3)] });

    const res = await request(buildApp()).get('/api/messages/conversations?limit=2&offset=2');

    expect(res.status).toBe(200);
    expect(res.body.hasMore).toBe(false);
    expect(res.body.offset).toBe(2);
  });

  test('defaults to limit 50 and offset 0', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp()).get('/api/messages/conversations');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ conversations: [], total: 0, limit: 50, offset: 0, hasMore: false });
    const params = mockQuery.mock.calls[0][1];
    expect(params[params.length - 2]).toBe(50);
    expect(params[params.length - 1]).toBe(0);
  });

  test('caps limit at 100 and floors offset at 0', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp()).get('/api/messages/conversations?limit=500&offset=-3');

    expect(res.status).toBe(200);
    expect(res.body.limit).toBe(100);
    expect(res.body.offset).toBe(0);
    const params = mockQuery.mock.calls[0][1];
    expect(params[params.length - 2]).toBe(100);
    expect(params[params.length - 1]).toBe(0);
  });

  test('passes limit/offset through to the SQL query', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await request(buildApp()).get('/api/messages/conversations?limit=10&offset=20');

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('LIMIT $');
    expect(sql).toContain('OFFSET $');
    expect(params[params.length - 2]).toBe(10);
    expect(params[params.length - 1]).toBe(20);
  });
});

describe('stable Android conversations continuation', () => {
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
  const snapshot = '2026-12-30 18:30:00.000000+00';
  const created = n => `2026-12-30 18:00:00.${String(n).padStart(6,'0')}+00`;
  const initial = [
    {...convRow(id(1),4), _cursor_at:created(1), _snapshot_at:snapshot,last_message_at:'2026-12-30T18:20:00Z'},
    {...convRow(id(2),4), _cursor_at:created(2), _snapshot_at:snapshot,last_message_at:'2026-12-30T18:19:00Z'},
  ];
  test('preserves first-page recency and walks every remaining thread after unseen live reorder', async()=>{
    mockQuery.mockResolvedValueOnce({rows:initial});
    const app = buildApp();
    const first = await request(app).get('/api/messages/conversations?limit=2&pagination=stable');
    expect(first.status).toBe(200);
    expect(first.body.conversations.map(c=>c.id)).toEqual([id(1),id(2)]);
    expect(first.body.conversations[0]).not.toHaveProperty('_cursor_at');
    expect(first.body.conversations[0]).not.toHaveProperty('_snapshot_at');
    expect(mockQuery.mock.calls[0][0]).toContain('ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC');
    // The unseen oldest thread becomes the most recently active while a
    // new conversation arrives. Stable traversal must still include both
    // previously unseen records, but defer the new one to a refresh.
    const live = [
      ...initial.map(row=>({...row,last_message_at:'2026-12-30T18:00:00Z'})),
      {...convRow(id(3),4),_cursor_at:created(3),_snapshot_at:snapshot,last_message_at:'2026-12-30T18:10:00Z'},
      {...convRow(id(4),4),_cursor_at:created(4),_snapshot_at:snapshot,last_message_at:'2026-12-30T18:59:00Z'},
      {...convRow(id(5),5),_cursor_at:'2026-12-30 18:59:00.000000+00',_snapshot_at:snapshot,last_message_at:'2026-12-30T18:58:00Z'},
    ];
    mockQuery.mockImplementation(async(sql,params)=>{
      // Exercise the actual cursor parameters and query ordering, not an
      // offset fixture. An offset/recent-sort regression fails here.
      expect(sql).toContain("COALESCE(c.created_at,'-infinity'::timestamptz) <= $2::timestamptz");
      expect(sql).toContain('NOT(c.id = ANY($3::uuid[]))');
      expect(sql).toContain("ORDER BY COALESCE(c.created_at,'-infinity'::timestamptz) DESC, c.id DESC");
      expect(params[0]).toBe('customer-1');
      expect(params[1]).toBe(snapshot);
      expect(params[2]).toEqual([id(1),id(2)]);
      const unseen = live.filter(row=>row._cursor_at <= params[1] && !params[2].includes(row.id))
        .sort((a,b)=>b._cursor_at.localeCompare(a._cursor_at)||b.id.localeCompare(a.id));
      if(params.length===7) {
        expect(sql).toContain("(COALESCE(c.created_at,'-infinity'::timestamptz), c.id) < ($4::timestamptz, $5::uuid)");
        const tail = unseen.filter(row=>row._cursor_at<params[3] || (row._cursor_at===params[3]&&row.id<params[4]));
        return { rows:tail.slice(0,params.at(-2)).map(row=>({...row,_total_count:String(tail.length)})) };
      }
      return {rows:unseen.slice(0,params.at(-2)).map(row=>({...row,_total_count:String(unseen.length)}))};
    });
    const second=await request(app).get('/api/messages/conversations').query({limit:1,pagination:'stable',cursor:first.body.nextCursor});
    expect(second.status).toBe(200);
    expect(second.body.conversations.map(c=>c.id)).toEqual([id(4)]);
    expect(second.body.hasMore).toBe(true);
    const third=await request(app).get('/api/messages/conversations').query({limit:1,pagination:'stable',cursor:second.body.nextCursor});
    expect(third.status).toBe(200);
    expect(third.body.conversations.map(c=>c.id)).toEqual([id(3)]);
    expect(third.body.nextCursor).toBeNull();
    expect(new Set([...first.body.conversations,...second.body.conversations,...third.body.conversations].map(c=>c.id)).size).toBe(4);
  });
  test('rejects cursor reused for another scoped business list',async()=>{
    mockQuery.mockResolvedValueOnce({rows:initial});
    const app=buildApp();
    const first=await request(app).get('/api/messages/conversations?limit=2&pagination=stable');
    const calls=mockQuery.mock.calls.length;
    const wrong=await request(app).get('/api/messages/conversations').query({business_id:15,cursor:first.body.nextCursor});
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('invalid_history_cursor');
    expect(mockQuery.mock.calls).toHaveLength(calls);
  });
});

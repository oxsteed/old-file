'use strict';

/**
 * Support case seam (2026-12-24): the agent workspace (support_conversations)
 * and the admin ticket queue + SLA sweeper (support_tickets) held two
 * records for one case with no sync, so a case claimed and resolved in
 * the workspace kept breaching its SLA as an open, unclaimed ticket
 * (ticket #1001). These tests pin the mirror contract of
 * supportCaseSyncService with a mocked db:
 *  - conversation claim claims the linked open, unassigned ticket;
 *  - conversation resolve/close moves the linked ticket, carrying the
 *    resolution summary;
 *  - conversation reopen reopens a resolved/closed ticket;
 *  - ticket claim marks the linked conversation in progress;
 *  - ticket resolve/close moves the linked conversation;
 *  - no link is a quiet no-op, and a db failure never throws (fail-soft).
 */

const sync = require('../services/supportCaseSyncService');

function mockDb(handler) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params) => {
      calls.push({ sql, params });
      return handler(sql, params);
    }),
  };
}

const LINKED = { rows: [{ support_ticket_id: 'ticket-1' }] };
const LINKED_CONV = { rows: [{ id: 'conv-1' }] };
const NO_LINK = { rows: [] };

describe('supportCaseSyncService', () => {
  test('conversation claim claims the linked open unassigned ticket', async () => {
    const db = mockDb((sql) => (sql.includes('SELECT support_ticket_id') ? LINKED : { rows: [], rowCount: 1 }));
    const out = await sync.mirrorConversationClaim(db, 'conv-1', 'user-9');
    expect(out).toEqual({ mirrored: true, ticketId: 'ticket-1' });
    const update = db.calls.find((c) => c.sql.includes('UPDATE support_tickets'));
    expect(update.sql).toContain('assigned_to IS NULL');
    expect(update.sql).toContain("status NOT IN ('resolved', 'closed')");
    expect(update.params[1]).toBe('user-9');
    expect(JSON.parse(update.params[2]).case_sync_via).toBe('conversation_claim');
  });

  test('conversation claim is a no-op without a link', async () => {
    const db = mockDb(() => NO_LINK);
    const out = await sync.mirrorConversationClaim(db, 'conv-x', 'user-9');
    expect(out.mirrored).toBe(false);
    expect(db.calls.filter((c) => c.sql.includes('UPDATE'))).toHaveLength(0);
  });

  test('conversation resolve carries the summary onto the ticket', async () => {
    const db = mockDb((sql) => (sql.includes('SELECT support_ticket_id') ? LINKED : { rows: [], rowCount: 1 }));
    const out = await sync.mirrorConversationStatus(db, 'conv-1', 'resolved', { resolutionSummary: 'Refund issued' });
    expect(out.mirrored).toBe(true);
    const update = db.calls.find((c) => c.sql.includes('UPDATE support_tickets'));
    expect(update.params[1]).toBe('resolved');
    const stamp = JSON.parse(update.params[2]);
    expect(stamp.resolution_summary).toBe('Refund issued');
    expect(stamp.closed_via).toBe('linked_conversation');
  });

  test('conversation reopen reopens a closed ticket and clears the assignee', async () => {
    const db = mockDb((sql) => (sql.includes('SELECT support_ticket_id') ? LINKED : { rows: [], rowCount: 1 }));
    const out = await sync.mirrorConversationStatus(db, 'conv-1', 'reopened', {});
    expect(out.mirrored).toBe(true);
    const update = db.calls.find((c) => c.sql.includes('UPDATE support_tickets'));
    expect(update.sql).toContain('assigned_to = NULL');
    expect(update.sql).toContain("status IN ('resolved', 'closed')");
  });

  test('ticket claim marks the linked conversation in progress', async () => {
    const db = mockDb((sql) => {
      if (sql.includes('SELECT id FROM support_conversations')) return LINKED_CONV;
      if (sql.includes('SELECT id FROM support_agents')) return { rows: [{ id: 'agent-3' }] };
      return { rows: [], rowCount: 1 };
    });
    const out = await sync.mirrorTicketClaim(db, 'ticket-1', 'user-9');
    expect(out).toEqual({ mirrored: true, conversationId: 'conv-1' });
    const update = db.calls.find((c) => c.sql.includes('UPDATE support_conversations'));
    expect(update.sql).toContain("'in_progress'");
    expect(update.params[1]).toBe('agent-3');
  });

  test('ticket close moves the linked conversation and carries its summary', async () => {
    const db = mockDb((sql) => {
      if (sql.includes('UPDATE support_conversations')) return { rows: [], rowCount: 1 };
      if (sql.includes('SELECT id FROM support_conversations')) return LINKED_CONV;
      if (sql.includes('resolution_summary')) return { rows: [{ summary: 'Done in admin' }] };
      return { rows: [], rowCount: 1 };
    });
    const out = await sync.mirrorTicketStatus(db, 'ticket-1', 'closed');
    expect(out.mirrored).toBe(true);
    const update = db.calls.find((c) => c.sql.includes('UPDATE support_conversations'));
    expect(update.params[1]).toBe('closed');
    expect(update.params[2]).toBe('Done in admin');
  });

  test('a db failure never throws (fail-soft)', async () => {
    const db = { query: jest.fn(async () => { throw new Error('db down'); }) };
    await expect(sync.mirrorConversationClaim(db, 'c', 'u')).resolves.toEqual({ mirrored: false, failed: true });
    await expect(sync.mirrorConversationStatus(db, 'c', 'resolved', {})).resolves.toEqual({ mirrored: false, failed: true });
    await expect(sync.mirrorTicketClaim(db, 't', 'u')).resolves.toEqual({ mirrored: false, failed: true });
    await expect(sync.mirrorTicketStatus(db, 't', 'closed')).resolves.toEqual({ mirrored: false, failed: true });
  });
});

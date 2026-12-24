'use strict';

/**
 * __tests__/supportCaseUnification.db.test.js
 *
 * One Door, One Case, Phase 1 gates against the REAL migrated schema:
 *  - the cutover migration turns a ticket into a case with number, area,
 *    SLA clock and messages intact
 *  - a linked ticket/conversation pair merges onto the conversation
 *  - a restaurant support case becomes a food_restaurant case whose
 *    first message is the case description
 *  - createSupportCase writes the one case shape and replays safely
 *
 * The migration file is re-executed over seeded legacy rows; every
 * statement in it is idempotent by design (guards + NOT EXISTS), which
 * this test also proves by running it twice.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('Case unification fixtures require the disposable statement test database');
  }
  process.env.DATABASE_URL = url;
}
jest.unmock('pg');
jest.unmock('../db');
const db = require('../db');
const { createSupportCase } = require('../services/supportCaseService');

const describeDb = url ? describe : describe.skip;
const MIGRATION_SQL = fs.readFileSync(
  path.join(__dirname, '..', 'migrations', '20261224060000_support_case_unification_phase1.sql'),
  'utf8',
);
const marker = crypto.randomBytes(5).toString('hex');

describeDb('support case unification (Phase 1)', () => {
  let userId;
  let ticketId;
  let ticketNumber;
  let linkedTicketId;
  let linkedConversationId;
  let restaurantCaseId;

  beforeAll(async () => {
    const user = await db.query(
      `INSERT INTO users (email, password_hash, first_name, last_name)
       VALUES ($1, 'x', 'Case', 'Fixture') RETURNING id`,
      [`case-fixture-${marker}@example.com`],
    );
    userId = user.rows[0].id;

    // A standalone ticket with two messages.
    const ticket = await db.query(
      `INSERT INTO support_tickets
         (user_id, name, email, subject, category, priority, status,
          sla_due_at, client_request_id)
       VALUES ($1, 'Case Fixture', $2, 'Charged twice', 'billing', 'high',
               'open', now() - interval '1 hour', $3)
       RETURNING id, ticket_number`,
      [userId, `case-fixture-${marker}@example.com`, crypto.randomUUID()],
    );
    ticketId = ticket.rows[0].id;
    ticketNumber = ticket.rows[0].ticket_number;
    await db.query(
      `INSERT INTO support_messages (ticket_id, sender_id, sender_name, sender_email, content)
       VALUES ($1, $2, 'Case Fixture', $3, 'I was charged twice for the same job'),
              ($1, NULL, 'Support', 'support@oxsteed.com', 'We are looking into it')`,
      [ticketId, userId, `case-fixture-${marker}@example.com`],
    );
    // Mark the second message as staff-authored.
    await db.query(
      `UPDATE support_messages SET is_from_admin = TRUE
        WHERE ticket_id = $1 AND sender_name = 'Support'`,
      [ticketId],
    );

    // A linked pair: conversation + ticket joined by support_ticket_id.
    const conv = await db.query(
      `INSERT INTO support_conversations
         (business_id, customer_id, subject, category, priority, status)
       VALUES (NULL, $1, 'Linked chat', 'general', 'normal', 'open')
       RETURNING id`,
      [userId],
    );
    linkedConversationId = conv.rows[0].id;
    const linkedTicket = await db.query(
      `INSERT INTO support_tickets
         (user_id, name, email, subject, category, priority, status, sla_due_at)
       VALUES ($1, 'Case Fixture', $2, 'Linked chat', 'general', 'normal',
               'open', now() + interval '20 hours')
       RETURNING id, ticket_number`,
      [userId, `case-fixture-${marker}@example.com`],
    );
    linkedTicketId = linkedTicket.rows[0].id;
    await db.query(
      `UPDATE support_conversations SET support_ticket_id = $1 WHERE id = $2`,
      [linkedTicketId, linkedConversationId],
    );

    // A restaurant support case.
    const business = await db.query(
      `INSERT INTO businesses (business_name, user_id) VALUES ($1, $2) RETURNING id`,
      [`Case Fixture Foods ${marker}`, userId],
    );
    const brand = await db.query(
      `INSERT INTO restaurant_brands (name, slug) VALUES ($1, $2) RETURNING id`,
      [`Case Fixture Brand ${marker}`, `case-fixture-${marker}`],
    );
    const restaurant = await db.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, brand_id)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [business.rows[0].id, userId, `Case Fixture Foods ${marker}`, brand.rows[0].id],
    );
    const rcase = await db.query(
      `INSERT INTO restaurant_support_cases
         (public_case_number, restaurant_id, customer_user_id, issue_type,
          title, description, status, priority)
       VALUES ($1, $2, $3, 'missing_item', 'Missing fries',
               'The fries never arrived', 'awaiting_customer', 'normal')
       RETURNING id`,
      [`OXS-FIX-${marker}`, restaurant.rows[0].id, userId],
    );
    restaurantCaseId = rcase.rows[0].id;

    // Run the cutover twice: the second pass must change nothing.
    await db.query(MIGRATION_SQL);
    await db.query(MIGRATION_SQL);
  });

  afterAll(async () => {
    // Conversation deletes can trip the append-only lifecycle-events
    // guard; the established suite pattern tolerates that in cleanup.
    const clean = async (sql, params) => { try { await db.query(sql, params); } catch (_) { /* tolerated */ } };
    await clean(`DELETE FROM support_conversation_messages WHERE conversation_id IN
      (SELECT id FROM support_conversations WHERE support_ticket_id IN ($1, $2))`, [ticketId, linkedTicketId]);
    await clean(`DELETE FROM support_conversations WHERE support_ticket_id IN ($1, $2)`, [ticketId, linkedTicketId]);
    await clean(`DELETE FROM support_conversation_messages WHERE conversation_id IN
      (SELECT id FROM support_conversations WHERE linked_type = 'restaurant_support_case' AND linked_id = $1)`, [String(restaurantCaseId)]);
    await clean(`DELETE FROM support_conversations WHERE linked_type = 'restaurant_support_case' AND linked_id = $1`, [String(restaurantCaseId)]);
    await clean(`DELETE FROM support_messages WHERE ticket_id IN ($1, $2)`, [ticketId, linkedTicketId]);
    await clean(`DELETE FROM support_tickets WHERE id IN ($1, $2)`, [ticketId, linkedTicketId]);
    await clean(`DELETE FROM restaurant_support_cases WHERE id = $1`, [restaurantCaseId]);
    await clean(`DELETE FROM food_restaurants WHERE display_name = $1`, [`Case Fixture Foods ${marker}`]);
    await clean(`DELETE FROM restaurant_brands WHERE slug = $1`, [`case-fixture-${marker}`]);
    await clean(`DELETE FROM businesses WHERE business_name = $1`, [`Case Fixture Foods ${marker}`]);
    await clean(`DELETE FROM users WHERE id = $1`, [userId]);
    await db.end().catch(() => {});
  });

  test('a ticket becomes a case with number, area, SLA and messages intact', async () => {
    const { rows } = await db.query(
      `SELECT * FROM support_conversations WHERE support_ticket_id = $1`,
      [ticketId],
    );
    expect(rows).toHaveLength(1);
    const supportCase = rows[0];
    expect(supportCase.case_number).toBe(ticketNumber);
    expect(supportCase.area).toBe('money_credit');
    expect(supportCase.priority).toBe('high');
    expect(supportCase.status).toBe('open');
    expect(supportCase.sla_due_at).not.toBeNull();
    expect(supportCase.customer_id).toBe(userId);

    const messages = await db.query(
      `SELECT content, is_agent FROM support_conversation_messages
        WHERE conversation_id = $1 ORDER BY created_at`,
      [supportCase.id],
    );
    expect(messages.rows.map((m) => m.content)).toEqual([
      'I was charged twice for the same job',
      'We are looking into it',
    ]);
    expect(messages.rows[1].is_agent).toBe(true);
  });

  test('a linked pair merges onto the conversation with the ticket number and SLA', async () => {
    const { rows } = await db.query(
      `SELECT * FROM support_conversations WHERE id = $1`,
      [linkedConversationId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].sla_due_at).not.toBeNull();
    const ticket = await db.query(
      `SELECT ticket_number FROM support_tickets WHERE id = $1`,
      [linkedTicketId],
    );
    expect(rows[0].case_number).toBe(ticket.rows[0].ticket_number);
    // And no second case was created for the same ticket.
    const dupes = await db.query(
      `SELECT COUNT(*)::int AS n FROM support_conversations WHERE support_ticket_id = $1`,
      [linkedTicketId],
    );
    expect(dupes.rows[0].n).toBe(1);
  });

  test('a restaurant case becomes a food case with the description as first message', async () => {
    const { rows } = await db.query(
      `SELECT * FROM support_conversations
        WHERE linked_type = 'restaurant_support_case' AND linked_id = $1`,
      [String(restaurantCaseId)],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].area).toBe('food_restaurant');
    expect(rows[0].status).toBe('waiting_for_customer');
    expect(rows[0].case_number).toBeGreaterThan(0);
    const messages = await db.query(
      `SELECT content FROM support_conversation_messages WHERE conversation_id = $1`,
      [rows[0].id],
    );
    expect(messages.rows.map((m) => m.content)).toEqual(['The fries never arrived']);
  });

  test('createSupportCase writes the one case shape and replays safely', async () => {
    const clientRequestId = crypto.randomUUID();
    const first = await createSupportCase(db, {
      userId,
      message: 'My payout is missing\nIt has been three days',
      area: 'money_credit',
      priority: 'high',
      clientRequestId,
      clientMessageId: clientRequestId,
    });
    expect(first.caseNumber).toBeGreaterThan(0);
    expect(first.replayed).toBe(false);

    const stored = await db.query(
      `SELECT * FROM support_conversations WHERE id = $1`,
      [first.id],
    );
    expect(stored.rows[0].subject).toBe('My payout is missing');
    expect(stored.rows[0].area).toBe('money_credit');
    const due = new Date(stored.rows[0].sla_due_at).getTime();
    expect(due - Date.now()).toBeGreaterThan(3.5 * 60 * 60 * 1000);
    expect(due - Date.now()).toBeLessThan(4.5 * 60 * 60 * 1000);

    const replay = await createSupportCase(db, {
      userId,
      message: 'My payout is missing\nIt has been three days',
      area: 'money_credit',
      priority: 'high',
      clientRequestId,
      clientMessageId: clientRequestId,
    });
    expect(replay.id).toBe(first.id);
    expect(replay.replayed).toBe(true);
    const messages = await db.query(
      `SELECT COUNT(*)::int AS n FROM support_conversation_messages WHERE conversation_id = $1`,
      [first.id],
    );
    expect(messages.rows[0].n).toBe(1);

    await db.query(`DELETE FROM support_conversation_messages WHERE conversation_id = $1`, [first.id]);
    try { await db.query(`DELETE FROM support_conversations WHERE id = $1`, [first.id]); } catch (_) { /* lifecycle guard tolerated */ }
  });
});

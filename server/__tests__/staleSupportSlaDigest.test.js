'use strict';

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn(async () => ({ success: true })),
  sendEmailBatch: jest.fn(async () => [{ id: 'synthetic-provider' }]),
}));
jest.mock('../controllers/emailPreferencesController', () => ({ generateUnsubscribeToken: jest.fn(async () => null) }));
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { processEmailDigest, processSingleUserDigest } = require('../jobs/emailDigestBatch');
const { sendEmail, sendEmailBatch } = require('../utils/email');
const { generateUnsubscribeToken } = require('../controllers/emailPreferencesController');
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const owner = uuid(1), other = uuid(2), agent = uuid(3), otherAgent = uuid(4);
const modulePath = process.env.PGLITE_MODULE;
const statementUrl = process.env.STATEMENT_TEST_DATABASE_URL || '';
function nativeTestConfig() {
  if (!statementUrl) {
    if (!modulePath && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
      throw new Error('A disposable statement database is required for SLA digest tests');
    }
    return null;
  }
  const url = new URL(statementUrl);
  if (process.env.NODE_ENV !== 'test'
      || !['postgres:', 'postgresql:'].includes(url.protocol)
      || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      || url.pathname !== '/credit_statement_test'
      || url.hash || [...url.searchParams].some(([key, value]) => key !== 'sslmode' || value !== 'disable')) {
    throw new Error('SLA digest native tests require the exact loopback credit_statement_test database');
  }
  return {
    host: url.hostname === '[::1]' ? '::1' : url.hostname,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: 'credit_statement_test',
    ssl: false,
    connectionTimeoutMillis: 5000,
  };
}
const nativeConfig = nativeTestConfig();
const migration = name => fs.readFileSync(path.join(__dirname, '../migrations', name), 'utf8');

async function isolatedPostgres() {
  if (modulePath) {
    const { PGlite } = require(modulePath);
    return new PGlite();
  }
  const { Client } = jest.requireActual('pg');
  const schema = 'sla_digest_test_' + require('crypto').randomBytes(12).toString('hex');
  const client = new Client(nativeConfig);
  let created = false;
  try {
    await client.connect();
    await client.query(`CREATE SCHEMA "${schema}"`);
    created = true;
    // No public fallback. Every expression in the production job is
    // resolved on one pinned client against our exclusively owned schema.
    await client.query(`SET search_path TO "${schema}", pg_catalog`);
    return {
      exec: sql => client.query(sql),
      query: (sql, params) => client.query(sql, params),
      close: async () => {
        try { await client.query(`DROP SCHEMA "${schema}" CASCADE`); }
        finally { await client.end(); }
      },
    };
  } catch (error) {
    try { if (created) await client.query(`DROP SCHEMA "${schema}" CASCADE`); }
    finally { await client.end(); }
    throw error;
  }
}

async function fixture() {
  const pg = await isolatedPostgres();
  try {
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,email text,first_name text,preferred_language text,deleted_at timestamptz);
    CREATE TABLE notifications(id bigserial PRIMARY KEY,user_id uuid,type text NOT NULL,title text NOT NULL,body text NOT NULL,data jsonb,created_at timestamptz DEFAULT NOW());
    CREATE TABLE notification_preferences(user_id uuid PRIMARY KEY,email_frequency text,unsubscribe_all bool,email_notifications bool);
    CREATE TABLE notification_type_opt_outs(user_id uuid,notification_type text,channel text);
    CREATE TABLE businesses(id integer PRIMARY KEY,deleted_at timestamptz);
    CREATE TABLE support_employers(id uuid PRIMARY KEY,kind text,business_id integer);
    CREATE TABLE support_agents(id uuid PRIMARY KEY,business_id integer,user_id uuid,employer_id uuid,status text);
    CREATE TABLE support_conversations(id uuid PRIMARY KEY,business_id integer,agent_id uuid,case_number integer UNIQUE,status text,sla_due_at timestamptz,reopened_at timestamptz,assigned_at timestamptz);`);
  const original = migration('135_email_frequency_preferences.sql');
  await pg.exec(original.slice(original.indexOf('CREATE TABLE IF NOT EXISTS email_digest_queue')));
  await pg.exec(migration('899_email_digest_payloads.sql'));
  await pg.exec(migration('20261114100000_email_digest_queue_dead_letter.sql'));
  await pg.query("INSERT INTO users VALUES($1,'owner@example.test','Owner','en',NULL),($2,'other@example.test','Other','en',NULL)", [owner, other]);
  await pg.query("INSERT INTO notification_preferences VALUES($1,'daily',false,true),($2,'weekly',false,true)", [owner, other]);
  await pg.query("INSERT INTO businesses VALUES(10,NULL),(11,NULL),(12,NOW())");
  await pg.query("INSERT INTO support_employers VALUES($1,'business',10),($2,'platform',NULL),($3,'business',11),($4,'helper',NULL)", [uuid(101), uuid(102), uuid(103), uuid(104)]);
  await pg.query("INSERT INTO support_agents VALUES($1,10,$2,$3,'active'),($4,10,$5,$3,'active'),($6,NULL,$2,$7,'active'),($8,11,$2,$9,'active'),($10,10,$2,$3,'inactive'),($11,NULL,$2,$12,'active')",
    [agent, owner, uuid(101), otherAgent, other, uuid(5), uuid(102), uuid(6), uuid(103), uuid(7), uuid(8), uuid(104)]);
  db.query.mockImplementation(async (sql, params) => {
    const result = await pg.query(sql, params);
    return { ...result, rowCount: result.affectedRows ?? result.rowCount ?? result.rows.length };
  });
  sendEmail.mockClear();
  sendEmailBatch.mockClear();
  generateUnsubscribeToken.mockReset().mockResolvedValue(null);
  return pg;
  } catch (error) {
    await pg.close();
    throw error;
  }
}
async function addCase(pg, n, status = 'open', assignee = null, due = 'NOW() - INTERVAL \'1 hour\'') {
  await pg.query(`INSERT INTO support_conversations(id,business_id,agent_id,case_number,status,sla_due_at) VALUES($1,10,$2,$3,$4,${due})`, [uuid(n), assignee, n, status]);
}
async function queue(pg, type, body, data, { sent = false, standalone = false } = {}) {
  let notificationId = null;
  if (!standalone) {
    const { rows: [n] } = await pg.query("INSERT INTO notifications(user_id,type,title,body,data) VALUES($1,$2,'Fixture title',$3,$4::jsonb) RETURNING id",
      [owner, type, body, JSON.stringify(data)]);
    notificationId = n.id;
  }
  const { rows: [q] } = await pg.query("INSERT INTO email_digest_queue(user_id,notification_id,digest_type,notification_type,title,body,sent_at,delivery_key) VALUES($1,$2,'daily',$3,'Fixture title',$4,CASE WHEN $5 THEN NOW() END,$6) RETURNING id",
    [owner, notificationId, type, body, sent, standalone ? 'synthetic-' + body : null]);
  return { notificationId, queueId: q.id };
}
const pgTest = modulePath || nativeConfig ? test : test.skip;
pgTest('actual PostgreSQL SQL excludes claimed, terminal, future, unknown, misassigned and email-only SLA while preserving active and unrelated rows/history', async () => {
  const pg = await fixture();
  try {
    await addCase(pg, 10); await addCase(pg, 11, 'open', agent); await addCase(pg, 12, 'resolved');
    await addCase(pg, 13, 'open', null, "NOW() + INTERVAL '1 hour'");
    await addCase(pg, 14, 'in_progress', agent); await addCase(pg, 15, 'in_progress', otherAgent);
    await addCase(pg, 16, 'closed', agent); await addCase(pg, 17, 'merged', agent);
    await queue(pg, 'support_sla_breach', 'Active claim', { supportCaseId: uuid(10), caseNumber: 10 });
    await queue(pg, 'support_sla_breach', 'Active legacy ticket', { supportTicketId: uuid(900), ticketNumber: 10 });
    await queue(pg, 'support_conversation_sla_breach', 'Active assigned conversation', { conversationId: uuid(14) });
    await queue(pg, 'unrelated_notice', 'Unrelated update', { anything: 'other' });
    const obsolete = [
      await queue(pg, 'support_sla_breach', 'Claimed obsolete', { supportCaseId: uuid(11), caseNumber: 11 }),
      await queue(pg, 'support_sla_breach', 'Resolved obsolete', { supportCaseId: uuid(12), caseNumber: 12 }),
      await queue(pg, 'support_sla_breach', 'Future obsolete', { supportCaseId: uuid(13), caseNumber: 13 }),
      await queue(pg, 'support_sla_breach', 'Conflicting obsolete', { supportCaseId: uuid(10), caseNumber: 11 }),
      await queue(pg, 'support_sla_breach', 'Malformed obsolete', { supportCaseId: 'not-a-uuid', ticketNumber: 10 }),
      await queue(pg, 'support_sla_breach', 'Overlong obsolete', { ticketNumber: '999999999999999999999999999' }),
      await queue(pg, 'support_conversation_sla_breach', 'Reassigned obsolete', { conversationId: uuid(15) }),
      await queue(pg, 'support_conversation_sla_breach', 'Closed obsolete', { conversationId: uuid(16) }),
      await queue(pg, 'support_conversation_sla_breach', 'Merged obsolete', { conversationId: uuid(17) }),
      await queue(pg, 'support_sla_breach', 'Email-only obsolete', null, { standalone: true }),
    ];
    const sent = await queue(pg, 'support_sla_breach', 'Already sent history', { supportCaseId: uuid(12) }, { sent: true });
    expect(await processSingleUserDigest(owner, 'daily')).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const message = sendEmail.mock.calls[0][0];
    for (const present of ['Active claim', 'Active legacy ticket', 'Active assigned conversation', 'Unrelated update']) {
      expect(message.text).toContain(present); expect(message.html).toContain(present);
    }
    expect(message.text).not.toMatch(/obsolete|Already sent history/);
    expect(message.html).not.toMatch(/obsolete|Already sent history/);
    const { rows: queueRows } = await pg.query('SELECT id,sent_at FROM email_digest_queue ORDER BY id');
    expect(queueRows).toHaveLength(5);
    expect(queueRows.every(row => row.sent_at)).toBe(true);
    expect(queueRows.some(row => String(row.id) === String(sent.queueId))).toBe(true);
    const { rows: history } = await pg.query('SELECT id FROM notifications');
    expect(obsolete.filter(row => row.notificationId).every(row => history.some(n => String(n.id) === String(row.notificationId)))).toBe(true);
  } finally { await pg.close(); }
}, 30000);

pgTest('batch rechecks immediately before provider, reshapes mixed digest and does not mark a newly obsolete row sent', async () => {
  const pg = await fixture();
  try {
    await addCase(pg, 21); await addCase(pg, 22);
    const stale = await queue(pg, 'support_sla_breach', 'Stale during preparation', { supportCaseId: uuid(21), caseNumber: 21 });
    await queue(pg, 'support_sla_breach', 'Still active', { supportCaseId: uuid(22), caseNumber: 22 });
    await queue(pg, 'ordinary', 'Other digest item', {});
    generateUnsubscribeToken.mockImplementationOnce(async () => {
      await pg.query("UPDATE support_conversations SET agent_id=$1 WHERE id=$2", [agent, uuid(21)]);
      return null;
    });
    expect(await processEmailDigest('daily')).toEqual({ processed: 1, failed: 0 });
    expect(sendEmailBatch).toHaveBeenCalledTimes(1);
    const [message] = sendEmailBatch.mock.calls[0][0];
    expect(message.text).toContain('Still active'); expect(message.text).toContain('Other digest item');
    expect(message.text).not.toContain('Stale during preparation');
    expect(message.html).not.toContain('Stale during preparation');
    expect((await pg.query('SELECT id FROM email_digest_queue WHERE id=$1', [stale.queueId])).rows).toHaveLength(0);
    expect((await pg.query('SELECT id FROM notifications WHERE id=$1', [stale.notificationId])).rows).toHaveLength(1);
    expect((await pg.query('SELECT id FROM email_digest_queue WHERE sent_at IS NOT NULL')).rows).toHaveLength(2);
  } finally { await pg.close(); }
}, 30000);

pgTest('platform and business employer standing and current claim/assignment episode are authoritative', async () => {
  const pg = await fixture();
  try {
    await addCase(pg, 31, 'in_progress', uuid(5)); // platform agent, business case
    await addCase(pg, 32, 'in_progress', uuid(5)); // platform agent, platform case
    await pg.query('UPDATE support_conversations SET business_id=NULL WHERE id=$1', [uuid(32)]);
    await addCase(pg, 33, 'in_progress', uuid(6)); // wrong business employer
    await addCase(pg, 34, 'in_progress', uuid(7)); // inactive employer agent
    await addCase(pg, 35, 'in_progress', uuid(8)); // helper-only employer
    await pg.query('UPDATE support_conversations SET business_id=NULL WHERE id=$1', [uuid(35)]);
    await addCase(pg, 36, 'in_progress', uuid(5)); // deleted business
    await pg.query('UPDATE support_conversations SET business_id=12 WHERE id=$1', [uuid(36)]);
    await addCase(pg, 37); await addCase(pg, 38, 'in_progress', agent);
    await pg.query("UPDATE support_conversations SET reopened_at=NOW()-INTERVAL '1 hour' WHERE id=$1", [uuid(37)]);
    await pg.query("UPDATE support_conversations SET assigned_at=NOW()-INTERVAL '1 hour' WHERE id=$1", [uuid(38)]);

    await queue(pg, 'support_conversation_sla_breach', 'Platform cross-business current', { conversationId: uuid(31) });
    await queue(pg, 'support_conversation_sla_breach', 'Platform NULL current', { conversationId: uuid(32) });
    for (const [n, body] of [[33,'Wrong employer obsolete'], [34,'Inactive obsolete'], [35,'Helper-only obsolete'], [36,'Deleted business obsolete']]) {
      await queue(pg, 'support_conversation_sla_breach', body, { conversationId: uuid(n) });
    }
    const previousClaim = await queue(pg, 'support_sla_breach', 'Previous episode obsolete', { supportCaseId: uuid(37), caseNumber: 37 });
    const previousAssignment = await queue(pg, 'support_conversation_sla_breach', 'Previous assignment obsolete', { conversationId: uuid(38) });
    await pg.query("UPDATE notifications SET created_at=NOW()-INTERVAL '2 hours' WHERE id=ANY($1::bigint[])", [[previousClaim.notificationId, previousAssignment.notificationId]]);
    await queue(pg, 'support_sla_breach', 'Delayed old round obsolete', {
      supportCaseId: uuid(37), caseNumber: 37, escalationRound: new Date(Date.now()-2*60*60*1000).toISOString(),
    });
    await queue(pg, 'support_sla_breach', 'Current claim episode', { supportCaseId: uuid(37), caseNumber: 37 });
    await queue(pg, 'support_sla_breach', 'Current claim round', {
      supportCaseId: uuid(37), caseNumber: 37, escalationRound: new Date().toISOString(),
    });
    await queue(pg, 'support_sla_breach', 'Current legacy non-date round', {
      supportCaseId: uuid(37), caseNumber: 37, escalationRound: '2026-99-99T00:00:00.000Z',
    });
    await queue(pg, 'support_conversation_sla_breach', 'Current assignment episode', { conversationId: uuid(38) });
    expect(await processSingleUserDigest(owner,'daily')).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const message=sendEmail.mock.calls[0][0];
    for(const body of ['Platform cross-business current','Platform NULL current','Current claim episode','Current claim round','Current legacy non-date round','Current assignment episode']) {
      expect(message.text).toContain(body); expect(message.html).toContain(body);
    }
    expect(message.text).not.toContain('obsolete');
    expect(message.html).not.toContain('obsolete');
  } finally { await pg.close(); }
}, 30000);

test('a failed SLA freshness lookup leaves SLA queued and still delivers unrelated notice only', async () => {
  sendEmail.mockClear();
  generateUnsubscribeToken.mockReset().mockResolvedValue(null);
  const now = new Date().toISOString();
  db.query.mockImplementation(async sql => {
    if (sql.includes('FROM users WHERE id =')) return { rows: [{ email: 'owner@example.test', first_name: 'Owner', preferred_language: 'en' }] };
    if (sql.includes('LEFT JOIN notifications') && !sql.includes('WITH candidate')) return { rows: [
      { id: 1, type: 'support_sla_breach', title: 'Unknown SLA', body: 'Do not deliver', created_at: now },
      { id: 2, type: 'ordinary', title: 'Unrelated', body: 'Keep this notice', created_at: now },
    ] };
    if (sql.includes('WITH candidate')) throw new Error('synthetic freshness lookup failure');
    return { rows: [] };
  });
  expect(await processSingleUserDigest(owner, 'daily')).toBe(true);
  expect(sendEmail).toHaveBeenCalledTimes(1);
  expect(sendEmail.mock.calls[0][0].text).toContain('Keep this notice');
  expect(sendEmail.mock.calls[0][0].text).not.toContain('Do not deliver');
  expect(db.query.mock.calls.filter(([sql]) => sql.includes('SET sent_at = CURRENT_TIMESTAMP')).at(-1)[1]).toEqual([[2]]);
});

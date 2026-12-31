'use strict';

// Run the actual read service against PostgreSQL. Explicit synthetic IDs
// straddle a power of ten without touching the real append-only table or
// global sequence. A connection-local temp table keeps the fixture private.
jest.unmock('pg');
jest.unmock('../db');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');
const database = disposableDatabaseOptIn('CUSTOMER360_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;
const describeDatabase = database ? describe : describe.skip;

test('pagination regression requires an explicit disposable database opt-in', () => {
  expect(database === '' || database.includes('/credit_statement_test')).toBe(true);
});

describeDatabase('customer360 numeric event cursors', () => {
  let pool;
  let client;
  let querySpy;
  let events;
  const customer = '97d5c296-0db4-46aa-83cf-cf9839850ca3';
  beforeAll(async () => {
    pool = require('../db');
    events = require('../services/customer360Events');
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query(`CREATE TEMP TABLE customer_events (
      id bigint PRIMARY KEY, customer_id uuid NOT NULL, occurred_at timestamptz NOT NULL,
      recorded_at timestamptz NOT NULL, source text, event_type text, actor_type text,
      actor_id uuid, entity_type text, entity_id text, changes jsonb, event_hash text
    ) ON COMMIT DROP`);
    await client.query(`INSERT INTO customer_events SELECT n,$1,'2026-01-01T12:00:00Z'::timestamptz,
      '2026-01-01T12:00:00Z'::timestamptz,'support','support_ticket.change','customer',
      $1,'support_ticket','T1',jsonb_build_object('status',jsonb_build_object('to',n::text)),'fixture'
      FROM unnest(ARRAY[98,99,100]) AS n`, [customer]);
    querySpy = jest.spyOn(pool, 'query').mockImplementation((...args) => client.query(...args));
  });
  afterAll(async () => {
    querySpy?.mockRestore();
    if (client) { await client.query('ROLLBACK'); client.release(); }
    await pool?.end();
  });
  test('numeric descending cursor returns every row exactly once across decimal boundary', async () => {
    const filter = events.eventFilters({ limit: '2' });
    const first = await events.listEvents(customer, filter, ['support']);
    expect(first.events.map((event) => event.id)).toEqual(['100','99']);
    expect(first.nextBefore).toBe('99');
    const second = await events.listEvents(customer, { ...filter, before: first.nextBefore }, ['support']);
    expect(second.events.map((event) => event.id)).toEqual(['98']);
    expect(second.nextBefore).toBeNull();
  });
  test('replay with equal timestamps folds changes in numeric event ID order', async () => {
    const replay = await events.replay(customer, { entityType:'support_ticket', entityId:'T1', at:'2026-01-01T12:00:00Z' }, ['support']);
    expect(replay.steps.map((step) => step.id)).toEqual(['98','99','100']);
    expect(replay.state.status).toBe('100');
  });
});

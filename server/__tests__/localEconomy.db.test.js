'use strict';

// Local Economy Backbone P1 against the real database: registry ->
// orderable directory -> booking/consent/slot/stock -> ticket ->
// meter account -> tariff bill + subsidy -> cash attestation, with
// wrong-person and replay checks. Explicit opt-in to the shared
// disposable synthetic database; never load .env.
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) {
  process.env.DATABASE_URL = databaseUrl;
  process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'a'.repeat(64);
}
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

test('local economy DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('local economy P1 against the real database', () => {
  let pool;
  let app;
  let admin;
  let operatorUser;
  let resident;
  let stranger;
  const tag = crypto.randomUUID().slice(0, 8);
  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(name, role = 'customer') {
    const id = crypto.randomUUID();
    const email = `le-${tag}-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE)`,
      [id, email, name, role],
    );
    return { id, email, role };
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/local-economy', require('../routes/localEconomy'));
    app.use('/api/admin/local-economy', require('../routes/adminLocalEconomy'));
    app.use(require('../middleware/errorHandler').errorHandler);
    admin = await makeUser('Admin', 'super_admin');
    operatorUser = await makeUser('Operator');
    resident = await makeUser('Resident');
    stranger = await makeUser('Stranger');
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('registry to settlement, wrong-person and replay safe', async () => {
    const town = (await auth(request(app).post('/api/admin/local-economy/towns'), admin)
      .send({
        name: `Town ${tag}`, countryCode: 'HT', slug: `town-${tag}`,
        timezone: 'America/Port-au-Prince', currencyCode: 'HTG', status: 'active',
      })).body.town;
    expect(town.id).toBeTruthy();

    // Unverified operator + open facility + active offering: not orderable.
    const operator = (await auth(request(app).post('/api/admin/local-economy/operators'), admin)
      .send({
        townId: town.id, userId: operatorUser.id, name: `Operator ${tag}`,
        kind: 'health', status: 'active', credentialStatus: 'unverified',
      })).body.operator;
    const facility = (await auth(request(app).post('/api/admin/local-economy/facilities'), admin)
      .send({
        townId: town.id, operatorId: operator.id, name: `Clinic ${tag}`,
        kind: 'clinic', status: 'open',
      })).body.facility;
    const offering = (await auth(request(app).post('/api/admin/local-economy/offerings'), admin)
      .send({
        facilityId: facility.id, name: `Visit ${tag}`, kind: 'health_appointment',
        status: 'active', priceMinor: 5000, currencyCode: 'HTG',
        requiresConsent: true, requiresAppointment: true,
      })).body.offering;

    let directory = (await auth(request(app).get('/api/local-economy/directory'), resident)).body.items;
    expect(directory.some((i) => i.offeringId === offering.id)).toBe(false);

    await pool.query(
      "UPDATE le_operators SET credential_status = 'verified' WHERE id = $1",
      [operator.id],
    );
    directory = (await auth(request(app).get('/api/local-economy/directory'), resident)).body.items;
    expect(directory.some((i) => i.offeringId === offering.id)).toBe(true);

    const slot = (await auth(
      request(app).post(`/api/local-economy/operator/offerings/${offering.id}/slots`),
      operatorUser,
    ).send({
      startsAt: new Date(Date.now() + 86400000).toISOString(),
      endsAt: new Date(Date.now() + 90000000).toISOString(),
      capacity: 1,
    })).body.slot;
    expect(slot.id).toBeTruthy();

    // Consent is required and fails closed.
    const noConsent = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({ offeringId: offering.id, slotId: slot.id, idempotencyKey: `k-${tag}-1` });
    expect(noConsent.status).toBe(400);
    expect(noConsent.body.code).toBe('consent_required');

    const booked = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({
        offeringId: offering.id, slotId: slot.id, consent: true,
        reason: 'checkup', idempotencyKey: `k-${tag}-1`,
      });
    expect(booked.status).toBe(201);
    expect(booked.body.charge.dueMinor).toBe(5000);
    expect(booked.body.appointment.reason).toBe('checkup');

    // Replay returns the original, slot not double-claimed.
    const replay = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({
        offeringId: offering.id, slotId: slot.id, consent: true,
        idempotencyKey: `k-${tag}-1`,
      });
    expect(replay.status).toBe(200);
    expect(replay.body.appointment.id).toBe(booked.body.appointment.id);

    // Slot is full for the stranger; stranger sees none of resident records.
    const full = await auth(request(app).post('/api/local-economy/appointments'), stranger)
      .send({ offeringId: offering.id, slotId: slot.id, consent: true });
    expect(full.status).toBe(409);
    const strangerCharges = (await auth(request(app).get('/api/local-economy/me/charges'), stranger)).body.items;
    expect(strangerCharges.some((c) => c.id === booked.body.charge.id)).toBe(false);
    const strangerCancel = await auth(
      request(app).post(`/api/local-economy/appointments/${booked.body.appointment.id}/cancel`),
      stranger,
    );
    expect(strangerCancel.status).toBe(404);

    // Cash settlement: wrong amount fails closed, exact amount settles,
    // replay is unchanged, stranger-operator cannot settle.
    const chargeId = booked.body.charge.id;
    const wrongAmount = await auth(
      request(app).post(`/api/local-economy/operator/charges/${chargeId}/settle-cash`),
      operatorUser,
    ).send({ amountMinor: 4999, receiptRef: `r-${tag}` });
    expect(wrongAmount.status).toBe(409);
    const notOperator = await auth(
      request(app).post(`/api/local-economy/operator/charges/${chargeId}/settle-cash`),
      stranger,
    ).send({ amountMinor: 5000, receiptRef: `r-${tag}` });
    expect(notOperator.status).toBe(403);
    const settled = await auth(
      request(app).post(`/api/local-economy/operator/charges/${chargeId}/settle-cash`),
      operatorUser,
    ).send({ amountMinor: 5000, receiptRef: `r-${tag}` });
    expect(settled.body.charge.status).toBe('paid');
    const settledReplay = await auth(
      request(app).post(`/api/local-economy/operator/charges/${chargeId}/settle-cash`),
      operatorUser,
    ).send({ amountMinor: 5000, receiptRef: `r-${tag}` });
    expect(settledReplay.body.replayed).toBe(true);

    // Ticket detail is ciphertext at rest.
    const ticket = await auth(request(app).post('/api/local-economy/tickets'), resident)
      .send({
        facilityId: facility.id, kind: 'other', detail: 'private detail',
        idempotencyKey: `t-${tag}`,
      });
    expect(ticket.status).toBe(201);
    const { rows } = await pool.query(
      'SELECT detail_ciphertext FROM le_tickets WHERE id = $1', [ticket.body.ticket.id],
    );
    expect(rows[0].detail_ciphertext).not.toContain('private detail');

    // Utility: tariff, meter account, activation, bill with subsidy.
    const utilityOffering = (await auth(request(app).post('/api/admin/local-economy/offerings'), admin)
      .send({
        facilityId: facility.id, name: `Water ${tag}`, kind: 'utility_account',
        status: 'active',
      })).body.offering;
    await auth(request(app).post('/api/admin/local-economy/tariffs'), admin)
      .send({
        offeringId: utilityOffering.id, utilityKind: 'water', unitKind: 'liter',
        unitPriceMinor: 10, currencyCode: 'HTG',
      });
    const subsidy = (await auth(request(app).post('/api/admin/local-economy/subsidies'), admin)
      .send({
        townId: town.id, name: `Subsidy ${tag}`, percentBps: 5000,
        currencyCode: 'HTG', status: 'active',
      })).body.subsidy;
    const account = await auth(request(app).post('/api/local-economy/meter-accounts'), resident)
      .send({
        offeringId: utilityOffering.id, utilityKind: 'water',
        meterRef: 'METER-1234', idempotencyKey: `m-${tag}`,
      });
    expect(account.status).toBe(201);
    expect(account.body.account.status).toBe('pending');
    expect(account.body.account.meterRefLast4).toBe('1234');
    const activated = await auth(
      request(app).post(`/api/local-economy/operator/meter-accounts/${account.body.account.id}/activate`),
      operatorUser,
    );
    expect(activated.body.account.status).toBe('active');
    const bill = await auth(request(app).post('/api/local-economy/operator/charges'), operatorUser)
      .send({
        offeringId: utilityOffering.id, userId: resident.id,
        meterAccountId: account.body.account.id, usageQuantity: 100,
        subsidyId: subsidy.id, idempotencyKey: `b-${tag}`,
      });
    expect(bill.status).toBe(201);
    expect(bill.body.charge.amountMinor).toBe(1000);
    expect(bill.body.charge.subsidyMinor).toBe(500);
    expect(bill.body.charge.dueMinor).toBe(500);
  });
});

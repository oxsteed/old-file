'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Local Economy Backbone P1+P2+P3+remainder against the real database:
// registry ->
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
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, name, role, ...fixtureContactParams(id, email)],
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
  test('P2 housing/agriculture/safety/civic compose P1 primitives', async () => {
    const town = (await auth(request(app).post('/api/admin/local-economy/towns'), admin)
      .send({
        name: `P2 Town ${tag}`, countryCode: 'HT', slug: `p2-town-${tag}`,
        timezone: 'America/Port-au-Prince', currencyCode: 'HTG', status: 'active',
      })).body.town;
    const operator = (await auth(request(app).post('/api/admin/local-economy/operators'), admin)
      .send({
        townId: town.id, userId: operatorUser.id, name: `P2 Operator ${tag}`,
        kind: 'cooperative', status: 'active', credentialStatus: 'verified',
      })).body.operator;
    const facility = (await auth(request(app).post('/api/admin/local-economy/facilities'), admin)
      .send({
        townId: town.id, operatorId: operator.id, name: `Depot ${tag}`,
        kind: 'materials_depot', status: 'open', capacity: 20,
      })).body.facility;
    const makeOffering = async (name, kind, extra = {}) => (await auth(
      request(app).post('/api/admin/local-economy/offerings'), admin,
    ).send({ facilityId: facility.id, name, kind, status: 'active', ...extra })).body.offering;

    // Housing rent: priced booking creates the rent charge obligation.
    const rent = await makeOffering(`Rent ${tag}`, 'housing_rent',
      { priceMinor: 30000, currencyCode: 'HTG' });
    const rentBooked = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({ offeringId: rent.id, idempotencyKey: `rent-${tag}` });
    expect(rentBooked.status).toBe(201);
    expect(rentBooked.body.charge.kind).toBe('rent');
    expect(rentBooked.body.charge.dueMinor).toBe(30000);

    // Materials: quantity reserves stock atomically, charge is qty x price,
    // cancel restores the full quantity; over-order fails closed.
    const stock = (await auth(request(app).post('/api/admin/local-economy/stock'), admin)
      .send({
        facilityId: facility.id, itemCode: `cement-${tag}`, name: 'Cement',
        quantityOnHand: 10, unitKind: 'bag', status: 'active',
      })).body.stockItem;
    const materials = await makeOffering(`Cement ${tag}`, 'materials_order',
      { priceMinor: 1000, currencyCode: 'HTG', stockItemId: stock.id });
    const directory = (await auth(request(app).get('/api/local-economy/directory'), resident)).body.items;
    expect(directory.find((i) => i.offeringId === materials.id)?.domain).toBe('housing');
    const over = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({ offeringId: materials.id, quantity: 11 });
    expect(over.status).toBe(409);
    const ordered = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({ offeringId: materials.id, quantity: 3, idempotencyKey: `mat-${tag}` });
    expect(ordered.status).toBe(201);
    expect(ordered.body.charge.amountMinor).toBe(3000);
    let stockRows = (await pool.query(
      'SELECT quantity_on_hand FROM le_stock_items WHERE id = $1', [stock.id],
    )).rows;
    expect(stockRows[0].quantity_on_hand).toBe(7);
    await auth(request(app).post(`/api/local-economy/appointments/${ordered.body.appointment.id}/cancel`), resident);
    stockRows = (await pool.query(
      'SELECT quantity_on_hand FROM le_stock_items WHERE id = $1', [stock.id],
    )).rows;
    expect(stockRows[0].quantity_on_hand).toBe(10);

    // Construction milestone: no charge until resident confirms completed
    // work; wrong-person and out-of-order transitions fail closed.
    const project = await makeOffering(`Build ${tag}`, 'construction_project');
    const milestone = await auth(request(app).post('/api/local-economy/milestones'), resident)
      .send({
        offeringId: project.id, amountMinor: 50000, currencyCode: 'HTG',
        detail: 'foundation stage', idempotencyKey: `ms-${tag}`,
      });
    expect(milestone.status).toBe(201);
    expect(milestone.body.milestone.chargeId).toBeNull();
    const msRows = (await pool.query(
      'SELECT detail_ciphertext FROM le_contract_milestones WHERE id = $1',
      [milestone.body.milestone.id],
    )).rows;
    expect(msRows[0].detail_ciphertext).not.toContain('foundation stage');
    // Milestone kinds cannot be booked or charged around confirmation.
    const bookedProject = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({ offeringId: project.id });
    expect(bookedProject.status).toBe(400);
    const directCharge = await auth(request(app).post('/api/local-economy/operator/charges'), operatorUser)
      .send({ offeringId: project.id, userId: resident.id, amountMinor: 50000, currencyCode: 'HTG' });
    expect(directCharge.status).toBe(400);
    const earlyConfirm = await auth(
      request(app).post(`/api/local-economy/milestones/${milestone.body.milestone.id}/confirm`),
      resident,
    );
    expect(earlyConfirm.status).toBe(409);
    const skip = await auth(
      request(app).post(`/api/local-economy/operator/milestones/${milestone.body.milestone.id}/status`),
      operatorUser,
    ).send({ status: 'completed' });
    expect(skip.status).toBe(409);
    const strangerApprove = await auth(
      request(app).post(`/api/local-economy/operator/milestones/${milestone.body.milestone.id}/status`),
      stranger,
    ).send({ status: 'approved' });
    expect(strangerApprove.status).toBe(403);
    for (const status of ['approved', 'in_progress', 'completed']) {
      const step = await auth(
        request(app).post(`/api/local-economy/operator/milestones/${milestone.body.milestone.id}/status`),
        operatorUser,
      ).send({ status });
      expect(step.status).toBe(200);
    }
    const strangerConfirm = await auth(
      request(app).post(`/api/local-economy/milestones/${milestone.body.milestone.id}/confirm`),
      stranger,
    );
    expect(strangerConfirm.status).toBe(404);
    const confirmed = await auth(
      request(app).post(`/api/local-economy/milestones/${milestone.body.milestone.id}/confirm`),
      resident,
    );
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.charge.kind).toBe('construction_milestone');
    expect(confirmed.body.charge.dueMinor).toBe(50000);
    expect(confirmed.body.milestone.chargeId).toBe(confirmed.body.charge.id);
    const reconfirm = await auth(
      request(app).post(`/api/local-economy/milestones/${milestone.body.milestone.id}/confirm`),
      resident,
    );
    expect(reconfirm.body.replayed).toBe(true);

    // Safety: incident ticket, shelter slot booking with no charge,
    // alert visibility (draft hidden, active shown, resolved hidden).
    const incident = await makeOffering(`Incident ${tag}`, 'incident_report');
    const ticket = await auth(request(app).post('/api/local-economy/tickets'), resident)
      .send({
        facilityId: facility.id, offeringId: incident.id, kind: 'safety_hazard',
        priority: 'urgent', detail: 'fallen pole', idempotencyKey: `inc-${tag}`,
      });
    expect(ticket.status).toBe(201);
    const shelter = await makeOffering(`Shelter ${tag}`, 'shelter_booking',
      { requiresAppointment: true });
    const slot = (await auth(
      request(app).post(`/api/local-economy/operator/offerings/${shelter.id}/slots`),
      operatorUser,
    ).send({
      startsAt: new Date(Date.now() + 86400000).toISOString(),
      endsAt: new Date(Date.now() + 90000000).toISOString(), capacity: 5,
    })).body.slot;
    const shelterBooked = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({ offeringId: shelter.id, slotId: slot.id, idempotencyKey: `sh-${tag}` });
    expect(shelterBooked.status).toBe(201);
    expect(shelterBooked.body.charge).toBeNull();

    const draftAlert = (await auth(request(app).post('/api/local-economy/operator/alerts'), operatorUser)
      .send({
        facilityId: facility.id, kind: 'flood', severity: 'warning',
        title: `Draft flood ${tag}`, status: 'draft',
      })).body.alert;
    let alerts = (await auth(request(app).get(`/api/local-economy/alerts?townId=${town.id}`), resident)).body.items;
    expect(alerts.some((a) => a.id === draftAlert.id)).toBe(false);
    const activeAlert = (await auth(request(app).post('/api/local-economy/operator/alerts'), operatorUser)
      .send({
        facilityId: facility.id, kind: 'shelter_open', severity: 'info',
        title: `Shelter open ${tag}`, status: 'active', detail: 'internal note',
      })).body.alert;
    alerts = (await auth(request(app).get(`/api/local-economy/alerts?townId=${town.id}`), resident)).body.items;
    expect(alerts.some((a) => a.id === activeAlert.id)).toBe(true);
    expect(JSON.stringify(alerts)).not.toContain('internal note');
    const strangerResolve = await auth(
      request(app).post(`/api/local-economy/operator/alerts/${activeAlert.id}/resolve`), stranger,
    );
    expect(strangerResolve.status).toBe(403);
    await auth(request(app).post(`/api/local-economy/operator/alerts/${activeAlert.id}/resolve`), operatorUser);
    alerts = (await auth(request(app).get(`/api/local-economy/alerts?townId=${town.id}`), resident)).body.items;
    expect(alerts.some((a) => a.id === activeAlert.id)).toBe(false);

    // Agriculture market price + civic event ticket charge.
    const price = await auth(request(app).post('/api/local-economy/operator/market-prices'), operatorUser)
      .send({
        facilityId: facility.id, itemCode: `rice-${tag}`, name: 'Rice',
        unitKind: 'kg', priceMinor: 250, currencyCode: 'HTG', status: 'active',
      });
    expect(price.status).toBe(201);
    const prices = (await auth(
      request(app).get(`/api/local-economy/market-prices?townId=${town.id}`), resident,
    )).body.items;
    expect(prices.some((x) => x.id === price.body.marketPrice.id && x.priceMinor === 250)).toBe(true);
    const event = await makeOffering(`Fair ${tag}`, 'civic_event',
      { priceMinor: 500, currencyCode: 'HTG', requiresAppointment: true });
    const eventSlot = (await auth(
      request(app).post(`/api/local-economy/operator/offerings/${event.id}/slots`),
      operatorUser,
    ).send({
      startsAt: new Date(Date.now() + 172800000).toISOString(),
      endsAt: new Date(Date.now() + 176400000).toISOString(), capacity: 10,
    })).body.slot;
    const eventBooked = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({ offeringId: event.id, slotId: eventSlot.id, idempotencyKey: `ev-${tag}` });
    expect(eventBooked.status).toBe(201);
    expect(eventBooked.body.charge.kind).toBe('civic_ticket');

    // Admin overview carries P2 registries without ciphertext.
    const overview = (await auth(request(app).get('/api/admin/local-economy/overview'), admin)).body;
    expect(overview.alerts.some((a) => a.id === activeAlert.id)).toBe(true);
    expect(JSON.stringify(overview.alerts)).not.toContain('detail_ciphertext');
    expect(overview.marketPrices.some((x) => x.id === price.body.marketPrice.id)).toBe(true);
    expect(overview.milestoneCounts.some((x) => x.status === 'confirmed')).toBe(true);
  });

  test('P3 elder/funeral/partner/disaster/offline compose primitives', async () => {
    const partnerUser = await makeUser('Partner');
    const town = (await auth(request(app).post('/api/admin/local-economy/towns'), admin)
      .send({
        name: `P3 Town ${tag}`, countryCode: 'HT', slug: `p3-town-${tag}`,
        timezone: 'America/Port-au-Prince', currencyCode: 'HTG', status: 'active',
      })).body.town;
    const operator = (await auth(request(app).post('/api/admin/local-economy/operators'), admin)
      .send({
        townId: town.id, userId: operatorUser.id, name: `P3 Operator ${tag}`,
        kind: 'elder_care', status: 'active', credentialStatus: 'verified',
      })).body.operator;
    const facility = (await auth(request(app).post('/api/admin/local-economy/facilities'), admin)
      .send({
        townId: town.id, operatorId: operator.id, name: `Care Home ${tag}`,
        kind: 'care_home', status: 'open', capacity: 20,
      })).body.facility;
    const makeOffering = async (name, kind, extra = {}) => (await auth(
      request(app).post('/api/admin/local-economy/offerings'), admin,
    ).send({ facilityId: facility.id, name, kind, status: 'active', ...extra })).body.offering;

    // Care plan: consent always required, needs encrypted, no charge until
    // operator activation, activation replay cannot double-charge.
    const careOffering = await makeOffering(`Care ${tag}`, 'elder_care_plan',
      { priceMinor: 8000, currencyCode: 'HTG' });
    const directory = (await auth(request(app).get('/api/local-economy/directory'), resident)).body.items;
    expect(directory.find((i) => i.offeringId === careOffering.id)?.domain).toBe('elder');
    const bookedPlan = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({ offeringId: careOffering.id });
    expect(bookedPlan.status).toBe(400);
    const noConsent = await auth(request(app).post('/api/local-economy/care-plans'), resident)
      .send({ offeringId: careOffering.id, needs: 'wheelchair access' });
    expect(noConsent.status).toBe(400);
    expect(noConsent.body.code).toBe('consent_required');
    const plan = await auth(request(app).post('/api/local-economy/care-plans'), resident)
      .send({
        offeringId: careOffering.id, consent: true, needs: 'wheelchair access',
        idempotencyKey: `care-${tag}`,
      });
    expect(plan.status).toBe(201);
    expect(plan.body.carePlan.status).toBe('pending');
    expect(plan.body.carePlan.chargeId).toBeNull();
    const planRows = (await pool.query(
      'SELECT needs_ciphertext FROM le_care_plans WHERE id = $1',
      [plan.body.carePlan.id],
    )).rows;
    expect(planRows[0].needs_ciphertext).not.toContain('wheelchair');
    const strangerActivate = await auth(
      request(app).post(`/api/local-economy/operator/care-plans/${plan.body.carePlan.id}/status`),
      stranger,
    ).send({ status: 'active' });
    expect(strangerActivate.status).toBe(403);
    const activated = await auth(
      request(app).post(`/api/local-economy/operator/care-plans/${plan.body.carePlan.id}/status`),
      operatorUser,
    ).send({ status: 'active' });
    expect(activated.status).toBe(200);
    expect(activated.body.charge.kind).toBe('elder_care_fee');
    expect(activated.body.charge.dueMinor).toBe(8000);
    await auth(
      request(app).post(`/api/local-economy/operator/care-plans/${plan.body.carePlan.id}/status`),
      operatorUser,
    ).send({ status: 'paused' });
    const reactivated = await auth(
      request(app).post(`/api/local-economy/operator/care-plans/${plan.body.carePlan.id}/status`),
      operatorUser,
    ).send({ status: 'active' });
    expect(reactivated.body.charge).toBeNull();
    const strangerPlans = (await auth(
      request(app).get('/api/local-economy/me/care-plans'), stranger,
    )).body.items;
    expect(strangerPlans.some((x) => x.id === plan.body.carePlan.id)).toBe(false);

    // Funeral savings: balance grows only from attested contribution,
    // target room counts due contributions, savings snapshot pays part of
    // a funeral charge and returns when the still-due charge cancels.
    const savingsOffering = await makeOffering(`Savings ${tag}`, 'funeral_savings');
    const savings = await auth(request(app).post('/api/local-economy/savings-plans'), resident)
      .send({
        offeringId: savingsOffering.id, targetMinor: 10000, currencyCode: 'HTG',
        idempotencyKey: `sav-${tag}`,
      });
    expect(savings.status).toBe(201);
    const savingsId = savings.body.savingsPlan.id;
    const overTarget = await auth(
      request(app).post(`/api/local-economy/savings-plans/${savingsId}/contribute`), resident,
    ).send({ amountMinor: 10001 });
    expect(overTarget.status).toBe(409);
    const contribution = await auth(
      request(app).post(`/api/local-economy/savings-plans/${savingsId}/contribute`), resident,
    ).send({ amountMinor: 6000, idempotencyKey: `contrib-${tag}` });
    expect(contribution.status).toBe(201);
    expect(contribution.body.charge.kind).toBe('funeral_savings_contribution');
    let plans = (await auth(request(app).get('/api/local-economy/me/savings-plans'), resident)).body.items;
    expect(plans.find((x) => x.id === savingsId).savedMinor).toBe(0);
    const secondOver = await auth(
      request(app).post(`/api/local-economy/savings-plans/${savingsId}/contribute`), resident,
    ).send({ amountMinor: 4001 });
    expect(secondOver.status).toBe(409);
    const settledContribution = await auth(
      request(app).post(`/api/local-economy/operator/charges/${contribution.body.charge.id}/settle-cash`),
      operatorUser,
    ).send({ amountMinor: 6000, receiptRef: `sav-r-${tag}` });
    expect(settledContribution.body.charge.status).toBe('paid');
    plans = (await auth(request(app).get('/api/local-economy/me/savings-plans'), resident)).body.items;
    expect(plans.find((x) => x.id === savingsId).savedMinor).toBe(6000);

    const funeralOffering = await makeOffering(`Funeral ${tag}`, 'funeral_service',
      { priceMinor: 9000, currencyCode: 'HTG' });
    const funeralBooked = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({
        offeringId: funeralOffering.id, savingsPlanId: savingsId,
        idempotencyKey: `fun-${tag}`,
      });
    expect(funeralBooked.status).toBe(201);
    expect(funeralBooked.body.charge.savingsMinor).toBe(6000);
    expect(funeralBooked.body.charge.dueMinor).toBe(3000);
    plans = (await auth(request(app).get('/api/local-economy/me/savings-plans'), resident)).body.items;
    expect(plans.find((x) => x.id === savingsId).savedMinor).toBe(0);
    // Stranger savings plan cannot pay resident charge (wrong-person).
    const strangerSavings = await auth(request(app).post('/api/local-economy/savings-plans'), stranger)
      .send({ offeringId: savingsOffering.id, targetMinor: 5000, currencyCode: 'HTG' });
    const wrongSavings = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({ offeringId: funeralOffering.id, savingsPlanId: strangerSavings.body.savingsPlan.id });
    expect(wrongSavings.status).toBe(409);
    await auth(
      request(app).post(`/api/local-economy/appointments/${funeralBooked.body.appointment.id}/cancel`),
      resident,
    );
    plans = (await auth(request(app).get('/api/local-economy/me/savings-plans'), resident)).body.items;
    expect(plans.find((x) => x.id === savingsId).savedMinor).toBe(6000);

    // Partner portal: no grant no access; grant scopes are enforced;
    // permit queue carries no resident narrative; paid permit cannot be
    // partner-rejected; subsidy creation needs its own scope.
    const permitOffering = await makeOffering(`Permit ${tag}`, 'permit_application',
      { priceMinor: 1000, currencyCode: 'HTG', requiresAppointment: true });
    const permitSlot = (await auth(
      request(app).post(`/api/local-economy/operator/offerings/${permitOffering.id}/slots`),
      operatorUser,
    ).send({
      startsAt: new Date(Date.now() + 86400000).toISOString(),
      endsAt: new Date(Date.now() + 90000000).toISOString(), capacity: 5,
    })).body.slot;
    const permitBooked = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({
        offeringId: permitOffering.id, slotId: permitSlot.id,
        reason: 'private permit reason', idempotencyKey: `permit-${tag}`,
      });
    expect(permitBooked.status).toBe(201);
    const noGrant = await auth(
      request(app).get(`/api/local-economy/partner/towns/${town.id}/overview`), partnerUser,
    );
    expect(noGrant.status).toBe(403);
    for (const scope of ['permits_review', 'reports_read']) {
      const grant = await auth(request(app).post('/api/admin/local-economy/partner-grants'), admin)
        .send({
          userId: partnerUser.id, townId: town.id, operatorId: operator.id, scope,
        });
      expect(grant.status).toBe(201);
    }
    const overview = await auth(
      request(app).get(`/api/local-economy/partner/towns/${town.id}/overview`), partnerUser,
    );
    expect(overview.status).toBe(200);
    expect(overview.body.aggregates).toBeTruthy();
    expect(overview.body.permits.some((x) => x.id === permitBooked.body.appointment.id)).toBe(true);
    expect(JSON.stringify(overview.body)).not.toContain('private permit reason');
    expect(JSON.stringify(overview.body)).not.toContain('wheelchair');
    const subsidyNoScope = await auth(
      request(app).post('/api/local-economy/partner/subsidies'), partnerUser,
    ).send({
      townId: town.id, name: `Partner subsidy ${tag}`, funderKind: 'ngo',
      percentBps: 2500, currencyCode: 'HTG', status: 'active',
    });
    expect(subsidyNoScope.status).toBe(403);
    await auth(request(app).post('/api/admin/local-economy/partner-grants'), admin)
      .send({
        userId: partnerUser.id, townId: town.id, operatorId: operator.id,
        scope: 'subsidies_manage',
      });
    const partnerSubsidy = await auth(
      request(app).post('/api/local-economy/partner/subsidies'), partnerUser,
    ).send({
      townId: town.id, name: `Partner subsidy ${tag}`, funderKind: 'ngo',
      percentBps: 2500, currencyCode: 'HTG', status: 'active',
    });
    expect(partnerSubsidy.status).toBe(201);
    const strangerReview = await auth(
      request(app).post(`/api/local-economy/partner/permits/${permitBooked.body.appointment.id}/review`),
      stranger,
    ).send({ decision: 'approved' });
    expect(strangerReview.status).toBe(403);
    const approved = await auth(
      request(app).post(`/api/local-economy/partner/permits/${permitBooked.body.appointment.id}/review`),
      partnerUser,
    ).send({ decision: 'approved', detail: 'papers in order' });
    expect(approved.status).toBe(200);
    const reviewRows = (await pool.query(
      'SELECT detail_ciphertext FROM le_partner_reviews WHERE id = $1',
      [approved.body.reviewId],
    )).rows;
    expect(reviewRows[0].detail_ciphertext).not.toContain('papers in order');

    // Disaster: alert ack replay-safe, check-in encrypted, aggregates only.
    const alert = (await auth(request(app).post('/api/local-economy/operator/alerts'), operatorUser)
      .send({
        facilityId: facility.id, kind: 'flood', severity: 'critical',
        title: `Flood ${tag}`, status: 'active',
      })).body.alert;
    const ack = await auth(request(app).post(`/api/local-economy/alerts/${alert.id}/ack`), resident);
    expect(ack.body.replayed).toBe(false);
    const ackReplay = await auth(request(app).post(`/api/local-economy/alerts/${alert.id}/ack`), resident);
    expect(ackReplay.body.replayed).toBe(true);
    const checkin = await auth(request(app).post('/api/local-economy/safety-checkins'), resident)
      .send({
        townId: town.id, alertId: alert.id, status: 'needs_help',
        detail: 'roof leaking', idempotencyKey: `checkin-${tag}`,
      });
    expect(checkin.status).toBe(201);
    const checkinRows = (await pool.query(
      'SELECT detail_ciphertext FROM le_safety_checkins WHERE id = $1',
      [checkin.body.checkin.id],
    )).rows;
    expect(checkinRows[0].detail_ciphertext).not.toContain('roof leaking');

    // Offline sync: accepted once, replay returns stored outcome, a
    // rejected item stays rejected, snapshot is one data-light call.
    const syncBody = {
      items: [
        {
          clientSubmissionId: `off-ticket-${tag}`, kind: 'ticket',
          payload: {
            facilityId: facility.id, kind: 'disaster_need',
            detail: 'need water', priority: 'urgent',
          },
        },
        {
          clientSubmissionId: `off-bad-${tag}`, kind: 'appointment',
          payload: { offeringId: careOffering.id },
        },
        {
          clientSubmissionId: `off-ack-${tag}`, kind: 'alert_ack',
          payload: { alertId: alert.id },
        },
      ],
    };
    const synced = await auth(request(app).post('/api/local-economy/offline/sync'), resident)
      .send(syncBody);
    expect(synced.status).toBe(200);
    expect(synced.body.results.map((r) => r.status))
      .toEqual(['accepted', 'rejected', 'accepted']);
    const ticketCountBefore = (await pool.query(
      'SELECT COUNT(*)::int AS n FROM le_tickets WHERE user_id = $1 AND facility_id = $2',
      [resident.id, facility.id],
    )).rows[0].n;
    const resynced = await auth(request(app).post('/api/local-economy/offline/sync'), resident)
      .send(syncBody);
    expect(resynced.body.results.every((r) => r.replayed)).toBe(true);
    const ticketCountAfter = (await pool.query(
      'SELECT COUNT(*)::int AS n FROM le_tickets WHERE user_id = $1 AND facility_id = $2',
      [resident.id, facility.id],
    )).rows[0].n;
    expect(ticketCountAfter).toBe(ticketCountBefore);
    const submissionRows = (await pool.query(
      'SELECT * FROM le_offline_submissions WHERE user_id = $1 AND client_submission_id = $2',
      [resident.id, `off-ticket-${tag}`],
    )).rows;
    expect(JSON.stringify(submissionRows)).not.toContain('need water');
    const snapshot = await auth(
      request(app).get(`/api/local-economy/offline/snapshot?townId=${town.id}`), resident,
    );
    expect(snapshot.status).toBe(200);
    expect(snapshot.body.generatedAt).toBeTruthy();
    expect(snapshot.body.directory.some((i) => i.offeringId === careOffering.id)).toBe(true);
    expect(snapshot.body.alerts.some((a) => a.id === alert.id)).toBe(true);

    // Admin overview carries P3 registries without ciphertext.
    const adminOverview = (await auth(
      request(app).get('/api/admin/local-economy/overview'), admin,
    )).body;
    expect(adminOverview.partnerGrants.some((g) => g.town_id === town.id)).toBe(true);
    expect(adminOverview.carePlanCounts.some((x) => x.status === 'active')).toBe(true);
    expect(adminOverview.savingsCounts.some((x) => x.currency_code === 'HTG')).toBe(true);
    expect(adminOverview.disasterCounts.alert_acks).toBeGreaterThan(0);
    expect(JSON.stringify(adminOverview.partnerGrants)).not.toContain('ciphertext');
  });



  test('remainder lots/vault/referral/withdrawal/settlement/outbox', async () => {
    const payee = await makeUser('Payee');
    const town = (await auth(request(app).post('/api/admin/local-economy/towns'), admin)
      .send({
        name: `Remainder Town ${tag}`, countryCode: 'HT',
        slug: `remainder-town-${tag}`, timezone: 'America/Port-au-Prince',
        currencyCode: 'HTG', status: 'active',
      })).body.town;
    const operator = (await auth(request(app).post('/api/admin/local-economy/operators'), admin)
      .send({
        townId: town.id, userId: operatorUser.id,
        name: `Remainder Operator ${tag}`, kind: 'health',
        status: 'active', credentialStatus: 'verified',
      })).body.operator;
    const facility = (await auth(request(app).post('/api/admin/local-economy/facilities'), admin)
      .send({
        townId: town.id, operatorId: operator.id,
        name: `Remainder Clinic ${tag}`, kind: 'clinic', status: 'open',
      })).body.facility;
    const makeOffering = async (name, kind, extra = {}) => (await auth(
      request(app).post('/api/admin/local-economy/offerings'), admin,
    ).send({ facilityId: facility.id, name, kind, status: 'active', ...extra })).body.offering;
    const day = (offset) => new Date(Date.now() + offset * 86400000)
      .toISOString().slice(0, 10);

    // Lots are FEFO stock truth: expired lot units stay in the cache but
    // never project or allocate.
    const stock = (await auth(request(app).post('/api/admin/local-economy/stock'), admin)
      .send({
        facilityId: facility.id, itemCode: `med-${tag}`, name: `Med ${tag}`,
        quantityOnHand: 0, unitKind: 'box', status: 'active',
      })).body.stockItem;
    const pharmacy = await makeOffering(`Pharmacy ${tag}`, 'pharmacy_order', {
      priceMinor: 1000, currencyCode: 'HTG', stockItemId: stock.id,
    });
    const receive = async (lotCode, quantity, expiresOn) => auth(
      request(app).post('/api/local-economy/operator/lots'), operatorUser,
    ).send({ stockItemId: stock.id, lotCode, quantity, expiresOn });
    const lotA = (await receive(`A-${tag}`, 3, day(5))).body.lot;
    const lotB = (await receive(`B-${tag}`, 5, day(30))).body.lot;
    await receive(`OLD-${tag}`, 10, day(-3));
    expect((await receive(`A-${tag}`, 1, day(9))).status).toBe(409);
    let directory = (await auth(request(app).get('/api/local-economy/directory'), resident)).body.items;
    expect(directory.find((i) => i.offeringId === pharmacy.id)?.availableQuantity).toBe(8);
    // Admin quantity overwrite is refused once lots exist.
    const overwrite = await auth(request(app).post('/api/admin/local-economy/stock'), admin)
      .send({
        facilityId: facility.id, itemCode: `med-${tag}`, name: `Med ${tag}`,
        quantityOnHand: 99, unitKind: 'box', status: 'active',
      });
    expect(overwrite.status).toBe(409);
    expect(overwrite.body.code).toBe('stock_lot_tracked');

    const booked = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({
        offeringId: pharmacy.id, quantity: 4, consent: true,
        idempotencyKey: `lot-book-${tag}`,
      });
    expect(booked.status).toBe(201);
    let allocations = (await pool.query(
      `SELECT lot_id, quantity FROM le_lot_allocations
        WHERE appointment_id = $1 AND status = 'allocated' ORDER BY quantity DESC`,
      [booked.body.appointment.id],
    )).rows;
    expect(allocations.map((r) => [r.lot_id, Number(r.quantity)]))
      .toEqual([[lotA.id, 3], [lotB.id, 1]]);
    await auth(
      request(app).post(`/api/local-economy/appointments/${booked.body.appointment.id}/cancel`),
      resident,
    );
    let lotRows = (await pool.query(
      'SELECT id, quantity_on_hand FROM le_inventory_lots WHERE stock_item_id = $1',
      [stock.id],
    )).rows;
    expect(Number(lotRows.find((r) => r.id === lotA.id).quantity_on_hand)).toBe(3);
    expect(Number(lotRows.find((r) => r.id === lotB.id).quantity_on_hand)).toBe(5);

    const booked2 = await auth(request(app).post('/api/local-economy/appointments'), resident)
      .send({
        offeringId: pharmacy.id, quantity: 2, consent: true,
        idempotencyKey: `lot-book2-${tag}`,
      });
    expect(booked2.status).toBe(201);
    expect(booked2.body.charge.dueMinor).toBe(2000);
    const settledPharmacy = await auth(
      request(app).post(`/api/local-economy/operator/charges/${booked2.body.charge.id}/settle-cash`),
      operatorUser,
    ).send({ amountMinor: 2000, receiptRef: `pharm-r-${tag}` });
    expect(settledPharmacy.body.charge.status).toBe('paid');
    // Adjustments only write down.
    const adjustUp = await auth(
      request(app).post(`/api/local-economy/operator/lots/${lotB.id}/adjust`), operatorUser,
    ).send({ quantityOnHand: 99 });
    expect(adjustUp.status).toBe(400);
    const adjustDown = await auth(
      request(app).post(`/api/local-economy/operator/lots/${lotB.id}/adjust`), operatorUser,
    ).send({ quantityOnHand: 4 });
    expect(adjustDown.status).toBe(200);

    // Document vault: URL refused, verify-only hides, view reveals,
    // revoke and wrong-person fail closed, admin never sees content.
    const urlDoc = await auth(request(app).post('/api/local-economy/documents'), resident)
      .send({ kind: 'housing', title: 'Plot', reference: 'https://example.invalid/x' });
    expect(urlDoc.status).toBe(400);
    const doc = await auth(request(app).post('/api/local-economy/documents'), resident)
      .send({
        kind: 'housing', title: `Plot ${tag}`, reference: `REF-${tag}`,
        idempotencyKey: `doc-${tag}`,
      });
    expect(doc.status).toBe(201);
    const docRows = (await pool.query(
      'SELECT title_ciphertext, reference_ciphertext FROM le_documents WHERE id = $1',
      [doc.body.document.id],
    )).rows;
    expect(JSON.stringify(docRows)).not.toContain(`REF-${tag}`);
    const share = await auth(
      request(app).post(`/api/local-economy/documents/${doc.body.document.id}/share`), resident,
    ).send({
      facilityId: facility.id, scope: 'verify_only',
      expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
    });
    expect(share.status).toBe(201);
    const verifyRead = await auth(
      request(app).post(`/api/local-economy/operator/document-shares/${share.body.share.id}/read`),
      operatorUser,
    ).send({});
    expect(verifyRead.status).toBe(200);
    expect(verifyRead.body.document.title).toBeNull();
    expect(verifyRead.body.document.reference).toBeNull();
    const strangerRead = await auth(
      request(app).post(`/api/local-economy/operator/document-shares/${share.body.share.id}/read`),
      stranger,
    ).send({});
    expect(strangerRead.status).toBe(403);
    await auth(
      request(app).post(`/api/local-economy/documents/${doc.body.document.id}/share`), resident,
    ).send({
      facilityId: facility.id, scope: 'view_reference',
      expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
    });
    const viewRead = await auth(
      request(app).post(`/api/local-economy/operator/document-shares/${share.body.share.id}/read`),
      operatorUser,
    ).send({});
    expect(viewRead.body.document.reference).toBe(`REF-${tag}`);
    await auth(
      request(app).post(`/api/local-economy/document-shares/${share.body.share.id}/revoke`), resident,
    ).send({});
    const revokedRead = await auth(
      request(app).post(`/api/local-economy/operator/document-shares/${share.body.share.id}/read`),
      operatorUser,
    ).send({});
    expect(revokedRead.status).toBeGreaterThanOrEqual(400);
    const adminOverview = (await auth(
      request(app).get('/api/admin/local-economy/overview'), admin,
    )).body;
    expect(adminOverview.remainderCounts.documents).toBeGreaterThan(0);
    expect(JSON.stringify(adminOverview)).not.toContain(`REF-${tag}`);

    // Referral: consent required, operator accepts and completes,
    // resident cancels a second one, stranger cannot transition.
    const health = await makeOffering(`Visit ${tag}`, 'health_appointment', {
      priceMinor: 3000, currencyCode: 'HTG', requiresConsent: true,
    });
    const noConsentRef = await auth(request(app).post('/api/local-economy/referrals'), resident)
      .send({ destinationOfferingId: health.id, reason: 'pain' });
    expect(noConsentRef.status).toBe(400);
    const referral = await auth(request(app).post('/api/local-economy/referrals'), resident)
      .send({
        destinationOfferingId: health.id, kind: 'transport',
        reason: 'needs ride', documentId: doc.body.document.id,
        transportNeeded: true, consent: true,
        idempotencyKey: `ref-${tag}`,
      });
    expect(referral.status).toBe(201);
    const strangerRef = await auth(
      request(app).post(`/api/local-economy/operator/referrals/${referral.body.referral.id}/status`),
      stranger,
    ).send({ status: 'accepted' });
    expect(strangerRef.status).toBe(403);
    const accepted = await auth(
      request(app).post(`/api/local-economy/operator/referrals/${referral.body.referral.id}/status`),
      operatorUser,
    ).send({ status: 'accepted' });
    expect(accepted.body.referral.status).toBe('accepted');
    const completed = await auth(
      request(app).post(`/api/local-economy/operator/referrals/${referral.body.referral.id}/status`),
      operatorUser,
    ).send({ status: 'completed' });
    expect(completed.body.referral.status).toBe('completed');
    const referral2 = await auth(request(app).post('/api/local-economy/referrals'), resident)
      .send({
        destinationOfferingId: health.id, consent: true,
        idempotencyKey: `ref2-${tag}`,
      });
    const cancelledRef = await auth(
      request(app).post(`/api/local-economy/referrals/${referral2.body.referral.id}/cancel`),
      resident,
    ).send({});
    expect(cancelledRef.body.referral.status).toBe('cancelled');

    // Savings withdrawal: reserve cap, no self-approve, exact attest
    // deducts once, confirm completes; dispute restores via admin.
    const savingsOffering = await makeOffering(`Savings ${tag}`, 'funeral_savings');
    const savings = await auth(request(app).post('/api/local-economy/savings-plans'), resident)
      .send({
        offeringId: savingsOffering.id, targetMinor: 10000,
        currencyCode: 'HTG', idempotencyKey: `rem-sav-${tag}`,
      });
    const savingsId = savings.body.savingsPlan.id;
    const contribution = await auth(
      request(app).post(`/api/local-economy/savings-plans/${savingsId}/contribute`), resident,
    ).send({ amountMinor: 6000, idempotencyKey: `rem-contrib-${tag}` });
    await auth(
      request(app).post(`/api/local-economy/operator/charges/${contribution.body.charge.id}/settle-cash`),
      operatorUser,
    ).send({ amountMinor: 6000, receiptRef: `rem-sav-r-${tag}` });
    const withdrawal = await auth(
      request(app).post(`/api/local-economy/savings-plans/${savingsId}/withdrawals`), resident,
    ).send({ amountMinor: 4000, idempotencyKey: `wd-${tag}` });
    expect(withdrawal.status).toBe(201);
    const overReserve = await auth(
      request(app).post(`/api/local-economy/savings-plans/${savingsId}/withdrawals`), resident,
    ).send({ amountMinor: 3000, idempotencyKey: `wd-over-${tag}` });
    expect(overReserve.status).toBe(409);
    const selfApprove = await auth(
      request(app).post(`/api/local-economy/operator/savings-withdrawals/${withdrawal.body.withdrawal.id}/transition`),
      resident,
    ).send({ action: 'approve' });
    expect(selfApprove.status).toBe(403);
    await auth(
      request(app).post(`/api/local-economy/operator/savings-withdrawals/${withdrawal.body.withdrawal.id}/transition`),
      operatorUser,
    ).send({ action: 'approve' });
    const wrongAttest = await auth(
      request(app).post(`/api/local-economy/operator/savings-withdrawals/${withdrawal.body.withdrawal.id}/transition`),
      operatorUser,
    ).send({ action: 'attest', amountMinor: 3999, receiptRef: `wd-r-${tag}` });
    expect(wrongAttest.status).toBeGreaterThanOrEqual(400);
    const attested = await auth(
      request(app).post(`/api/local-economy/operator/savings-withdrawals/${withdrawal.body.withdrawal.id}/transition`),
      operatorUser,
    ).send({ action: 'attest', amountMinor: 4000, receiptRef: `wd-r-${tag}` });
    expect(attested.body.withdrawal.status).toBe('paid_pending_confirm');
    let plans = (await auth(request(app).get('/api/local-economy/me/savings-plans'), resident)).body.items;
    expect(plans.find((x) => x.id === savingsId).savedMinor).toBe(2000);
    const confirmed = await auth(
      request(app).post(`/api/local-economy/savings-withdrawals/${withdrawal.body.withdrawal.id}/confirm`),
      resident,
    ).send({});
    expect(confirmed.body.withdrawal.status).toBe('completed');

    const withdrawal2 = await auth(
      request(app).post(`/api/local-economy/savings-plans/${savingsId}/withdrawals`), resident,
    ).send({ amountMinor: 2000, idempotencyKey: `wd2-${tag}` });
    await auth(
      request(app).post(`/api/local-economy/operator/savings-withdrawals/${withdrawal2.body.withdrawal.id}/transition`),
      operatorUser,
    ).send({ action: 'approve' });
    await auth(
      request(app).post(`/api/local-economy/operator/savings-withdrawals/${withdrawal2.body.withdrawal.id}/transition`),
      operatorUser,
    ).send({ action: 'attest', amountMinor: 2000, receiptRef: `wd2-r-${tag}` });
    const disputed = await auth(
      request(app).post(`/api/local-economy/savings-withdrawals/${withdrawal2.body.withdrawal.id}/dispute`),
      resident,
    ).send({ detail: 'cash never arrived' });
    expect(disputed.body.withdrawal.status).toBe('disputed');
    const resolved = await auth(
      request(app).post(`/api/admin/local-economy/savings-withdrawals/${withdrawal2.body.withdrawal.id}/resolve`),
      admin,
    ).send({ resolution: 'restore' });
    expect(resolved.status).toBe(200);
    plans = (await auth(request(app).get('/api/local-economy/me/savings-plans'), resident)).body.items;
    expect(plans.find((x) => x.id === savingsId).savedMinor).toBe(2000);

    // Settlement: contribution excluded, unique charge link, second
    // person approves, lines capped, exact payout completes the batch.
    const healthCharge = await auth(request(app).post('/api/local-economy/operator/charges'), operatorUser)
      .send({ offeringId: health.id, userId: resident.id, amountMinor: 3000, currencyCode: 'HTG' });
    expect(healthCharge.status).toBe(201);
    await auth(
      request(app).post(`/api/local-economy/operator/charges/${healthCharge.body.charge.id}/settle-cash`),
      operatorUser,
    ).send({ amountMinor: 3000, receiptRef: `health-r-${tag}` });
    const batch = await auth(request(app).post('/api/local-economy/operator/settlement-batches'), operatorUser)
      .send({
        facilityId: facility.id, periodStart: day(-1), periodEnd: day(1),
        currencyCode: 'HTG', idempotencyKey: `batch-${tag}`,
      });
    expect(batch.status).toBe(201);
    expect(batch.body.batch.collectedMinor).toBe(5000);
    expect(batch.body.batch.chargeCount).toBe(2);
    const selfApproveBatch = await auth(
      request(app).post(`/api/local-economy/operator/settlement-batches/${batch.body.batch.id}/approve`),
      operatorUser,
    ).send({});
    expect(selfApproveBatch.status).toBeGreaterThanOrEqual(400);
    const approvedBatch = await auth(
      request(app).post(`/api/admin/local-economy/settlement-batches/${batch.body.batch.id}/approve`),
      admin,
    ).send({});
    expect(approvedBatch.body.batch.status).toBe('approved');
    const payroll = await auth(
      request(app).post(`/api/local-economy/operator/settlement-batches/${batch.body.batch.id}/lines`),
      operatorUser,
    ).send({
      kind: 'payroll', payeeUserId: payee.id, amountMinor: 3000,
      idempotencyKey: `line-pay-${tag}`,
    });
    expect(payroll.status).toBe(201);
    const overLine = await auth(
      request(app).post(`/api/local-economy/operator/settlement-batches/${batch.body.batch.id}/lines`),
      operatorUser,
    ).send({
      kind: 'merchant', payeeUserId: stranger.id, amountMinor: 2001,
      idempotencyKey: `line-over-${tag}`,
    });
    expect(overLine.status).toBe(409);
    const merchant = await auth(
      request(app).post(`/api/local-economy/operator/settlement-batches/${batch.body.batch.id}/lines`),
      operatorUser,
    ).send({
      kind: 'merchant', payeeUserId: stranger.id, amountMinor: 2000,
      idempotencyKey: `line-merch-${tag}`,
    });
    expect(merchant.status).toBe(201);
    await auth(
      request(app).post(`/api/admin/local-economy/settlement-lines/${payroll.body.line.id}/pay`),
      admin,
    ).send({ amountMinor: 3000, receiptRef: `pay-r-${tag}` });
    await auth(
      request(app).post(`/api/local-economy/operator/settlement-lines/${merchant.body.line.id}/pay`),
      operatorUser,
    ).send({ amountMinor: 2000, receiptRef: `merch-r-${tag}` });
    const batchRows = (await pool.query(
      'SELECT status FROM le_settlement_batches WHERE id = $1', [batch.body.batch.id],
    )).rows;
    expect(batchRows[0].status).toBe('completed');
    const secondBatch = await auth(request(app).post('/api/local-economy/operator/settlement-batches'), operatorUser)
      .send({
        facilityId: facility.id, periodStart: day(-1), periodEnd: day(1),
        currencyCode: 'HTG', idempotencyKey: `batch2-${tag}`,
      });
    expect(secondBatch.status).toBe(409);

    // Notification outbox: committed with the state changes, delivered
    // once by the worker, retryable after failure.
    const outbox = (await pool.query(
      `SELECT event_kind, status FROM le_notification_outbox
        WHERE recipient_user_id = $1`,
      [resident.id],
    )).rows;
    expect(outbox.some((r) => r.event_kind === 'savings_withdrawal_status')).toBe(true);
    expect(outbox.some((r) => r.event_kind === 'referral_status')).toBe(true);
    const worker = require('../services/localEconomyNotifications');
    const sent = [];
    await worker.processLocalEconomyOutbox({
      db: pool, limit: 1000,
      notify: async (payload) => { sent.push(payload); return { ok: true }; },
    });
    expect(sent.some((p) => p.userId === resident.id
      && p.type === 'local_economy_update')).toBe(true);
    expect(JSON.stringify(sent)).not.toContain(`REF-${tag}`);
    const sentAfter = (await pool.query(
      `SELECT COUNT(*)::int AS n FROM le_notification_outbox
        WHERE recipient_user_id = $1 AND status = 'sent'`,
      [resident.id],
    )).rows[0].n;
    expect(sentAfter).toBeGreaterThan(0);
    await pool.query(
      `INSERT INTO le_notification_outbox
         (recipient_user_id, event_kind, entity_kind, entity_id, dedupe_key)
       VALUES ($1, 'ticket_status', 'ticket', $2, $3)`,
      [resident.id, crypto.randomUUID(), `retry-${tag}`],
    );
    await worker.processLocalEconomyOutbox({
      db: pool, limit: 1000,
      notify: async () => { throw new Error('provider down'); },
    });
    let retryRow = (await pool.query(
      'SELECT status, attempts FROM le_notification_outbox WHERE dedupe_key = $1',
      [`retry-${tag}`],
    )).rows[0];
    expect(retryRow.status).toBe('pending');
    expect(Number(retryRow.attempts)).toBe(1);
    await pool.query(
      `UPDATE le_notification_outbox SET next_attempt_at = NOW() - INTERVAL '1 minute'
        WHERE dedupe_key = $1`,
      [`retry-${tag}`],
    );
    await worker.processLocalEconomyOutbox({
      db: pool, limit: 1000,
      notify: async () => ({ ok: true }),
    });
    retryRow = (await pool.query(
      'SELECT status FROM le_notification_outbox WHERE dedupe_key = $1',
      [`retry-${tag}`],
    )).rows[0];
    expect(retryRow.status).toBe('sent');
  });

});

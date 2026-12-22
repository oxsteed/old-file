'use strict';

// Local Economy Backbone P1+P2+P3 against the real database: registry ->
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


});

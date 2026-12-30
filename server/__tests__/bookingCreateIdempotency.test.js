'use strict';

/**
 * D-2563: POST /bookings honors clientRequestId / Idempotency-Key.
 * The (customer_id, client_request_id) unique index existed since
 * migration 806 but the main booking route ignored the key, so an
 * offline retry created a second request and a second notification.
 */

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/chatAgreements', () => ({
  checkScheduleAgreementGate: jest.fn().mockResolvedValue({ blocked: false, agreements: [] }),
}));
jest.mock('../services/bookingRequestLifecycle', () => ({
  validateBookingSlot: jest.fn().mockResolvedValue({ ok: true }),
  toCalendarBooking: jest.fn(() => null),
  isProviderForBooking: jest.fn().mockResolvedValue(false),
  pendingRescheduleProposalsForBookings: jest.fn().mockResolvedValue(new Map()),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(true),
}));
jest.mock('../growth/emit', () => ({
  emitDomainEvent: jest.fn().mockResolvedValue(undefined),
  serviceEventProps: jest.fn(() => ({})),
}));
jest.mock('../analytics/promotionAttribution', () => ({
  attributePromotionConversion: jest.fn(),
}));

const { sendNotification } = require('../services/notificationService');
const controller = require('../controllers/bookingController');
const { matchesBearerToken } = require('../security/bearerTokens');

const REQUEST_ID = '55555555-5555-4555-8555-555555555555';
const HELPER_ID = '66666666-6666-4666-8666-666666666666';
const CUSTOMER_ID = '77777777-7777-4777-8777-777777777777';

function futureDate(days = 3) {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: CUSTOMER_ID, first_name: 'Customer', last_name: 'One' };
    next();
  });
  app.post('/api/bookings', controller.createBookingRequest);
  return app;
}

let storedBooking;

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  storedBooking = null;
  mockQuery.mockImplementation(async (sql, params = []) => {
    const text = String(sql);
    if (text.includes('FROM booking_requests WHERE customer_id = $1 AND client_request_id = $2')) {
      return { rows: storedBooking ? [storedBooking] : [] };
    }
    if (text.includes('INSERT INTO booking_requests')) {
      storedBooking = {
        id: params[0],
        customer_id: params[1],
        helper_id: params[2],
        business_id: params[3],
        service_name: params[4],
        requested_date: params[5],
        requested_start_time: params[6],
        requested_end_time: params[7],
        service_location: params[8],
        description: params[9],
        status: 'pending',
        availability_mode: params[12],
        client_request_id: params[29],
        client_request_fingerprint: params[30],
        confirmation_hours: params[11],
        booked_by_user_id: params[19],
        recipient_name: params[21],
        status_token: params[26],
        recipient_token: params[27],
      };
      return { rows: [storedBooking] };
    }
    if (text.includes('FROM users u') && text.includes('helper_profiles')) {
      return {
        rows: [{
          id: HELPER_ID,
          role: 'helper',
          is_active: true,
          deleted_at: null,
          helper_capability_granted: true,
          is_hidden_by_admin: false,
          allow_booking: true,
        }],
      };
    }
    return { rows: [] };
  });
});

function body(overrides = {}) {
  return {
    helperId: HELPER_ID,
    serviceName: 'Ceiling fan installation',
    requestedDate: futureDate(),
    requestedStartTime: '10:00',
    requestedEndTime: '11:00',
    clientRequestId: REQUEST_ID,
    source: 'android',
    ...overrides,
  };
}

test('a retry with the same key replays the original booking, one insert, one notification', async () => {
  const app = buildApp();
  const first = await request(app).post('/api/bookings')
    .set('Idempotency-Key', REQUEST_ID).send(body());
  const retry = await request(app).post('/api/bookings')
    .set('Idempotency-Key', REQUEST_ID).send(body());

  expect(first.status).toBe(201);
  expect(first.body.idempotent).toBe(false);
  expect(retry.status).toBe(200);
  expect(retry.body.idempotent).toBe(true);
  expect(retry.body.data.id).toBe(first.body.data.id);
  expect(retry.body.data.serviceName).toBe('Ceiling fan installation');
  const inserts = mockQuery.mock.calls.filter(([sql]) => /INSERT INTO booking_requests/.test(sql));
  expect(inserts).toHaveLength(1);
  expect(inserts[0][1][29]).toBe(REQUEST_ID);
  expect(sendNotification).toHaveBeenCalledTimes(1);
});

test('named-recipient tokens are only shown on create, hashed at rest, never returned on replay', async () => {
  const app = buildApp();
  const payload = body({ recipientName: 'Test recipient' });
  const first = await request(app).post('/api/bookings').send(payload);
  expect(first.status).toBe(201);
  const { statusToken, recipientToken } = first.body.data;
  expect(typeof statusToken).toBe('string');
  expect(typeof recipientToken).toBe('string');
  expect(statusToken).not.toBe(recipientToken);
  expect(storedBooking.status_token).not.toBe(statusToken);
  expect(storedBooking.recipient_token).not.toBe(recipientToken);
  expect(matchesBearerToken(statusToken, storedBooking.status_token)).toBe(true);
  expect(matchesBearerToken(recipientToken, storedBooking.recipient_token)).toBe(true);
  const retry = await request(app).post('/api/bookings').send(payload);
  expect(retry.status).toBe(200);
  expect(retry.body.idempotent).toBe(true);
  expect(retry.body.data.id).toBe(first.body.data.id);
  expect(retry.body.data).not.toHaveProperty('statusToken');
  expect(retry.body.data).not.toHaveProperty('recipientToken');
  expect(JSON.stringify(retry.body)).not.toContain(statusToken);
  expect(JSON.stringify(retry.body)).not.toContain(recipientToken);
  expect(JSON.stringify(retry.body)).not.toContain(storedBooking.status_token);
  expect(JSON.stringify(retry.body)).not.toContain(storedBooking.recipient_token);
  expect(mockQuery.mock.calls.filter(([sql]) => /INSERT INTO booking_requests/.test(sql))).toHaveLength(1);
});

test('the same key with a different request is a 409, never a second booking', async () => {
  const app = buildApp();
  const first = await request(app).post('/api/bookings').send(body());
  const conflict = await request(app).post('/api/bookings')
    .send(body({ serviceName: 'Something else entirely' }));

  expect(first.status).toBe(201);
  expect(conflict.status).toBe(409);
  expect(conflict.body.code).toBe('booking_idempotency_conflict');
  const inserts = mockQuery.mock.calls.filter(([sql]) => /INSERT INTO booking_requests/.test(sql));
  expect(inserts).toHaveLength(1);
});

test('a malformed key or header/body mismatch rejects before database access', async () => {
  const app = buildApp();
  const malformed = await request(app).post('/api/bookings')
    .send(body({ clientRequestId: 'retry-1' }));
  expect(malformed.status).toBe(400);
  expect(malformed.body.code).toBe('validation_failed');

  const mismatch = await request(app).post('/api/bookings')
    .set('Idempotency-Key', '88888888-8888-4888-8888-888888888888')
    .send(body());
  expect(mismatch.status).toBe(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('without a key the legacy create path is unchanged', async () => {
  const app = buildApp();
  const payload = body();
  delete payload.clientRequestId;
  const response = await request(app).post('/api/bookings').send(payload);
  expect(response.status).toBe(201);
  expect(response.body.idempotent).toBe(false);
  const inserts = mockQuery.mock.calls.filter(([sql]) => /INSERT INTO booking_requests/.test(sql));
  expect(inserts).toHaveLength(1);
  expect(inserts[0][1][29]).toBeNull();
});

test.each([
  {serviceLocation:'123 Other Test Lane'}, {description:'New test instructions'},
  {confirmationHours:48}, {recipientName:'Other recipient'}, {recipientEmail:'other@example.invalid'},
  {siteContactName:'Other site contact'}, {siteContactEmail:'site@example.invalid'},
])('changes in reviewed material fields conflict: %j', async changes => {
  const app=buildApp();
  const payload=body({serviceLocation:'456 Test Lane', description:'Test instructions', confirmationHours:24});
  expect((await request(app).post('/api/bookings').send(payload)).status).toBe(201);
  const retry=await request(app).post('/api/bookings').send({...payload,...changes});
  expect(retry.status).toBe(409);
  expect(retry.body.code).toBe('booking_idempotency_conflict');
  expect(mockQuery.mock.calls.filter(([sql]) => /INSERT INTO booking_requests/.test(sql))).toHaveLength(1);
});

test('equivalent HH:mm and HH:mm:ss retry the same intent', async () => {
  const app=buildApp();
  const payload=body();
  expect((await request(app).post('/api/bookings').send(payload)).status).toBe(201);
  const retry=await request(app).post('/api/bookings').send({...payload,requestedStartTime:'10:00:00',requestedEndTime:'11:00:00'});
  expect(retry.status).toBe(200);
  expect(retry.body.idempotent).toBe(true);
});

test('booking filters apply to every viewer role', async () => {
  const app=express();app.use((req,res,next)=>{req.user={id:CUSTOMER_ID};next();});app.get('/api/bookings/mine',controller.getMyBookingRequests);
  const result=await request(app).get('/api/bookings/mine?status=pending&helperId='+HELPER_ID);
  expect(result.status).toBe(200);
  const [sql,params]=mockQuery.mock.calls.find(([sql])=>/SELECT \* FROM booking_requests WHERE/.test(sql));
  expect(sql).toContain('(customer_id = $1 OR recipient_user_id = $1 OR site_contact_user_id = $1) AND status = $2 AND helper_id = $3');
  expect(params).toEqual([CUSTOMER_ID,'pending',HELPER_ID]);
});

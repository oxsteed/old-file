'use strict';
const { mockQuery, resetMocks } = require('./setup');
jest.mock('../services/emailService', () => ({send:jest.fn().mockResolvedValue({id:'synthetic'})}));
const emailService = require('../services/emailService');
jest.dontMock('../utils/transaction');
const ctrl = require('../controllers/appointmentController');

const appointment = { id: 7, customer_id: 'customer', helper_id: 'helper', status: 'confirmed' };
function request(user = 'customer', body = {}) {
  return { params: { id: '7', reqId: '1' }, user: { id: user }, body };
}
function response() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
}
function future() {
  return { proposed_start: new Date(Date.now() + 86400000).toISOString(), proposed_end: new Date(Date.now() + 90000000).toISOString() };
}
beforeEach(()=>{resetMocks();jest.clearAllMocks();});

test('CA03 rejects a past proposal without writing', async () => {
  const res = response();
  await ctrl.requestReschedule(request('customer', { proposed_start: '2000-01-01T10:00:00Z', proposed_end: '2000-01-01T11:00:00Z' }), res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('CA01 a cancelled appointment cannot be revived by a response', async () => {
  mockQuery.mockImplementation(async sql => sql.includes('FROM appointments') ? { rows: [{...appointment, status:'cancelled'}] } : {rows:[]});
  const res = response();
  await ctrl.respondToReschedule(request('helper', { action:'accept' }), res);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('UPDATE appointments'))).toBe(false);
});

test('CA02/03 a response requires an unexpired and future proposal', async () => {
  mockQuery.mockImplementation(async sql => sql.includes('FROM appointments') ? {rows:[appointment]} : {rows:[]});
  const res = response();
  await ctrl.respondToReschedule(request('helper', {action:'accept'}), res);
  expect(res.status).toHaveBeenCalledWith(404);
  const lookup = mockQuery.mock.calls.find(([sql]) => sql.includes('SELECT * FROM appointment_reschedule_requests'))[0];
  expect(lookup).toContain('expires_at > clock_timestamp()');
  expect(lookup).toContain('proposed_start > clock_timestamp()');
});

test('CA11/AP31 replacement failure rolls back prior expiration and no false notification is enqueued', async () => {
  mockQuery.mockImplementation(async sql => {
    if (sql.includes('FROM appointments')) return {rows:[appointment]};
    if (sql.includes('INSERT INTO appointment_reschedule_requests')) throw Error('synthetic insert failure');
    return {rows:[]};
  });
  const res = response();
  await ctrl.requestReschedule(request('customer', future()), res);
  expect(res.status).toHaveBeenCalledWith(500);
  const queries = mockQuery.mock.calls.map(([sql]) => sql);
  expect(queries[0]).toBe('BEGIN');
  expect(queries[1]).toContain('FOR UPDATE');
  expect(queries.some(sql => sql.includes("SET status = 'expired'"))).toBe(true);
  expect(queries).toContain('ROLLBACK');
  expect(queries).not.toContain('COMMIT');
  expect(queries.some(sql => sql.includes('INSERT INTO calendar_notifications'))).toBe(false);
});

test('CA05 decline leaves existing appointment untouched and emits a truthful event', async () => {
  mockQuery.mockImplementation(async sql => {
    if (sql.includes('SELECT * FROM appointments')) return {rows:[appointment]};
    if (sql.includes('SELECT * FROM appointment_reschedule_requests')) return {rows:[{requested_by:'customer'}]};
    return {rows:[]};
  });
  const res = response();
  await ctrl.respondToReschedule(request('helper', {action:'decline'}), res);
  expect(res.status).toHaveBeenCalledWith(200);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('UPDATE appointments'))).toBe(false);
  const notice = mockQuery.mock.calls.find(([sql]) => sql.includes('INSERT INTO calendar_notifications'));
  expect(notice[1]).toEqual(['customer', '7', 'reschedule_declined']);
});

test('CA10 registered confirmation queues one durable event and sends no direct customer email', async () => {
  const appt={...appointment,status:'requested',source:'manual',scheduled_start_time:new Date(Date.now()+86400000*3)};
  mockQuery.mockImplementation(async sql=>{
    if(sql.includes('FROM appointments'))return {rows:[appt]};
    if(sql.includes('UPDATE appointments'))return {rows:[{...appt,status:'confirmed'}]};
    return {rows:[]};
  });
  const res=response();
  await ctrl.confirmAppointment(request('helper'),res);
  expect(res.status).toHaveBeenCalledWith(200);
  expect(emailService.send).not.toHaveBeenCalled();
  expect(mockQuery.mock.calls.filter(([sql])=>sql.includes('INSERT INTO calendar_notifications')&&sql.includes("'appointment_confirmed'"))).toHaveLength(1);
});
test('CA08 acceptance retires failed and pending old reminders before inserting new ones', async () => {
  const proposed = future();
  mockQuery.mockImplementation(async sql => {
    if (sql.includes('SELECT * FROM appointments')) return {rows:[appointment]};
    if (sql.includes('SELECT * FROM appointment_reschedule_requests')) return {rows:[{requested_by:'customer',proposed_start:proposed.proposed_start,proposed_end:proposed.proposed_end}]};
    if (sql.includes('UPDATE appointments')) return {rows:[{...appointment,scheduled_start_time:proposed.proposed_start}]};
    return {rows:[]};
  });
  await ctrl.respondToReschedule(request('helper', {action:'accept'}), response());
  const queries = mockQuery.mock.calls.map(([sql])=>sql);
  const i = queries.findIndex(sql=>sql.includes("AND notification_type IN ('reminder_24h'"));
  expect(queries[i]).toContain("status IN ('pending', 'failed')");
  expect(queries.slice(i+1).some(sql=>sql.includes('INSERT INTO calendar_notifications'))).toBe(true);
});

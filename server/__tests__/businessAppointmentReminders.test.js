'use strict';
const { mockQuery, resetMocks } = require('./setup');
const mockSendNotification = jest.fn(async () => ({ success: true }));
jest.mock('../services/notificationService', () => ({
  sendNotification: (...args) => mockSendNotification(...args),
}));
const { sendEmailOrThrow } = require('../utils/email');
const { processDueReminders } = require('../jobs/businessAppointmentReminders');

function mockDispatchEligible(eligible=true) {
  mockQuery.mockImplementation(async sql => {
    if(sql.includes('SELECT id FROM business_appointments')) return {rows:eligible?[{id:'appt-1'}]:[]};
    if(sql.includes('SELECT id FROM business_appointment_reminders')) return {rows:[{id:'rem-1'}]};
    return {rows:[],rowCount:1};
  });
}
beforeEach(() => { resetMocks(); mockDispatchEligible(); mockSendNotification.mockReset().mockResolvedValue({success:true}); sendEmailOrThrow.mockClear(); });

const dueRow = {
  reminder_id: 'rem-1',
  hours_before: 24,
  scheduled_at: new Date(Date.now() - 60000).toISOString(),
  appointment_id: 'appt-1',
  business_id: 7,
  service_id: 'svc-1',
  start_time: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
  end_time: new Date(Date.now() + 25 * 3600 * 1000).toISOString(),
  status: 'confirmed',
  customer_id: 'cust-1',
  customer_name: 'Jane',
  customer_email: 'jane@example.com',
  business_name: 'Acme Services',
  owner_id: 'owner-1',
  service_name: 'Deep clean',
};

describe('processDueReminders (P2-3-F04)', () => {
  test('sends a due reminder to customer and owner, then leaves it sent', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // supersede sweep
      .mockResolvedValueOnce({ rows: [dueRow] }) // due reminders
      .mockResolvedValueOnce({ rows: [{ id: 'rem-1', delivery_attempts: 1 }] }); // atomic claim
    const result = await processDueReminders();
    expect(result).toMatchObject({ sent: 1, failed: 0 });
    const notified = mockSendNotification.mock.calls.map(([arg]) => arg.userId).sort();
    expect(notified).toEqual(['cust-1', 'owner-1']);
    expect(mockSendNotification.mock.calls[0][0].type).toBe('appointment_reminder');
    const destinations = Object.fromEntries(mockSendNotification.mock.calls.map(([arg]) => [arg.userId,arg.action_url]));
    expect(destinations['cust-1']).toBe('/my-bookings?businessAppointment=appt-1');
    expect(destinations['owner-1']).toBe('/business/7/workspace/calendar');
    // guest email path not needed when customer_id exists
    expect(sendEmailOrThrow).not.toHaveBeenCalled();
  });

  test('emails the guest contact address when there is no customer_id', async () => {
    const guestRow = { ...dueRow, reminder_id: 'rem-2', customer_id: null };
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [guestRow] })
      .mockResolvedValueOnce({ rows: [{ id: 'rem-2', delivery_attempts: 1 }] });
    const result = await processDueReminders();
    expect(result.sent).toBe(1);
    expect(sendEmailOrThrow).toHaveBeenCalledTimes(1);
    expect(sendEmailOrThrow.mock.calls[0][0].to).toBe('jane@example.com');
  });

  test('a concurrently claimed reminder is skipped, not double-sent', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [dueRow] })
      .mockResolvedValueOnce({ rows: [] }); // claim lost the race
    const result = await processDueReminders();
    expect(result).toMatchObject({ sent: 0, failed: 0 });
    expect(mockSendNotification).not.toHaveBeenCalled();
  });

  test('cancelled appointments are never picked up', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const result = await processDueReminders();
    expect(result).toMatchObject({ sent: 0, failed: 0 });
    const dueQuery = mockQuery.mock.calls[1][0];
    expect(dueQuery).toMatch(/NOT IN \('cancelled', 'completed', 'no_show'\)/);
  });
});

test('BA01 both rejected recipients count as a failed reminder and do not mark sent', async () => {
  mockSendNotification.mockRejectedValue(new Error('synthetic outage'));
  mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[dueRow]}).mockResolvedValueOnce({rows:[{id:'rem-1',delivery_attempts:1}]});
  expect(await processDueReminders()).toEqual({sent:0,failed:1});
  const final = mockQuery.mock.calls.find(([sql])=>sql.includes('SET customer_delivered'))[1];
  expect(final).toEqual(['rem-1',1,false,false,false]);
});
test('BA01 partial failure saves successful recipient and retries only the outstanding one', async () => {
  mockSendNotification.mockResolvedValueOnce({success:false}).mockResolvedValueOnce({success:true});
  mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[dueRow]}).mockResolvedValueOnce({rows:[{id:'rem-1',delivery_attempts:1}]});
  expect(await processDueReminders()).toEqual({sent:0,failed:1});
  expect(mockQuery.mock.calls.find(([sql])=>sql.includes('SET customer_delivered'))[1]).toEqual(['rem-1',1,false,true,false]);
  resetMocks(); mockDispatchEligible(); mockSendNotification.mockClear();
  mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[dueRow]}).mockResolvedValueOnce({rows:[{id:'rem-1',delivery_attempts:2,owner_delivered:true}]});
  expect(await processDueReminders()).toEqual({sent:1,failed:0});
  expect(mockSendNotification).toHaveBeenCalledTimes(1);
  expect(mockSendNotification).toHaveBeenCalledWith(expect.objectContaining({userId:'cust-1'}));
});

test('OPS031 cancellation after lease before dispatch suppresses all sends', async()=>{
 mockDispatchEligible(false);
 mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[dueRow]}).mockResolvedValueOnce({rows:[{id:'rem-1',delivery_attempts:1}]});
 expect(await processDueReminders()).toEqual({sent:0,failed:0});
 expect(mockSendNotification).not.toHaveBeenCalled();
});
test('OPS029/030 reminder preserves precision on claim and formats in business zone', async()=>{
 const row={...dueRow,start_time:'2030-01-02T19:00:00.123Z',start_revision:'2030-01-02 19:00:00.123456+00',timezone:'America/New_York'};
 mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[row]}).mockResolvedValueOnce({rows:[{id:'rem-1',delivery_attempts:1}]});
 await processDueReminders();
 expect(mockQuery.mock.calls[2][1][1]).toBe(row.start_revision);
 expect(mockSendNotification.mock.calls[0][0].body).toMatch(/02:00 PM EST/);
});

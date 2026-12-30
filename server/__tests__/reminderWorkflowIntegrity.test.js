'use strict';
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn() }));
const { mockQuery, resetMocks } = require('./setup');
const { sendNotification } = require('../services/notificationService');
const { sendEmailOrThrow } = require('../utils/email');
const db = require('../db');
const { processConsultingSessionReminders } = require('../jobs/consultingSessionReminders');
const { sweepDriverDocumentRenewalReminders } = require('../services/driverDocumentRenewalService');
const { sweepBusinessTeamTaskDueNotices } = require('../jobs/businessTeamTaskDueNotices');
const { runVehicleServiceReminderJob } = require('../jobs/vehicleServiceReminderNotices');

beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

test('CS31–35 selected lead, persisted zone, meeting URL and revision are carried to actual delivery', async () => {
  const session = {id:7,session_id:1,starts_at:new Date(Date.now()+24*3600000-1000),timezone:'America/New_York',meeting_url:'https://example.invalid/meeting',lead:'24h',reminder_schedule_revision:2,email:'synthetic@example.invalid'};
  mockQuery.mockImplementation(async sql=>sql.includes('SELECT css.id')?{rows:[session]}:{rows:[]});
  await processConsultingSessionReminders();
  expect(sendEmailOrThrow).toHaveBeenCalledWith(expect.objectContaining({
    subject:expect.stringContaining('Tomorrow'),
    idempotencyKey:'consulting-session-reminder:7:2:24h',
    text:expect.stringContaining('https://example.invalid/meeting'),
  }));
  expect(sendEmailOrThrow.mock.calls[0][0].text).not.toContain('Invalid Date');
  const sql=mockQuery.mock.calls[0][0];
  expect(sql).toContain('AT TIME ZONE');
  expect(sql).toContain('css.meeting_link');
  expect(mockQuery.mock.calls.some(([s])=>s.includes('SET reminder_24h_sent_at'))).toBe(true);
  resetMocks(); jest.clearAllMocks();
  mockQuery.mockImplementation(async sql=>sql.includes('SELECT css.id')?{rows:[{...session,starts_at:new Date(Date.now()+30*60000),lead:'1h'}]}:{rows:[]});
  await processConsultingSessionReminders();
  expect(sendEmailOrThrow).toHaveBeenCalledWith(expect.objectContaining({idempotencyKey:'consulting-session-reminder:7:2:1h',subject:expect.stringContaining('Starts Soon')}));
  expect(mockQuery.mock.calls.some(([s])=>s.includes('SET reminder_1h_sent_at'))).toBe(true);
});
test('DV01/DV03 document selection filters notified thresholds and failure remains unstamped', async () => {
  const now = new Date('2030-01-01T00:00:00Z');
  const doc = {id:1,driver_user_id:'driver',document_type:'license',title:'Test licence',expires_at:'2030-01-02T00:00:00Z'};
  mockQuery.mockResolvedValueOnce({rows:[doc]});
  const sender = jest.fn().mockResolvedValue({success:false});
  expect(await sweepDriverDocumentRenewalReminders(db,{now,send:sender})).toEqual({notified:0,failed:1,skipped:0,examined:1});
  expect(mockQuery.mock.calls[0][0]).toContain('THEN reminder_1_sent_at IS NULL');
  expect(mockQuery.mock.calls).toHaveLength(1);
  mockQuery.mockResolvedValueOnce({rows:[doc]}).mockResolvedValueOnce({rowCount:1});
  sender.mockResolvedValue({success:true});
  expect(await sweepDriverDocumentRenewalReminders(db,{now,send:sender})).toEqual({notified:1,failed:0,skipped:0,examined:1});
  expect(sender.mock.calls[1][0].idempotencyKey).toBe('driver-document-renewal:1:2030-01-02T00:00:00.000Z:1');
  expect(mockQuery.mock.calls[2][1]).toEqual([1,doc.expires_at]);
});
test('DV03 task worker treats explicitly failed results as retriable', async () => {
  const task = {id:7,business_id:8,assignee_id:'worker',title:'Synthetic task'};
  mockQuery.mockResolvedValueOnce({rows:[task]});
  sendNotification.mockResolvedValue({success:false});
  expect(await sweepBusinessTeamTaskDueNotices(db)).toEqual({notified:0,failed:1,examined:1});
  expect(mockQuery.mock.calls).toHaveLength(1);
  mockQuery.mockResolvedValueOnce({rows:[task]}).mockResolvedValueOnce({rowCount:1});
  sendNotification.mockResolvedValue({success:true});
  expect(await sweepBusinessTeamTaskDueNotices(db)).toEqual({notified:1,failed:0,examined:1});
  expect(mockQuery.mock.calls[2][0]).toContain('SET due_notified_at');
});
test.each([499,500,501,1000])('VH31 scans all %i vehicles on both weekly runs', async count => {
  let cursor=0;
  const vehicles=Array.from({length:count},(_,i)=>({id:i+1,user_id:'owner',mileage:100,last_oil_change_mile:0}));
  mockQuery.mockImplementation(async (sql,params)=>{
    if(sql.includes('SELECT last_id')) return {rows:[{last_id:cursor}]};
    if(sql.includes('FROM user_vehicles')) return {rows:vehicles.filter(v=>v.id>params[1]).slice(0,params[0])};
    if(sql.includes('INSERT INTO job_sweep_cursors')) {cursor=params[1];return {rows:[]};}
    throw new Error('unexpected SQL');
  });
  for(let week=0;week<2;week++){
    expect(await runVehicleServiceReminderJob(db)).toEqual({checked:count,notified:0,failed:0});
    expect(cursor).toBe(0);
  }
});

test('CS31 no-show follow-up formats the selected timestamp in its stored zone', async () => {
  const { processConsultingNoShowFollowup } = require('../jobs/consultingNoShowFollowup');
  mockQuery.mockResolvedValueOnce({rows:[{id:7,session_id:1,scheduled_date:new Date('2030-01-09T00:00:00Z'),scheduled_time:'10:00',starts_at:new Date('2030-01-09T15:00:00Z'),timezone:'America/New_York',email:'synthetic@example.invalid'}]}).mockResolvedValue({rows:[]});
  await processConsultingNoShowFollowup();
  expect(sendEmailOrThrow).toHaveBeenCalledWith(expect.objectContaining({text:expect.stringContaining('10:00 AM EST')}));
  expect(sendEmailOrThrow.mock.calls[0][0].text).not.toContain('Invalid Date');
});

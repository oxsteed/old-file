'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../services/guestProfileChatVerification', () => {
  const actual = jest.requireActual('../services/guestProfileChatVerification');
  return { ...actual, verifyGuestCode: jest.fn() };
});

const chatController = require('../controllers/chatController');
const socketService = require('../services/socketService');
const { sendNotification } = require('../services/notificationService');
const guestProfileVerify = require('../services/guestProfileChatVerification');

const clientMessageId = '11111111-1111-4111-8111-111111111111';
const message = {
  id: 'profile-message-1',
  conversation_id: 'conversation-1',
  sender_id: 'customer-1',
  content: 'I need help with this job.',
  client_message_id: clientMessageId,
};

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'customer-1', email: 'customer@example.com' };
    next();
  });
  app.post('/api/chat/profile-message', chatController.profileChatMessage);
  app.post('/api/chat/sessions/guest', chatController.guestProfileChatSession);
  app.post('/api/chat/sessions/guest/claim', chatController.claimGuestProfileChatSessions);
  app.post('/api/chat/sessions/guest/verify', chatController.verifyGuestProfileChatCode);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  socketService.isOnline = jest.fn().mockReturnValue(true);
  socketService.broadcastToUser = jest.fn();
  socketService.broadcastNewGuestSession = jest.fn();
});

describe('profile chat delivery', () => {
  test('recovers a shared conversation when two guest claims converge concurrently', async () => {
    const session = {
      id: 'guest-session-1',
      helper_id: 'helper-1',
      business_id: null,
      guest_name: 'Guest One',
      guest_email: 'customer@example.com',
      message: 'Can you help?',
      created_at: '2026-09-22T12:00:00.000Z',
    };

    mockQuery
      .mockResolvedValueOnce({ rows: [{ id:'customer-1',first_name: 'Customer', last_name: 'One', email: session.guest_email,email_verified:true,is_active:true }] })
      .mockResolvedValueOnce({ rows: [session] })
      .mockResolvedValueOnce({ rows: [] }) // no conversation before the race
      .mockResolvedValueOnce({ rows: [] }) // another claim inserted it first
      .mockResolvedValueOnce({ rows: [{ id: 'conversation-shared' }] })
      .mockResolvedValueOnce({ rows: [{ sender_type: 'guest', sender_name: session.guest_name, message: session.message, created_at: session.created_at }] })
      .mockResolvedValueOnce({ rows: [{ id: 'message-1' }] })
      .mockResolvedValueOnce({ rows: [] }) // conversation timestamp
      .mockResolvedValueOnce({ rows: [] }); // mark inquiry claimed

    const res = await request(buildApp()).post('/api/chat/sessions/guest/claim');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ count: 1 }));
    expect(res.body.claimed[0]).toEqual(expect.objectContaining({ conversationId: 'conversation-shared' }));
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO conversations/.test(sql) && /ON CONFLICT DO NOTHING/.test(sql))).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) => /FROM conversations/.test(sql) && /FOR UPDATE/.test(sql))).toBe(true);
  });


  test('guest claim rejects unverified/deactivated account before reading or mutating any private inquiry',async()=>{
    for(const account of [null,{id:'customer-1',email:'customer@example.com',email_verified:false,is_active:true},{id:'customer-1',email:'customer@example.com',email_verified:true,is_active:false}]){
      resetMocks();mockQuery.mockResolvedValueOnce({rows:account?[account]:[]});
      const res=await request(buildApp()).post('/api/chat/sessions/guest/claim');
      expect(res.status).toBe(403);expect(res.body.code).toBe('verified_email_required');
      expect(mockQuery).toHaveBeenCalledTimes(1);expect(mockQuery.mock.calls[0][0]).toContain('FOR UPDATE');expect(mockQuery.mock.calls[0][0]).toContain('deleted_at IS NULL');
    }
  });
  test('guest claim matches locked current canonical email, never stale authentication snapshot',async()=>{
    mockQuery.mockResolvedValueOnce({rows:[{id:'customer-1',email:'new@example.test',email_verified:true,is_active:true}]}).mockResolvedValueOnce({rows:[]});
    const res=await request(buildApp()).post('/api/chat/sessions/guest/claim');
    expect(res.status).toBe(200);expect(res.body.count).toBe(0);expect(mockQuery.mock.calls[1][1]).toEqual(['new@example.test']);
  });
  test('replays a guest messenger booking before creating another appointment or mirror message', async () => {
    const requestId = '33333333-3333-4333-8333-333333333333';
    const booking = {
      id: 'booking-1',
      appointment_id: 44,
      guest_session_id: 'guest-session-1',
      helper_id: 'helper-1',
      business_id: 7,
      service_name: 'Ceiling fan installation',
      service_id: 'service-1',
      requested_date: '2026-09-25',
      requested_start_time: '10:00:00',
      requested_end_time: '11:00:00',
      status: 'pending',
    };
    const appointment = { id: 44, status: 'requested' };
    const mirror = {id:'mirror-1',message:'[booking_req:booking-1|pending|2026-09-25|10:00|11:00]',client_message_id:requestId};
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // agreement gate
      .mockResolvedValueOnce({ rows: [booking] })
      .mockResolvedValueOnce({ rows: [appointment] })
      .mockResolvedValueOnce({ rows: [mirror] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [booking] })
      .mockResolvedValueOnce({ rows: [appointment] })
      .mockResolvedValueOnce({ rows: [mirror] });

    const req = {
      body: {
        helperId: 'helper-1',
        businessId: 7,
        clientRequestId: requestId,
        requestedDate: '2026-09-25',
        requestedStartTime: '10:00',
        requestedEndTime: '11:00',
      },
      guestSession: {
        id: 'guest-session-1',
        helper_id: 'helper-1',
        business_id: 7,
        guest_name: 'Guest One',
        guest_email: 'guest@example.com',
      },
      user: null,
      get: jest.fn(() => undefined),
    };
    const first = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
    const retry = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };

    await chatController.createMessengerGuestBooking(req, first, jest.fn());
    await chatController.createMessengerGuestBooking(req, retry, jest.fn());

    expect(first.status).toHaveBeenCalledWith(200);
    expect(retry.status).toHaveBeenCalledWith(200);
    expect(retry.json).toHaveBeenCalledWith(expect.objectContaining({
      bookingId: booking.id,
      appointmentId: appointment.id,
      idempotent: true,
    }));
    expect(mockQuery.mock.calls.filter(([sql]) => /INSERT INTO appointments/.test(sql))).toHaveLength(0);
    expect(mockQuery.mock.calls.filter(([sql]) => /INSERT INTO guest_profile_chat_messages/.test(sql))).toHaveLength(0);
  });

  test('a missing guest booking mirror fails closed, then exact retry repairs it once', async () => {
    const requestId='33333333-3333-4333-8333-333333333333';
    const booking={id:'booking-1',appointment_id:44,guest_session_id:'guest-session-1',helper_id:'helper-1',
      business_id:null,service_name:'Fixture service',requested_date:'2026-09-25',
      requested_start_time:'10:00:00',requested_end_time:'11:00:00',status:'pending'};
    let stored=null, fail=true;
    mockQuery.mockImplementation(async (sql,params)=>{
      if(sql.includes('FROM booking_requests'))return {rows:[booking]};
      if(sql.includes('FROM appointments'))return {rows:[{id:44}]};
      if(sql.includes('FROM guest_profile_chat_messages'))return {rows:stored?[stored]:[]};
      if(sql.includes('guest_inquiry_viewer_prefs'))return {rows:[{level:'all',email_digest:false,muted:false}]};
      if(sql.includes('INSERT INTO guest_profile_chat_messages')){
        if(fail)throw new Error('synthetic mirror failure');
        stored={id:'mirror-1',message:params[2],client_message_id:params[3]};
        return {rows:[{id:stored.id}]};
      }
      return {rows:[]};
    });
    const req={body:{helperId:'helper-1',clientRequestId:requestId,requestedDate:'2026-09-25',requestedStartTime:'10:00',requestedEndTime:'11:00'},
      guestSession:{id:'guest-session-1',helper_id:'helper-1',business_id:null,guest_name:'Guest One',guest_email:'guest@example.invalid'},
      user:null,get:()=>undefined};
    const call=async()=>{const r={status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};await chatController.createMessengerGuestBooking(req,r,jest.fn());return r;};
    expect((await call()).status).toHaveBeenCalledWith(503);
    fail=false;
    const repaired=await call();
    expect(repaired.status).toHaveBeenCalledWith(200);
    expect(repaired.json).toHaveBeenCalledWith(expect.objectContaining({mirrorConfirmed:true,bookingId:'booking-1',appointmentId:44}));
    expect((await call()).status).toHaveBeenCalledWith(200);
    expect(mockQuery.mock.calls.filter(([sql])=>sql.includes('INSERT INTO guest_profile_chat_messages'))).toHaveLength(2);
    expect(mockQuery.mock.calls.filter(([sql])=>sql.includes('INSERT INTO appointments'))).toHaveLength(0);
    expect(socketService.broadcastToUser).toHaveBeenCalledTimes(1);
    req.body.requestedStartTime='12:00';
    expect((await call()).status).toHaveBeenCalledWith(409);
  });

  test('concurrent guest booking winner with different slot cannot receive an appointment from the losing request', async () => {
    const svc=require('../controllers/chatBookingRequestsController');
    const lifecycle=require('../services/bookingRequestLifecycle');
    const create=jest.spyOn(svc,'createGuestChatBookingRequest').mockResolvedValue({id:'winner',guest_session_id:'guest-session-1',
      helper_id:'helper-1',business_id:null,service_name:'Fixture',requested_date:'2026-09-25',requested_start_time:'12:00:00',
      requested_end_time:'13:00:00',status:'pending'});
    const slots=jest.spyOn(lifecycle,'validateBookingSlot').mockResolvedValue({ok:true});
    mockQuery.mockResolvedValue({rows:[]});
    const req={body:{helperId:'helper-1',clientRequestId:'33333333-3333-4333-8333-333333333333',requestedDate:'2026-09-25',
      requestedStartTime:'10:00',requestedEndTime:'11:00',serviceName:'Fixture'},
      guestSession:{id:'guest-session-1',helper_id:'helper-1',business_id:null,guest_name:'Guest One',guest_email:'guest@example.invalid'},user:null,get:()=>undefined};
    const res={status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};
    try {
      await chatController.createMessengerGuestBooking(req,res,jest.fn());
      expect(create).toHaveBeenCalledTimes(1);
      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({code:'booking_idempotency_conflict'}));
      expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO appointments'))).toBe(false);
    } finally {create.mockRestore();slots.mockRestore();}
  });

  test('partial guest booking recovery locks the appointment link and refuses another booking association', async () => {
    const booking={id:'booking-incomplete',appointment_id:null,guest_session_id:'guest-session-1',helper_id:'helper-1',business_id:null,
      service_name:'Fixture',requested_date:'2026-09-25',requested_start_time:'10:00:00',requested_end_time:'11:00:00',status:'pending'};
    let conflict=true;
    mockQuery.mockImplementation(async (sql,params)=>{
      if(sql.includes('WHERE guest_session_id = $1 AND client_request_id = $2'))return {rows:[booking]};
      if(sql.includes('SELECT a.* FROM appointments'))return {rows:[{id:44}]};
      if(sql.includes('SELECT 1 FROM booking_requests WHERE appointment_id'))return {rows:conflict?[{one:1}]:[]};
      if(sql.includes('UPDATE booking_requests SET appointment_id'))return {rows:[{...booking,appointment_id:44}]};
      if(sql.includes('INSERT INTO guest_profile_chat_messages'))return {rows:[{id:'mirror'}]};
      return {rows:[]};
    });
    const req={body:{helperId:'helper-1',clientRequestId:'33333333-3333-4333-8333-333333333333',serviceName:'Fixture',
      requestedDate:'2026-09-25',requestedStartTime:'10:00',requestedEndTime:'11:00'},
      guestSession:{id:'guest-session-1',helper_id:'helper-1',business_id:null,guest_name:'Guest One',guest_email:'guest@example.invalid'},user:null,get:()=>undefined};
    const call=async()=>{const r={status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};await chatController.createMessengerGuestBooking(req,r,jest.fn());return r;};
    expect((await call()).status).toHaveBeenCalledWith(409);
    expect(mockQuery.mock.calls.some(([sql])=>sql.includes('UPDATE booking_requests SET appointment_id'))).toBe(false);
    conflict=false;
    const repaired=await call();
    expect(repaired.status).toHaveBeenCalledWith(201);
    expect(repaired.json).toHaveBeenCalledWith(expect.objectContaining({mirrorConfirmed:true,appointmentId:44,bookingId:booking.id}));
    expect(mockQuery.mock.calls.some(([sql])=>sql.includes('pg_advisory_xact_lock'))).toBe(true);
    expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO appointments'))).toBe(false);
  });

  test('rejects a malformed guest booking request id before touching the database', async () => {
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
    await chatController.createMessengerGuestBooking({
      body: { clientRequestId: 'booking-retry-1' },
      user: null,
      get: jest.fn(() => undefined),
    }, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'validation_failed' }));
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('replays a committed live message without duplicate side effects', async () => {
    mockQuery
      // First request: admin-hidden check, availability, allow_live_chat gate,
      // conversation, insert, timestamp, sender.
      .mockResolvedValueOnce({ rows: [] }) // not admin-hidden
      .mockResolvedValueOnce({ rows: [{ is_available_now: true }] })
      .mockResolvedValueOnce({ rows: [{ allow_live_chat: true }] }) // P2-8-F10 gate
      .mockResolvedValueOnce({ rows: [{ id: 'conversation-1' }] })
      .mockResolvedValueOnce({ rows: [message] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ first_name: 'Customer', last_name: 'One', profile_photo_url: null }] })
      .mockResolvedValueOnce({ rows: [] }) // digest prefs lookup (slice H, item 74)
      .mockResolvedValueOnce({ rows: [] }) // message notification outbox
      // Retry: admin-hidden check, availability, allow_live_chat gate,
      // conversation, conflict, original message, sender.
      .mockResolvedValueOnce({ rows: [] }) // not admin-hidden
      .mockResolvedValueOnce({ rows: [{ is_available_now: true }] })
      .mockResolvedValueOnce({ rows: [{ allow_live_chat: true }] }) // P2-8-F10 gate
      .mockResolvedValueOnce({ rows: [{ id: 'conversation-1' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [message] })
      .mockResolvedValueOnce({ rows: [{ first_name: 'Customer', last_name: 'One', profile_photo_url: null }] });

    const app = buildApp();
    const body = {
      helperId: 'helper-1',
      destination: 'helper',
      clientMessageId,
      messages: [{ role: 'user', content: message.content }],
    };

    const first = await request(app).post('/api/chat/profile-message').send(body);
    const retry = await request(app).post('/api/chat/profile-message').send(body);

    expect(first.status).toBe(201);
    expect(first.body).toEqual(expect.objectContaining({ type: 'live', idempotent: false }));
    expect(retry.status).toBe(200);
    expect(retry.body).toEqual(expect.objectContaining({
      type: 'live',
      idempotent: true,
      message,
    }));
    expect(socketService.broadcastToUser).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls.filter(([sql]) => /UPDATE conversations/.test(sql))).toHaveLength(1);
  });

  test('rejects a malformed client message id before touching the database', async () => {
    const res = await request(buildApp())
      .post('/api/chat/profile-message')
      .send({
        helperId: 'helper-1',
        clientMessageId: 'retry-1',
        messages: [{ role: 'user', content: 'Hello' }],
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('validation_failed');
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('replays a public guest inquiry without sending duplicate notifications', async () => {
    const requestId = '22222222-2222-4222-8222-222222222222';
    mockQuery
      // First request: contact gate, inquiry insert, scoped viewer prefs, helper name.
      .mockResolvedValueOnce({ rows: [{ allow_guest_contact: true }] })
      .mockResolvedValueOnce({ rows: [{ id: 'guest-inquiry-1', created_at: '2026-09-22T12:00:00.000Z' }] })
      .mockResolvedValueOnce({ rows: [{level:'all',email_digest:false,muted:false}] })
      .mockResolvedValueOnce({ rows: [{ first_name: 'Helper', last_name: 'One' }] })
      // Retry: contact gate, conflict, original inquiry.
      .mockResolvedValueOnce({ rows: [{ allow_guest_contact: true }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'guest-inquiry-1', created_at: '2026-09-22T12:00:00.000Z' }] });

    const app = buildApp();
    const body = {
      helperId: 'helper-1',
      guestName: 'Guest One',
      guestEmail: 'guest@example.com',
      message: 'Can you help?',
      clientRequestId: requestId,
    };
    const first = await request(app).post('/api/chat/sessions/guest').send(body);
    const retry = await request(app).post('/api/chat/sessions/guest').send(body);


    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(retry.body).toEqual(expect.objectContaining({ id: 'guest-inquiry-1', idempotent: true }));
    expect(socketService.broadcastToUser).toHaveBeenCalledTimes(1);
  });
});

describe('A10 (Dec 1 batch): verify broadcasts stored legacy messages', () => {
  const verifyBody = { sessionId: 'session-1', guestEmail: 'g@example.com', code: '123456' };

  test('fresh verification of a queue session broadcasts it to the waiting room', async () => {
    guestProfileVerify.verifyGuestCode.mockResolvedValue({
      guestToken: 'tok', sessionId: 'session-1', helperId: null, businessId: null,
      expiresInSeconds: 86400, historyAccessExpiresAt: null,
    });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ guest_verified_at: null }] }) // was unverified
      .mockResolvedValueOnce({ rows: [{ guest_name: 'Guest', guest_email: 'g@example.com', helper_id: null, business_id: null }] })
      .mockResolvedValueOnce({ rows: [{ message: 'Hello?', created_at: '2026-12-02T12:00:00.000Z' }] });

    const res = await request(buildApp()).post('/api/chat/sessions/guest/verify').send(verifyBody);

    expect(res.status).toBe(200);
    expect(socketService.broadcastNewGuestSession).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'session-1', initialMessage: 'Hello?' })
    );
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test('fresh verification of a targeted session notifies its provider directly', async () => {
    guestProfileVerify.verifyGuestCode.mockResolvedValue({
      guestToken: 'tok', sessionId: 'session-1', helperId: 'helper-1', businessId: null,
      expiresInSeconds: 86400, historyAccessExpiresAt: null,
    });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ guest_verified_at: null }] }) // was unverified
      .mockResolvedValueOnce({ rows: [{ guest_name: 'Guest', guest_email: 'g@example.com', helper_id: 'helper-1', business_id: null }] })
      .mockResolvedValueOnce({ rows: [{ message: 'Hello?', created_at: '2026-12-02T12:00:00.000Z' }] })
      .mockResolvedValueOnce({rows:[{level:'all', email_digest:false,muted:false}]});

    const res = await request(buildApp()).post('/api/chat/sessions/guest/verify').send(verifyBody);

    expect(res.status).toBe(200);
    expect(socketService.broadcastNewGuestSession).not.toHaveBeenCalled();
    expect(socketService.broadcastToUser).toHaveBeenCalledWith(
      'helper-1', 'profile_chat:new_message', expect.objectContaining({ guestSessionId: 'session-1' })
    );
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: 'helper-1', type: 'new_message' }));
  });

  test('fresh verification of a modern session (no stored messages) stays silent', async () => {
    guestProfileVerify.verifyGuestCode.mockResolvedValue({
      guestToken: 'tok', sessionId: 'session-1', helperId: 'helper-1', businessId: null,
      expiresInSeconds: 86400, historyAccessExpiresAt: null,
    });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ guest_verified_at: null }] }) // was unverified
      .mockResolvedValueOnce({ rows: [{ guest_name: 'Guest', guest_email: 'g@example.com', helper_id: 'helper-1', business_id: null }] })
      .mockResolvedValueOnce({ rows: [] }); // no stored guest messages

    const res = await request(buildApp()).post('/api/chat/sessions/guest/verify').send(verifyBody);

    expect(res.status).toBe(200);
    expect(socketService.broadcastNewGuestSession).not.toHaveBeenCalled();
    expect(socketService.broadcastToUser).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test('re-verify does not re-broadcast', async () => {
    guestProfileVerify.verifyGuestCode.mockResolvedValue({
      guestToken: 'tok', sessionId: 'session-1', helperId: null, businessId: null,
      expiresInSeconds: 86400, historyAccessExpiresAt: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ guest_verified_at: '2026-12-02T11:00:00.000Z' }] });

    const res = await request(buildApp()).post('/api/chat/sessions/guest/verify').send(verifyBody);

    expect(res.status).toBe(200);
    expect(socketService.broadcastNewGuestSession).not.toHaveBeenCalled();
    expect(socketService.broadcastToUser).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
    expect(mockQuery).toHaveBeenCalledTimes(1); // only the before-read
  });
});

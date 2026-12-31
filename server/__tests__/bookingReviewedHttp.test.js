'use strict';
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../utils/logger',()=>({info:jest.fn(),warn:jest.fn(),error:jest.fn(),debug:jest.fn()}));
jest.mock('../services/socketService',()=>({broadcastToUser:jest.fn(),broadcastToConversation:jest.fn(),broadcastToBusinessCalendar:jest.fn(),userHasBusinessPermission:jest.fn().mockResolvedValue(true),io:null}));
const pool=require('../db');
const lifecycle=require('../services/bookingRequestLifecycle');
  test('calendar and chat HTTP handlers reject omitted reviewed revision after customer authorization',async()=>{
    const express=require('express'),request=require('supertest');
    const calendar=require('../controllers/bookingController');
    const chat=require('../controllers/chatBookingRequestsController');
    const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:'c1'};next()});
    app.post('/bookings/:bookingId/counter-propose/respond',calendar.respondToCounterPropose);
    app.post('/chat/booking-requests/:id/customer-accept',chat.customerAcceptBookingRequest);
    app.post('/chat/booking-requests/:id/customer-decline',chat.customerDeclineBookingRequest);
    const booking={id:'synthetic',helper_id:'h1',customer_id:'c1',status:'counter_proposed',counter_proposed_at:'2026-12-01T10:00:00Z'};
    pool.query.mockReset();
    const provider=jest.spyOn(lifecycle,'isProviderForBooking').mockResolvedValue(false);
    try {
      for(const [url,body] of [
       ['/bookings/synthetic/counter-propose/respond',{action:'accept'}],
       ['/bookings/synthetic/counter-propose/respond',{action:'decline'}],
       ['/chat/booking-requests/synthetic/customer-accept',{}],
       ['/chat/booking-requests/synthetic/customer-decline',{}],
      ]){
        pool.query.mockResolvedValueOnce({rows:[booking]});
        const res=await request(app).post(url).send(body);
            expect({url,status:res.status,code:res.body.code,body:res.body}).toMatchObject({url,status:409,code:'proposal_changed'});
      }
      expect(pool.query.mock.calls.map(([sql])=>sql).join('\n')).not.toMatch(/UPDATE booking_requests/);
    } finally { provider.mockRestore(); }
  });

'use strict';
const {canLinkBookingThread}=require('../services/bookingThreadScope');
const u=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const own={customerId:u(1),helperId:u(2),businessId:7,conversationId:u(3),guestSessionId:u(4)};

test('conversation and claimed guest link both bind customer, helper, tenant and conversation',async()=>{
  const query=jest.fn().mockResolvedValue({rows:[{one:1}]});
  expect(await canLinkBookingThread({query},own)).toBe(true);
  expect(query.mock.calls[0][0]).toContain('c.customer_id=$2');
  expect(query.mock.calls[0][0]).toContain('c.helper_id=$3');
  expect(query.mock.calls[0][0]).toContain('business_id IS NOT DISTINCT FROM $4::int');
  expect(query.mock.calls[0][1]).toEqual([own.conversationId,own.customerId,own.helperId,7]);
  expect(query.mock.calls[1][0]).toContain('g.claimed_user_id=$2');
  expect(query.mock.calls[1][0]).toContain('g.claimed_conversation_id=$5::uuid');
  expect(query.mock.calls[1][1]).toEqual([own.guestSessionId,own.customerId,own.helperId,7,own.conversationId]);
});
test('foreign conversation and unclaimed guest thread are both denied before agreement reads',async()=>{
  const query=jest.fn().mockResolvedValueOnce({rows:[]});
  expect(await canLinkBookingThread({query},own)).toBe(false);
  expect(query).toHaveBeenCalledTimes(1);
  query.mockReset().mockResolvedValueOnce({rows:[{}]}).mockResolvedValueOnce({rows:[]});
  expect(await canLinkBookingThread({query},own)).toBe(false);
});
test('malformed IDs fail without database access, unlinked booking unchanged',async()=>{
  const query=jest.fn();
  expect(await canLinkBookingThread({query},{...own,conversationId:'not-a-uuid'})).toBe(false);
  expect(await canLinkBookingThread({query},{...own,conversationId:null,guestSessionId:null})).toBe(true);
  expect(query).not.toHaveBeenCalled();
});

test('authenticated booking controller rejects unrelated conversation before agreement gate or insert',async()=>{
  const {mockQuery,resetMocks}=require('./setup');
  resetMocks();
  mockQuery.mockResolvedValueOnce({rows:[]});
  const controller=require('../controllers/bookingController');
  const res={status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};
  await controller.createBookingRequest({user:{id:own.customerId},body:{helperId:own.helperId,conversationId:own.conversationId,
    serviceName:'Fixture service',requestedDate:'2027-01-02',requestedStartTime:'10:00',requestedEndTime:'11:00'}},res);
  expect(res.status).toHaveBeenCalledWith(403);
  expect(mockQuery).toHaveBeenCalledTimes(1);
  expect(mockQuery.mock.calls[0][0]).toContain('FROM conversations');
});
test('verified guest cannot supply an unrelated primary conversation to the booking agreement gate',async()=>{
  const {mockQuery,resetMocks}=require('./setup');
  resetMocks();
  const controller=require('../controllers/chatController');
  const res={status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};
  await controller.createMessengerGuestBooking({user:null,guestSession:{id:own.guestSessionId,helper_id:own.helperId,business_id:null},
    body:{helperId:own.helperId,conversationId:own.conversationId,guestSessionId:own.guestSessionId}},res,jest.fn());
  expect(res.status).toHaveBeenCalledWith(403);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('registered messenger booking retry repairs durable scoped chat marker without a new booking',async()=>{
  const {mockQuery,resetMocks}=require('./setup');
  resetMocks();
  const req={user:{id:own.customerId,first_name:'Fixture'},body:{helperId:own.helperId,
    conversationId:own.conversationId,serviceName:'Fixture',requestedDate:'2027-01-02',
    requestedStartTime:'10:00',requestedEndTime:'11:00',source:'messenger_picker',clientRequestId:u(5)}};
  const booking={id:u(6),customer_id:own.customerId,helper_id:own.helperId,conversation_id:own.conversationId,
    business_id:null,source:'messenger_picker',client_request_id:u(5),service_name:'Fixture',
    requested_date:'2027-01-02',requested_start_time:'10:00:00',requested_end_time:'11:00:00',status:'pending'};
  mockQuery.mockImplementation(async sql=>sql.includes('FROM conversations')?{rows:[{}]}:
    sql.includes('FROM booking_requests')?{rows:[booking]}:{rows:[]});
  const ctl=require('../controllers/bookingController');
  const chat=require('../controllers/chatBookingRequestsController');
  const mirror=jest.spyOn(chat,'postStatusToThreadForLifecycle').mockResolvedValueOnce(null).mockResolvedValueOnce({
    id:u(7),content:`[booking_req:${booking.id}|pending|2027-01-02|10:00|11:00]`,sender_id:own.customerId,client_message_id:u(5)
  });
  const call=async()=>{const r={status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};await ctl.createBookingRequest(req,r);return r;};
  try {
    expect((await call()).status).toHaveBeenCalledWith(503);
    const repaired=await call();
    expect(repaired.status).toHaveBeenCalledWith(200);
    expect(repaired.json).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({mirrorConfirmed:true,chatMessage:expect.objectContaining({id:u(7)})})}));
    expect(mirror).toHaveBeenCalledWith(expect.objectContaining({actorId:own.customerId,clientMessageId:u(5)}));
    expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO booking_requests'))).toBe(false);
  } finally {mirror.mockRestore();}
});

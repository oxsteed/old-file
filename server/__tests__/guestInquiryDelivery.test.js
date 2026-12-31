'use strict';

jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));
const { sendNotification } = require('../services/notificationService');
const { deliverGuestInquiry } = require('../services/guestInquiryDelivery');

const notification = {
  userId: '00000000-0000-4000-8000-000000000001',
  type: 'new_message', title: 'Synthetic guest alert', body: 'synthetic private guest text',
  data: { guestSessionId: '00000000-0000-4000-8000-000000000002' },
  action_url: '/helper/messages',
  idempotencyKey: 'guest-profile-message:fixture:42:provider',
};
const sessionId = '00000000-0000-4000-8000-000000000002';

function fixture(prefs) {
  const query = jest.fn().mockResolvedValueOnce({ rows: prefs ? [prefs] : [] });
  query.mockResolvedValue({ rows: [] });
  return { dbClient: { query }, emit: jest.fn(), query };
}
beforeEach(() => jest.clearAllMocks());

test('no authorized recipient receives no socket or notification, even when a caller selected the user', async () => {
  const {dbClient,emit,query} = fixture(null);
  expect(await deliverGuestInquiry({ notification,sessionId,body:notification.body,dbClient,emit }))
    .toEqual({authorized:false,notified:false});
  expect(emit).not.toHaveBeenCalled();
  expect(sendNotification).not.toHaveBeenCalled();
  expect(query.mock.calls[0][0]).toContain('claimed_user_id IS NULL');
  expect(query.mock.calls[0][0]).toContain('view_assigned');
  expect(query.mock.calls[0][1]).toEqual([sessionId,notification.userId]);
});

test.each([{level:'none',muted:false},{level:'all',muted:true},{level:'mentions',first_name:'Rosa',muted:false}])(
  'suppressed alert still delivers authorized timeline but no notification or queue: %p', async prefs => {
    const {dbClient,emit,query}=fixture(prefs);
    expect(await deliverGuestInquiry({notification,sessionId,body:notification.body,dbClient,emit}))
      .toEqual({authorized:true,notified:false});
    expect(emit).toHaveBeenCalledWith(false);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
  });

test('mention digest queues metadata only and sends in-app/push without immediate email', async () => {
  const {dbClient,emit,query}=fixture({level:'mentions',first_name:'Rosa',muted:false,email_digest:true});
  await deliverGuestInquiry({notification,sessionId,messageId:42,body:'@Rosa synthetic private body',dbClient,emit});
  expect(emit).toHaveBeenCalledWith(true);
  expect(query.mock.calls[1][0]).toContain('ON CONFLICT (event_key) DO NOTHING');
  expect(query.mock.calls[1][1]).toEqual([notification.userId,sessionId,42,notification.idempotencyKey,true]);
  expect(sendNotification).toHaveBeenCalledWith({...notification,emailChannel:false});
});

test('ordinary alert sends email through standard account preferences without queue', async () => {
  const {dbClient,emit,query}=fixture({level:'all',muted:false,email_digest:false});
  await deliverGuestInquiry({notification,sessionId,body:notification.body,dbClient,emit});
  expect(emit).toHaveBeenCalledWith(true);
  expect(query).toHaveBeenCalledTimes(1);
  expect(sendNotification).toHaveBeenCalledWith({...notification,emailChannel:true});
});

test('guest alerts cannot accidentally forward an unrelated notification type or arbitrary channel overrides', async () => {
  const {dbClient}=fixture({level:'all',muted:false,email_digest:false});
  await deliverGuestInquiry({notification:{...notification,type:'safety_sos',pushChannel:false,inAppChannel:false},sessionId,body:notification.body,dbClient});
  expect(sendNotification).toHaveBeenCalledWith({...notification,emailChannel:true});
});

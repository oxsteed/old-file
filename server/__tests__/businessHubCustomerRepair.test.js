'use strict';
const {localStamp,localInstant}=require('../services/businessBookingClock');
const {enqueueBusinessMessageSync,clearBusinessMessageSync,recoverPendingBusinessMessages,reconcileLinkedBusinessConversation}=require('../services/businessConversationSync');
const {encodeCursor,decodeCursor}=require('../services/businessCustomer360');
describe('business schedule clock',()=>{
  test('business-local time is deterministic and independent of device timezone',()=>{
    expect(localInstant('2030-01-02T09:00','America/New_York').toISOString()).toBe('2030-01-02T14:00:00.000Z');
    expect(localStamp('2030-07-02T13:00:00Z','America/New_York')).toBe('2030-07-02T09:00:00');
  });
  test('spring forward gaps and fall back ambiguous hours are rejected',()=>{
    expect(()=>localInstant('2027-03-14T02:30','America/New_York')).toThrow(/ambiguous|does not exist/);
    expect(()=>localInstant('2027-11-07T01:30','America/New_York')).toThrow(/ambiguous|does not exist/);
  });
});
describe('bounded, tenant-pinned mirror intent',()=>{
  test('enqueue and delete require canonical source and tenant match; direct history recovery refuses ambiguous/unlinked scope',async()=>{
    const db={query:jest.fn().mockResolvedValue({rows:[]})};
    await enqueueBusinessMessageSync(db,{businessId:12,conversationId:'c',messageId:'m'});
    expect(db.query.mock.calls[0][0]).toMatch(/m.id=\$1 AND c.id=\$2 AND c.business_id=\$3/);
    expect(db.query.mock.calls[0][1]).toEqual(['m','c',12]);
    await clearBusinessMessageSync(db,{businessId:12,conversationId:'c',messageId:'m'});
    expect(db.query.mock.calls[1][0]).toMatch(/bm.legacy_message_id=q.primary_message_id/);
    const result=await reconcileLinkedBusinessConversation(db,{businessId:12,businessConversationId:'b'});
    expect(result.eligible).toBe(false);
    expect(db.query.mock.calls[2][0]).toMatch(/c.business_id=bc.business_id AND c.customer_id=bc.customer_id/);
    expect(db.query.mock.calls[2][0]).toMatch(/NOT EXISTS/);
    await expect(recoverPendingBusinessMessages(db,{businessId:12,limit:101})).rejects.toThrow(/limit/);
  });
  test('dry-run only examines metadata and never performs a mirror write',async()=>{
    const db={query:jest.fn().mockResolvedValue({rows:[{id:'m'},{id:'n'}]})};
    const result=await recoverPendingBusinessMessages(db,{businessId:12,limit:1,dryRun:true});
    expect(result).toEqual({examined:1,recovered:0,unresolved:0,more:true,dryRun:true});
    expect(db.query).toHaveBeenCalledTimes(1);
    expect(db.query.mock.calls[0][0]).not.toMatch(/m\.\*/);
  });
});
test('Customer 360 keyset retains PostgreSQL microsecond precision',()=>{
  const at='2030-01-02 02:01:10.123456+00';
  expect(decodeCursor(encodeCursor({last_at:new Date(at),cursor_at:at,rkey:'c-1'}))).toEqual({at,key:'c-1'});
});

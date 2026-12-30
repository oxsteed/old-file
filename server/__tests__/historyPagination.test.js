'use strict';
const { scopeFor, encodeCursor, decodeCursor } = require('../utils/historyPagination');

test('opaque history cursor is scoped, validated, bounded and retains microseconds', () => {
  const scope=scopeFor('orders','account-a',null);
  const record={kind:'orders',scope,at:'2026-12-30 18:00:00.123456+00',id:'9223372036854775807'};
  expect(decodeCursor(encodeCursor(record),scope,'orders')).toEqual(record);
  for(const change of [
    {scope:scopeFor('orders','account-b',null)},
    {kind:'conversations'},
    {at:'2026-02-30 12:00:00+00'},
    {at:'2026-12-30 25:00:00+00'},
    {id:'9223372036854775808'},
    {id:'number; DROP TABLE food_orders'},
  ]) expect(()=>decodeCursor(encodeCursor({...record,...change}),scope,'orders')).toThrow(/Invalid history cursor/);
  expect(()=>decodeCursor('c'.repeat(7001),scope,'orders')).toThrow(/Invalid history cursor/);
});
test('conversation cursor cannot accept duplicate initial ids or half a keyset anchor',()=>{
  const scope=scopeFor('conversations','account-a',null,false);
  const initial='00000000-0000-4000-8000-000000000001';
  const record={kind:'conversations',scope,snapshot:'2026-12-30T18:00:00Z',initialIds:[initial],at:null,id:null};
  expect(decodeCursor(encodeCursor(record),scope,'conversations')).toEqual(record);
  expect(()=>decodeCursor(encodeCursor({...record,initialIds:[initial,initial]}),scope,'conversations')).toThrow();
  expect(()=>decodeCursor(encodeCursor({...record,at:'-infinity'}),scope,'conversations')).toThrow();
});

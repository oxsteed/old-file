'use strict';
const { assertStopSequence, assertExtraStopAction, virtualStops, coreStopIds, closePendingStops, reconcileConfirmedPickup } = require('../services/deliveryJobStopsService');
const stops = () => [
 {id:'9007199254740993',stop_type:'pickup',is_core:true,status:'completed',stop_order:1},
 {id:'9007199254740995',stop_type:'dropoff',status:'pending',stop_order:2},
 {id:'9007199254740996',stop_type:'pickup',status:'pending',stop_order:3},
 {id:'9007199254740994',stop_type:'dropoff',is_core:true,status:'pending',stop_order:4},
];
test('pending additional stops refuse final proof, ordered completion and explicit skip allow only final core',()=>{
 const rows=stops(),job={status:'in_transit'};
 expect(()=>assertStopSequence(rows,'delivered')).toThrow(/every remaining additional stop/);
 expect(()=>assertExtraStopAction(job,rows,rows[2])).toThrow(/next pending/);
 expect(()=>assertExtraStopAction(job,rows,rows[3])).toThrow(/main stop/);
 expect(()=>assertExtraStopAction({status:'assigned'},rows,rows[1])).toThrow(/Confirm pickup/);
 expect(()=>assertExtraStopAction(job,rows,rows[1])).not.toThrow();
 rows[1].status='completed';
 expect(()=>assertExtraStopAction(job,rows,rows[2],{skip:true})).not.toThrow();
 rows[2].status='skipped';
 expect(assertStopSequence(rows,'delivered')).toBe(rows[3]);
 rows[3].status='skipped';
 expect(()=>assertStopSequence(rows,'delivered')).toThrow(/main stop was skipped/);
});
test('legacy core uses exact bigint initial identities; terminal returns do not invent dropoff',()=>{
 const rows=stops().map(s=>({...s,is_core:false}));
 expect([...coreStopIds(rows)]).toEqual(['9007199254740993','9007199254740994']);
 const returned=virtualStops({id:'1',status:'returned',picked_up_at:'2027-01-01',returned_at:'2027-01-02'});
 expect(returned.map(s=>s.status)).toEqual(['completed','skipped']);
 expect(virtualStops({id:'2',status:'cancelled'}).map(s=>s.status)).toEqual(['skipped','skipped']);
});
test('legacy pickup repair uses confirmed timestamp and actor, never fabricated pickup; close preserves completed',async()=>{
 const rows=stops();rows[0].status='pending';const client={query:jest.fn().mockResolvedValue({rowCount:1})};
 await reconcileConfirmedPickup(client,{id:'1'},rows);
 expect(client.query).not.toHaveBeenCalled();
 await reconcileConfirmedPickup(client,{id:'1',picked_up_at:'2027-01-01',pickup_confirmed_by_user_id:'actor'},rows);
 expect(client.query.mock.calls[0][1]).toEqual([rows[0].id,'1','2027-01-01','actor']);
 expect(rows[0].status).toBe('completed');
 await closePendingStops(client,'1','actor');
 expect(client.query.mock.calls[1][0]).toMatch(/status='pending'/);
});

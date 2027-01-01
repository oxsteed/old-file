import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliveryStopPlan } from '../components/delivery/deliveryStopPlan.js';
test('driver proof follows confirmed custody and settles every extra, never manual core',()=>{
 const job={status:'in_transit',picked_up_at:'2027-01-01'};
 const stops=[{id:'1',stop_type:'pickup',is_core:true,status:'pending',stop_order:1},{id:'3',stop_type:'dropoff',status:'pending',stop_order:2},{id:'2',stop_type:'dropoff',is_core:true,status:'pending',stop_order:3}];
 const plan=deliveryStopPlan(job,stops);assert.equal(plan.proofReady,false);assert.equal(plan.pendingExtras[0].id,'3');
 stops[1].status='skipped';assert.equal(deliveryStopPlan(job,stops).proofReady,true);
 assert.equal(deliveryStopPlan({...job,dispatch_state:'exception'},stops).proofReady,false);
 assert.equal(deliveryStopPlan({...job,picked_up_at:null},stops).proofReady,false);
 assert.equal(deliveryStopPlan(job,[]).proofReady,false);
});

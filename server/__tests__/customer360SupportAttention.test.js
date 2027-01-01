'use strict';
const {supportAttention}=require('../services/customer360Workspace');
const date='2027-01-01T12:00:00Z',now=Date.parse(date);
const past='2027-01-01T10:00:00Z',future='2027-01-01T13:00:00Z';
test('completed obligation flags remain historical, not active customer attention',()=>{
  for(const status of ['resolved','closed','merged'])expect(supportAttention({status,sla_due_at:past,sla_first_response_breached:true},now)).toBeNull();
  expect(supportAttention({status:'in_progress',assigned_to:1,sla_due_at:past,sla_first_response_target:past,first_response_at:past,sla_first_response_breached:true,sla_resolution_target:future},now)).toBeNull();
});
test('support attention dueAt is the earliest still outstanding stored obligation',()=>{
  expect(supportAttention({status:'open',assigned_to:null,sla_due_at:past,sla_first_response_target:future},now)).toEqual({dueAt:past});
  expect(supportAttention({status:'in_progress',assigned_to:1,sla_due_at:past,sla_first_response_target:future,sla_resolution_target:past},now)).toEqual({dueAt:past});
  expect(supportAttention({status:'open',assigned_to:null},now)).toEqual({dueAt:null});
});

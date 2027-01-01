import test from 'node:test';
import assert from 'node:assert/strict';
import { activeSupportSlaTargets, relativeSlaTime } from './supportSlaPresentation.mjs';
const ts='2027-01-01T15:00:00.000Z';
const row={status:'open',case_number:1001,agent_id:null,sla_due_at:ts,sla_first_response_target:ts,sla_resolution_target:ts,first_response_at:null,resolved_at:null};
const kinds=x=>activeSupportSlaTargets(x,{includeClaim:true}).map(t=>t.kind);
test('claim, reply and resolution are separate active obligations',()=>{
  assert.deepEqual(kinds(row),['claim','firstResponse','resolution']);
  assert.deepEqual(kinds({...row,agent_id:9,status:'in_progress'}),['firstResponse','resolution']);
  assert.deepEqual(kinds({...row,agent_id:9,status:'in_progress',first_response_at:ts}),['resolution']);
  assert.deepEqual(kinds({...row,agent_id:9,status:'in_progress',first_response_at:ts,resolved_at:ts}),[]);
  for(const status of ['resolved','closed','merged','pending_verification'])assert.deepEqual(kinds({...row,status}),[]);
});
test('customer does not see claims, and absent or invalid stored targets are not filled in',()=>{
  assert.deepEqual(activeSupportSlaTargets(row).map(t=>t.kind),['firstResponse','resolution']);
  assert.deepEqual(kinds({...row,sla_due_at:null,sla_first_response_target:'invalid',sla_resolution_target:null}),[]);
  assert.deepEqual(kinds({...row,status:'reopened',first_response_at:null,resolved_at:null}),['firstResponse','resolution']);
});
test('timer text is localized and correctly identifies future and overdue targets',()=>{
  const now=Date.parse(ts);
  assert.equal(relativeSlaTime('2027-01-01T15:30:00.000Z',now,'en').overdue,false);
  assert.equal(relativeSlaTime('2027-01-01T14:30:00.000Z',now,'en').overdue,true);
  assert.notEqual(relativeSlaTime('2027-01-01T15:30:00.000Z',now,'en').text,relativeSlaTime('2027-01-01T15:30:00.000Z',now,'ar').text);
});

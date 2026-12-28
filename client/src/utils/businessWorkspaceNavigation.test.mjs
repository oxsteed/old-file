import assert from 'node:assert/strict';
import test from 'node:test';
import { orderWorkspaceTabs, getWorkspaceRoleConfig } from './businessHubRoleMenu.js';
import { workspaceTabLabel } from './businessWorkspaceNavigation.js';
test('role ordering deduplicates only exact already-authorized destinations',()=>{
  const visible=['overview','calendar','messages','invoices','team','quotes','staff','calendar'];
  for(const role of ['owner','manager','employee','representative','support_agent']){
    const ordered=orderWorkspaceTabs(role,visible);
    assert.equal(ordered.length,new Set(visible).size);
    assert.deepEqual(new Set(ordered),new Set(visible));
    assert.equal(ordered.filter(tab=>tab==='calendar').length,1);
    assert.equal(ordered.filter(tab=>tab==='messages').length,1);
  }
  const assigned=['calendar','messages','team'];
  assert.deepEqual(orderWorkspaceTabs('employee',assigned),assigned);
  assert.deepEqual(orderWorkspaceTabs('support_agent',['team','messages']),['messages','team']);
  // Restaurant staff exception and newer launched rooms come from the parent,
  // not from the older role menu permission/launch map.
  assert.ok(orderWorkspaceTabs('manager',['staff','messages','continuity-ops']).includes('staff'));
  assert.deepEqual(orderWorkspaceTabs('owner',['team','calendar'],false),['team','calendar']);
  assert.equal(getWorkspaceRoleConfig('unknown'),null);
  assert.deepEqual(orderWorkspaceTabs('unknown',['team']),['team']);
});
test('canonical labels identify actual mounted destination rather than misleading aliases',()=>{
  const t=key=>key;
  assert.equal(workspaceTabLabel('calendar',t),'businessHub.tabCalendarLabel');
  assert.equal(workspaceTabLabel('messages',t),'businessHub.tabMessagesLabel');
  assert.equal(workspaceTabLabel('invoices',t),'businessHub.tabInvoicesLabel');
  assert.equal(workspaceTabLabel('quotes',t),'businessHub.tabQuotesLabel');
  assert.equal(workspaceTabLabel('__proto__',t),'__proto__');
});

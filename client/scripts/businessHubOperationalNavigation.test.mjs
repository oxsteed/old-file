import test from 'node:test';
import assert from 'node:assert/strict';
import {groupWorkspaceTabs,WORKSPACE_TAB_LABEL_KEYS,WORKSPACE_ROOM_GROUPS} from '../src/utils/businessWorkspaceNavigation.js';
test('groups contain exactly the already authorized tabs, once each, including unknown future room',()=>{
  const authorized=['overview','messages','calendar','staff','owner-console','products','messages','new-room'];
  const groups=groupWorkspaceTabs(authorized);
  const flattened=groups.flatMap(g=>g.tabs);
  assert.equal(flattened.length,new Set(flattened).size);
  assert.deepEqual([...flattened].sort(),[...new Set(authorized)].sort());
  assert.ok(!flattened.includes('invoices'));
  assert.ok(groups.find(g=>g.id==='settings').tabs.includes('new-room'));
});
test('supports every known room, no duplicated or missing tab and empty roles have no groups',()=>{
  const all=Object.keys(WORKSPACE_TAB_LABEL_KEYS);
  assert.deepEqual(groupWorkspaceTabs(all).flatMap(g=>g.tabs).sort(),all.sort());
  assert.deepEqual(groupWorkspaceTabs([]),[]);
});

test('V2 room groups preserve all known roles and use the approved navigation hierarchy',()=>{
  const groups=groupWorkspaceTabs(Object.keys(WORKSPACE_TAB_LABEL_KEYS));
  assert.deepEqual(groups.map(g=>g.id),['workspace','finance','team','settings']);
  assert.equal(groups.find(g=>g.id==='workspace').tabs.includes('messages'),true);
  assert.equal(groups.find(g=>g.id==='finance').tabs.includes('services'),true);
  assert.equal(groups.find(g=>g.id==='team').tabs.includes('staff'),true);
  assert.equal(groups.find(g=>g.id==='settings').tabs.includes('analytics'),true);
  assert.equal(new Set(WORKSPACE_ROOM_GROUPS.flatMap(g=>g.tabs)).size,WORKSPACE_ROOM_GROUPS.flatMap(g=>g.tabs).length);
});

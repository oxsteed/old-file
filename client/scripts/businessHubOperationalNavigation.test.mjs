import test from 'node:test';
import assert from 'node:assert/strict';
import {groupWorkspaceTabs,WORKSPACE_TAB_LABEL_KEYS} from '../src/utils/businessWorkspaceNavigation.js';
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

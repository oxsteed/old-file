import test from 'node:test';
import assert from 'node:assert/strict';
import {isImeComposing} from '../src/utils/keyboardInput.js';
test('IME candidate selection does not trigger a messaging keyboard shortcut',()=>{
  assert.equal(isImeComposing({nativeEvent:{isComposing:true}}),true);
  assert.equal(isImeComposing({isComposing:true}),true);
  assert.equal(isImeComposing({nativeEvent:{isComposing:false,keyCode:229}}),true);
  assert.equal(isImeComposing({keyCode:229}),true);
  assert.equal(isImeComposing({key:'Enter',nativeEvent:{isComposing:false,keyCode:13}}),false);
});

import {olderLoadedMessageIds} from '../src/components/messaging/msgThreadHelpers.js';
test('a full latest page retains only messages genuinely older than the boundary',()=>{
  const msg=(id,time)=>({id,created_at:new Date(time).toISOString()});
  const older=msg('older',1000),deleted=msg('deleted',3000),boundary=msg('boundary',2000),newest=msg('newest',4000);
  assert.deepEqual([...olderLoadedMessageIds([older,deleted,boundary],[newest,boundary],2)],['older']);
  assert.deepEqual([...olderLoadedMessageIds([older],[newest],2)],[]);
});

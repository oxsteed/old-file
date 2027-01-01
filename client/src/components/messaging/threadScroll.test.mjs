import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { findScrollContainer, scrollContainerToBottom, scrollContainerToElement } from './threadScroll.js';

const here = dirname(fileURLToPath(import.meta.url));

// Live check 2026-12-24: the guest thread's scroll-to-bottom used
// scrollIntoView, which dragged the whole page down on send and uncovered
// the site footer. Thread scrolling must resolve to the thread's own
// scroll container and never fall back to the window.

function fakeNode({ classes = [], overflowY = '', scrollHeight = 0, clientHeight = 0, parent = null, tagName = 'DIV' } = {}) {
  return {
    tagName, overflowY,
    classList: { contains: (name) => classes.includes(name) },
    scrollHeight,
    clientHeight,
    parentElement: parent,
    scrolledTo: null,
    scrollTo(options) { this.scrolledTo = options; },
    getBoundingClientRect() { return { top: 0, height: clientHeight }; },
  };
}

const noStyle = () => null;

test('findScrollContainer prefers the messages-thread-scroll ancestor', () => {
  const scroller = fakeNode({ classes: ['messages-thread-scroll'], scrollHeight: 900, clientHeight: 400 });
  const inner = fakeNode({ parent: scroller });
  const leaf = fakeNode({ parent: inner });
  assert.equal(findScrollContainer(leaf, noStyle), scroller);
});

test('findScrollContainer accepts a generic overflow ancestor', () => {
  const scroller = fakeNode({ scrollHeight: 900, clientHeight: 400 });
  const leaf = fakeNode({ parent: scroller });
  assert.equal(findScrollContainer(leaf, () => ({ overflowY: 'auto' })), scroller);
});

test('findScrollContainer returns null when nothing scrolls (never the window)', () => {
  const parent = fakeNode({ scrollHeight: 100, clientHeight: 400 });
  const leaf = fakeNode({ parent });
  assert.equal(findScrollContainer(leaf, () => ({ overflowY: 'visible' })), null);
  assert.equal(scrollContainerToBottom(leaf), false);
});

test('scrollContainerToBottom scrolls only the container to its full height', () => {
  const scroller = fakeNode({ classes: ['messages-thread-scroll'], scrollHeight: 1234, clientHeight: 400 });
  const leaf = fakeNode({ parent: scroller });
  assert.equal(scrollContainerToBottom(leaf, 'smooth'), true);
  assert.deepEqual(scroller.scrolledTo, { top: 1234, behavior: 'smooth' });
});

test('scrollContainerToElement centers the element inside the container', () => {
  const scroller = fakeNode({ classes: ['messages-thread-scroll'], scrollHeight: 2000, clientHeight: 400 });
  scroller.scrollTop = 100;
  const leaf = fakeNode({ parent: scroller });
  leaf.getBoundingClientRect = () => ({ top: 300, height: 50 });
  scroller.getBoundingClientRect = () => ({ top: 0, height: 400 });
  assert.equal(scrollContainerToElement(leaf, 'smooth'), true);
  // delta = 300 - 0 - (400 - 50) / 2 = 125; target = 100 + 125 = 225.
  assert.deepEqual(scroller.scrolledTo, { top: 225, behavior: 'smooth' });
});

test('thread surfaces no longer call scrollIntoView', () => {
  for (const name of ['GuestInquiryPanel.jsx', 'ConversationThread.jsx']) {
    const source = readFileSync(join(here, name), 'utf8');
    assert.ok(!source.includes('.scrollIntoView('), `${name} must scroll its container, not the window`);
  }
});

// Guest desktop with a short history must not auto-scroll the document
// into its footer, even when the body's overflow is explicitly auto.
test('short desktop guest history resolves its own scroll box rather than the page',()=>{
  const body=fakeNode({tagName:'BODY',overflowY:'auto',scrollHeight:1800,clientHeight:900});
  const card=fakeNode({classes:['messages-guest-card'],parent:body});
  const thread=fakeNode({classes:['messages-guest-thread'],overflowY:'auto',scrollHeight:120,clientHeight:400,parent:card});
  const leaf=fakeNode({parent:thread});
  const style=n=>({overflowY:n.overflowY});
  assert.equal(findScrollContainer(leaf,style),thread);
  assert.equal(findScrollContainer(fakeNode({parent:body}),style),null);
  assert.equal(body.scrolledTo,null);
});
test('short mobile guest history uses explicit wrapper not outer page',()=>{
  const body=fakeNode({tagName:'BODY',overflowY:'auto',scrollHeight:1800,clientHeight:900});
  const card=fakeNode({classes:['messages-guest-card'],parent:body});
  const wrapper=fakeNode({classes:['messages-guest-scroll'],overflowY:'auto',scrollHeight:120,clientHeight:400,parent:card});
  const thread=fakeNode({classes:['messages-guest-thread'],overflowY:'visible',parent:wrapper});
  assert.equal(findScrollContainer(fakeNode({parent:thread}),n=>({overflowY:n.overflowY})),wrapper);
  assert.equal(body.scrolledTo,null);
});

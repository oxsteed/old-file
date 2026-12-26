import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(p)=>fs.readFileSync(new URL(p,import.meta.url),'utf8');
// D-3207: known-layout waits use skeletons, unknown page waits use the
// animated logo. Generic page spinners stay deleted.
test('messages, calendar, food loading uses skeleton or logo, no generic spinner', () => {
  for (const f of ['../src/components/messaging/ConversationThread.jsx','../src/components/messaging/GuestInquiryPanel.jsx','../src/components/messaging/MessagingWorkspace.jsx']) {
    assert.match(read(f), /SkeletonRows/);
  }
  assert.match(read('../src/pages/food/FoodRestaurantPage.jsx'), /PageLoadingState/);
  for (const f of ['../src/pages/MessagesPage.css','../src/pages/MessagesDynamic.css','../src/styles/FoodRestaurantPage.css','../src/styles/CustomerCalendarView.css','../src/styles/HelperCalendarView.css']) {
    assert.doesNotMatch(read(f), /loading-spinner|messages-spinner/);
  }
});

// D-3219 dashboard spinner deleted.
test('smart dashboard uses logo loading', () => {
  const src = fs.readFileSync(new URL('../src/pages/SmartDashboard.jsx', import.meta.url), 'utf8');
  assert.match(src, /PageLoadingState/);
  assert.doesNotMatch(src, /animate-spin/);
});

// D-3223 post job labels not raw uppercase.
test('post job review labels readable', () => {
  const css = fs.readFileSync(new URL('../src/styles/PostJobPage.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.pjw-review-label \{[^}]*uppercase/);
});

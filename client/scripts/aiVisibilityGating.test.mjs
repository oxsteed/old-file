// Item 13 (D-2263): no user sees anything about AI unless the server has
// just verified it available. These contracts pin the frontend gating:
// capabilities revalidate and fail closed, and every AI surface consumes
// the aiSupport capability instead of assuming availability.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('capabilities revalidate on a TTL and fail closed for AI on error', () => {
  const hook = read('src/hooks/useCapabilities.js');
  assert.match(hook, /TTL_MS = 30_000/);
  assert.match(hook, /setInterval\(\(\) => \{ loadCapabilities\(true\); \}, TTL_MS\)/);
  assert.match(hook, /aiSupport: \{ available: false/);
  // Availability is only ever an explicit true from the server.
  assert.match(hook, /capabilities\?\.\[name\]\?\.available === true/);
});

test('support widget renders the AI chat only when aiSupport is available', () => {
  const widget = read('src/components/SupportWidget.jsx');
  assert.match(widget, /if \(!isAvailable\('aiSupport'\) \|\| unavailableLatchedRef\.current\)/);
  assert.match(widget, /supportWidget\.talkToHuman/);
});

test('helper chat downgrades AI status, welcome, and destination when unavailable', () => {
  const panel = read('src/components/helperProfile/chat/ChatPanel.tsx');
  assert.match(panel, /const aiAvailable = capabilityAvailable\('aiSupport'\)/);
  assert.match(panel, /effectiveHelperStatus = !aiAvailable && session\.helperStatus === 'ai_assistant'\s*\n?\s*\? 'message_mode'/);
  assert.match(panel, /effectiveOxsteedStatus = !aiAvailable && session\.oxsteedStatus === 'ai_assistant'\s*\n?\s*\? 'offline'/);
  assert.match(panel, /v2HelperGreeting/);
  assert.match(panel, /aiAvailable=\{aiAvailable\}/);
  const dropdown = read('src/components/helperProfile/chat/ChatDestinationDropdown.tsx');
  assert.match(dropdown, /filter\(\(\{ key \}\) => aiAvailable \|\| key !== 'oxsteed'\)/);
  assert.match(dropdown, /helperProfile\.chat\.helperOfflinePlain/);
  const bubble = read('src/components/helperProfile/chat/MessageBubble.tsx');
  assert.match(bubble, /helper_ai: aiAvailable \? \(assistantLabel \|\| t\('helperProfile\.chat\.aiAssistant'\)\) : helperName/);
});

test('finance advisor, AI knowledge tabs, and AI preview are capability gated', () => {
  const thread = read('src/components/messaging/ConversationThread.jsx');
  assert.match(thread, /aiAvailable && <FinancialAdvisorPanel/);
  const helperDash = read('src/pages/HelperDashboard.jsx');
  assert.match(helperDash, /SHOW_HELPER_AI_KNOWLEDGE && aiAvailable/);
  const bizHub = read('src/pages/BusinessHubPage.jsx');
  assert.match(bizHub, /\.\.\.\(aiAvailable \? \['ai'\] : \[\]\)/);
  const preview = read('src/pages/AIPreviewPage.jsx');
  assert.match(preview, /!capabilitiesLoading && !aiAvailable/);
  assert.match(preview, /aiPreview\.unavailableTitle/);
});

test('plain fallback strings exist in all five locales without em dashes', () => {
  const keys = [
    ['messages', 'helperWelcomePlain'],
    ['messages', 'signInForRealPlain'],
    ['messages', 'monitoredPlain'],
    ['aiPreview', 'unavailableTitle'],
    ['aiPreview', 'unavailableBody'],
  ];
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/locales/${lang}.json`));
    for (const [ns, key] of keys) {
      const value = catalog?.[ns]?.[key];
      assert.ok(typeof value === 'string' && value.length > 0, `${lang} ${ns}.${key}`);
      assert.ok(!value.includes('—'), `${lang} ${ns}.${key} must not use em dashes`);
      assert.ok(!/\bAI\b/.test(value), `${lang} ${ns}.${key} must not mention AI`);
    }
    for (const key of ['helperOfflinePlain', 'oxsteedSupportPlain']) {
      const value = catalog?.helperProfile?.chat?.[key];
      assert.ok(typeof value === 'string' && value.length > 0, `${lang} helperProfile.chat.${key}`);
      assert.ok(!value.includes('—'), `${lang} helperProfile.chat.${key} must not use em dashes`);
    }
    const guest = catalog?.helperProfile?.messenger?.guestOfflinePlain;
    assert.ok(typeof guest === 'string' && guest.length > 0, `${lang} guestOfflinePlain`);
    assert.ok(!guest.includes('—'), `${lang} guestOfflinePlain must not use em dashes`);
  }
});

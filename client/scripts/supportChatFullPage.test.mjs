// Item 12: support chat full page (/support/chat). The panel expands into
// the same conversation at a real route; back returns to where the panel
// was opened; escalate to a specialist works from both surfaces and
// carries the conversation. Pure helpers are exercised directly, the rest
// is source contract like the other support suites.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  SUPPORT_CHAT_PATH,
  canLeaveSupportSurface,
  isSupportWidgetSuppressedPath,
  isSupportChatPath,
  mergeIncomingSupportMessage,
  supportChatBackTarget,
} from '../src/components/supportWidgetState.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => readFile(join(root, rel), 'utf8');
const LOCALES = ['en', 'es', 'fr', 'ht', 'ar'];
const NEW_KEYS = ['openFullPage', 'backFromFullPage', 'escalateSpecialist', 'escalateSpecialistHint'];

test('back target only ever goes to a same-site path', () => {
  assert.equal(SUPPORT_CHAT_PATH, '/support/chat');
  assert.equal(isSupportChatPath('/support/chat'), true);
  assert.equal(isSupportChatPath('/support/chat/'), true);
  assert.equal(isSupportChatPath('/support/chats'), false);
  assert.equal(supportChatBackTarget({ from: '/dashboard' }), '/dashboard');
  assert.equal(supportChatBackTarget({ from: '/jobs?tab=open' }), '/jobs?tab=open');
  // Direct load, crafted state, and loops all land home, never off-site.
  assert.equal(supportChatBackTarget(null), '/');
  assert.equal(supportChatBackTarget({}), '/');
  assert.equal(supportChatBackTarget({ from: 'https://evil.example/' }), '/');
  assert.equal(supportChatBackTarget({ from: '//evil.example/' }), '/');
  assert.equal(supportChatBackTarget({ from: '/\\evil.example' }), '/');
  assert.equal(supportChatBackTarget({ from: '/support/chat' }), '/');
  assert.equal(supportChatBackTarget({ from: 42 }), '/');
});

test('the full page is a real route and the floating panel stays off it', async () => {
  const app = await src('src/App.jsx');
  assert.match(app, /const SupportChatPage = lazyWithRetry\(\(\) => import\('\.\/pages\/SupportChatPage'\)\)/);
  assert.match(app, /<Route path="\/support\/chat"\s+element=\{<Guarded><RouteErrorBoundary><SupportChatPage \/><\/RouteErrorBoundary><\/Guarded>\} \/>/);
  // Gate (D-3122): no duplicate floating panel/FAB over any support
  // surface, not only the full-page chat.
  assert.match(app, /isSupportWidgetSuppressedPath\(pathname\)/);
  for (const p of ['/support', '/support/chat', '/support/my-tickets/9', '/support/agent/workspace', '/support/escalation', '/direct/support', '/messages', '/media/x', '/restaurants/merchant/orders']) {
    assert.equal(isSupportWidgetSuppressedPath(p), true, p);
  }
  // Emile override 2026-12-24: '/' is suppressed (D-3122 bypassed for the
  // homepage only; the approved mockup has no floating pill there).
  assert.equal(isSupportWidgetSuppressedPath('/'), true, '/');
  for (const p of ['/food', '/supportive', '/helpers/mike-plumber', '/mike-plumber']) {
    assert.equal(isSupportWidgetSuppressedPath(p), false, p);
  }
  const page = await src('src/pages/SupportChatPage.jsx');
  assert.match(page, /<SupportWidget variant="page" \/>/);
});

test('expand control sits beside minimize and close in the panel header', async () => {
  const widget = await src('src/components/SupportWidget.jsx');
  const expand = widget.indexOf("t('supportWidget.openFullPage')");
  const minimize = widget.indexOf("t('supportWidget.minimizeChat')");
  const close = widget.indexOf("t('supportWidget.closeChat')");
  assert.ok(expand > -1 && minimize > expand && close > minimize, 'expand, then minimize, then close');
  assert.match(widget, /onClick=\{handleExpandToFullPage\}/);
  // Panel-only controls never render on the full page.
  assert.match(widget, /\{!isPage && !isMobile && \(/);
  assert.match(widget, /Close \(panel only; the full page exits via Back\)/);
});

test('continuity: one component, one history key, draft carried both ways', async () => {
  const widget = await src('src/components/SupportWidget.jsx');
  // Both surfaces are the same component keyed by the same storage scope,
  // so history, escalation record, and server thread are shared by design.
  assert.match(widget, /const storageKey = chatHistoryKey\(storageScope\)/);
  assert.match(widget, /variant=\{variant\}/);
  assert.match(widget, /loadHistory\(storageKey\)/);
  // Expand flushes history before navigating and remembers where it came from.
  assert.match(widget, /const handleExpandToFullPage = useCallback\(\(\) => \{[\s\S]*?saveHistory\(storageKey, messages\);\s+navigate\(SUPPORT_CHAT_PATH, \{\s+state: \{ from: `\$\{location\.pathname\}\$\{location\.search\}`, supportDraft: input \}/);
  // Back flushes too and returns through the validated target.
  assert.match(widget, /navigate\(supportChatBackTarget\(location\.state\), \{ state: \{ supportDraft: input \} \}\)/);
  assert.match(widget, /onClick=\{handleBackFromFullPage\}/);
  assert.match(widget, /t\('supportWidget\.backFromFullPage'\)/);
  // The unsent draft is restored on whichever surface mounts next.
  assert.match(widget, /typeof location\.state\?\.supportDraft === 'string'/);
});

test('escalate to a specialist from both surfaces carries the conversation', async () => {
  const widget = await src('src/components/SupportWidget.jsx');
  // The strip above the composer is not variant-gated: panel and page both
  // get it, and the page header has its own labelled button.
  const strip = widget.indexOf("t('supportWidget.escalateSpecialistHint')");
  assert.ok(strip > -1);
  assert.doesNotMatch(widget.slice(Math.max(0, strip - 400), strip), /\{isPage &&/);
  const escalateButtons = widget.match(/onClick=\{\(\) => handleChatEscalation\(\)\}/g) || [];
  assert.ok(escalateButtons.length >= 3, `handoff card + strip + page header, got ${escalateButtons.length}`);
  // The handoff itself carries the transcript (signed-in ticket) or the
  // prefilled escalation page (guest), with the persisted idempotency key.
  assert.match(widget, /api\.post\('\/support\/chat-escalation', \{/);
  assert.match(widget, /transcript,/);
  assert.match(widget, /clientRequestId: record\.requestId/);
  assert.match(widget, /navigate\('\/support', \{ state: escalationState\(\) \}\)/);
});

test('full page layout: centered desktop column, full width mobile, theme surfaces', async () => {
  const widget = await src('src/components/SupportWidget.jsx');
  assert.match(widget, /'flex justify-center w-full h-dvh bg-surf-gray-950'/);
  assert.match(widget, /'w-full max-w-\[760px\] h-full bg-surf-gray-900 sm:border-x border-line-gray-800 flex flex-col/);
  // Not a modal on the page: no focus trap, no Escape-to-close, no FAB.
  assert.match(widget, /role=\{isPage \? 'region' : 'dialog'\}/);
  assert.match(widget, /!isPage && e\.key === 'Escape'/);
  assert.match(widget, /\{!isPage && \(!open \|\| !isMobile\) && \(/);
  // Chat unavailable hides the chat surface on the page too and
  // renders the shared hub ticket form in place instead of the old
  // dead-end Back/OxSteed Support buttons (D-2940, AI visibility).
  assert.match(widget, /support\.hub\.chatUnavailableTitle/);
  assert.match(widget, /<SupportTicketForm key=\{scope\}/);
});

test('new copy exists in all five locales with no em dashes and no defaultValue', async () => {
  const widget = await src('src/components/SupportWidget.jsx');
  for (const key of NEW_KEYS) {
    assert.match(widget, new RegExp(`t\\('supportWidget\\.${key}'\\)`), `${key} used via t()`);
    assert.doesNotMatch(widget, new RegExp(`supportWidget\\.${key}'[^)]*defaultValue`), `${key} has no defaultValue`);
  }
  for (const code of LOCALES) {
    const copy = JSON.parse(await src(`src/locales/${code}.json`)).supportWidget;
    for (const key of NEW_KEYS) {
      assert.ok(copy[key] && copy[key].length > 2, `${code} ${key}`);
      assert.doesNotMatch(copy[key], /—/, `${code} ${key} has no em dash`);
    }
  }
});

test('expand and back wait for an in-flight reply or escalation', async () => {
  // Regression: navigating mid-reply unmounted the surface and the answer
  // was set on the dead component, never reaching shared history.
  assert.equal(canLeaveSupportSurface({}), true);
  assert.equal(canLeaveSupportSurface({ loading: true }), false);
  assert.equal(canLeaveSupportSurface({ escalating: true }), false);
  assert.equal(canLeaveSupportSurface({ loading: true, escalating: true }), false);
  const widget = await src('src/components/SupportWidget.jsx');
  assert.match(widget, /const handleExpandToFullPage = useCallback\(\(\) => \{[\s\S]*?if \(!canLeaveSupportSurface\(\{ loading, escalating \}\)\) return;/);
  assert.match(widget, /const handleBackFromFullPage = useCallback\(\(\) => \{\s+if \(!canLeaveSupportSurface\(\{ loading, escalating \}\)\) return;/);
  const disabled = widget.match(/disabled=\{!canLeaveSupportSurface\(\{ loading, escalating \}\)\}/g) || [];
  assert.equal(disabled.length, 2, 'both expand and back disable in flight');
});

test('a reply landing after unmount merges into shared history exactly once', async () => {
  const question = { role: 'user', content: 'help', ts: '2026-12-16T14:00:00.000Z' };
  const reply = { role: 'assistant', content: 'answer', ts: '2026-12-16T14:00:05.000Z', replyId: 'r1' };
  const merged = mergeIncomingSupportMessage([question], reply);
  assert.deepEqual(merged, [question, reply]);
  // Same reply announced to the surface that also set it: no duplicate.
  assert.deepEqual(mergeIncomingSupportMessage(merged, reply), merged);
  // Error bubbles without a reply id dedupe on role/timestamp/content.
  const error = { role: 'assistant', content: 'failed', ts: reply.ts, isError: true };
  assert.equal(mergeIncomingSupportMessage([question, error], error).length, 2);
  assert.equal(mergeIncomingSupportMessage(null, reply).length, 1);
  // The send path persists incoming messages directly instead of relying
  // on the mounted component effect, and mounted surfaces listen for them.
  const widget = await src('src/components/SupportWidget.jsx');
  assert.match(widget, /saveHistory\(storageKey, mergeIncomingSupportMessage\(stored, message\)\)/);
  assert.match(widget, /persistIncomingMessage\(reply\)/);
  assert.match(widget, /addEventListener\('oxsteed:support-history'/);
});

// D-3220 support hub is the escalation door.
test('widget escalates through hub not bypass', async () => {
  const src = await import('node:fs').then(m=>m.readFileSync(new URL('../src/components/SupportWidget.jsx', import.meta.url), 'utf8'));
  assert.doesNotMatch(src, /navigate\('\/support\/escalation'/);
  assert.match(src, /navigate\('\/support'/);
});

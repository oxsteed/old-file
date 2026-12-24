// One Case (Phase 2): the full-page support chat is deleted. The
// panel's expand lands on the one door (or on the open case), the
// /support/chat route redirects into the door with its state intact,
// and the panel handoff creates a Case whose number is shown once.
// Pure helpers are exercised directly, the rest is source contract
// like the other support suites.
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
  assert.equal(supportChatBackTarget({ from: '/\\\\evil.example' }), '/');
  assert.equal(supportChatBackTarget({ from: '/support/chat' }), '/');
  assert.equal(supportChatBackTarget({ from: 42 }), '/');
});

test('/support/chat redirects into the door and the floating panel stays off support surfaces', async () => {
  const app = await src('src/App.jsx');
  assert.match(app, /path="\/support\/chat"\s+element=\{<LegacySupportDoorRedirect \/>\}/);
  assert.doesNotMatch(app, /SupportChatPage/);
  // Gate (D-3122): no duplicate floating panel/FAB over any support
  // surface.
  assert.match(app, /isSupportWidgetSuppressedPath\(pathname\)/);
  for (const p of ['/support', '/support/chat', '/support/my-tickets/9', '/support/cases', '/support/agent/workspace', '/support/escalation', '/direct/support', '/messages', '/media/x', '/restaurants/merchant/orders']) {
    assert.equal(isSupportWidgetSuppressedPath(p), true, p);
  }
  // Emile override 2026-12-24: '/' is suppressed (D-3122 bypassed for the
  // homepage only; the approved mockup has no floating pill there).
  assert.equal(isSupportWidgetSuppressedPath('/'), true, '/');
  for (const p of ['/food', '/supportive', '/helpers/mike-plumber', '/mike-plumber']) {
    assert.equal(isSupportWidgetSuppressedPath(p), false, p);
  }
});

test('expand control sits beside minimize and close in the panel header', async () => {
  const widget = await src('src/components/SupportWidget.jsx');
  const expand = widget.indexOf("t('supportWidget.openFullPage')");
  const minimize = widget.indexOf("t('supportWidget.minimizeChat')");
  const close = widget.indexOf("t('supportWidget.closeChat')");
  assert.ok(expand > -1 && minimize > expand && close > minimize, 'expand, then minimize, then close');
  assert.match(widget, /onClick=\{handleExpandToFullPage\}/);
});

test('expand lands on the open case, or on the door with the draft carried', async () => {
  const widget = await src('src/components/SupportWidget.jsx');
  assert.match(widget, /const storageKey = chatHistoryKey\(storageScope\)/);
  assert.match(widget, /loadHistory\(storageKey\)/);
  // With a case open, expand goes to the case thread; without one it
  // goes to the door with history flushed and the draft in state.
  assert.match(widget, /if \(escalation\?\.caseId\) \{\s+navigate\(`\/support\/cases\/\$\{escalation\.caseId\}`/);
  assert.match(widget, /saveHistory\(storageKey, messages\);[\s\S]{0,200}?if \(escalation\?\.caseId\)/);
  assert.match(widget, /navigate\(SUPPORT_CHAT_PATH, \{\s+state: \{ from: `\$\{location\.pathname\}\$\{location\.search\}`, supportDraft: input \}/);
  // The unsent draft is restored on whichever surface mounts next.
  assert.match(widget, /typeof location\.state\?\.supportDraft === 'string'/);
});

test('escalate to a specialist carries the conversation and opens a case', async () => {
  const widget = await src('src/components/SupportWidget.jsx');
  const strip = widget.indexOf("t('supportWidget.escalateSpecialistHint')");
  assert.ok(strip > -1);
  const escalateButtons = widget.match(/onClick=\{\(\) => handleChatEscalation\(\)\}/g) || [];
  assert.ok(escalateButtons.length >= 3, `handoff card + strip + page header, got ${escalateButtons.length}`);
  // The handoff carries the transcript (signed-in case) or the
  // prefilled door (guest), with the persisted idempotency key, and
  // the confirmation names the case number exactly once.
  assert.match(widget, /api\.post\('\/support\/chat-escalation', \{/);
  assert.match(widget, /transcript,/);
  assert.match(widget, /clientRequestId: record\.requestId/);
  assert.match(widget, /data\?\.case_number \?\? data\?\.ticket_number/);
  assert.match(widget, /supportWidget\.escalatedWithCase/);
  assert.match(widget, /navigate\('\/support', \{ state: escalationState\(\) \}\)/);
});

test('chat unavailable renders the shared case form in place (D-2940, AI visibility)', async () => {
  const widget = await src('src/components/SupportWidget.jsx');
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
    assert.ok(copy.escalatedWithCase && !/—/.test(copy.escalatedWithCase), `${code} escalatedWithCase`);
  }
});

test('expand waits for an in-flight reply or escalation', async () => {
  // Regression: navigating mid-reply unmounted the surface and the answer
  // was set on the dead component, never reaching shared history.
  assert.equal(canLeaveSupportSurface({}), true);
  assert.equal(canLeaveSupportSurface({ loading: true }), false);
  assert.equal(canLeaveSupportSurface({ escalating: true }), false);
  assert.equal(canLeaveSupportSurface({ loading: true, escalating: true }), false);
  const widget = await src('src/components/SupportWidget.jsx');
  assert.match(widget, /const handleExpandToFullPage = useCallback\(\(\) => \{[\s\S]*?if \(!canLeaveSupportSurface\(\{ loading, escalating \}\)\) return;/);
  const disabled = widget.match(/disabled=\{!canLeaveSupportSurface\(\{ loading, escalating \}\)\}/g) || [];
  assert.ok(disabled.length >= 1, 'expand disables in flight');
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

// /support/chat empty-page regression (D-2940..D-2946). Live bug:
// with chat unavailable the page rendered only Back and an
// unexplained "OxSteed Support" button, no transcript, input, or
// error; while loading it rendered nothing at all. The page now
// renders the shared hub ticket form in place, session identity is
// decided before availability, and prefill only carries the current
// person's own scoped words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  buildSupportTicketPrefill,
  supportTicketIdentity,
} from '../src/components/support/supportTicketState.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => readFile(join(root, rel), 'utf8');
const LOCALES = ['en', 'es', 'fr', 'ht', 'ar'];
const NEW_KEYS = [
  'chatUnavailableTitle', 'chatUnavailableBody', 'loading',
  'areasUnavailable', 'sendingAs', 'guestNotice', 'emailFallback',
  'sentGuest', 'viewTicket', 'sendAnother',
];

test('prefill carries only the person own words plus the draft', () => {
  const messages = [
    { role: 'assistant', content: 'greeting' },
    { role: 'user', content: 'my payout is missing' },
    { role: 'assistant', content: 'answer' },
    { role: 'assistant', content: 'handoff card', handoff: true },
    { role: 'user', content: 'error bubble', isError: true },
    { role: 'user', content: '  second question  ' },
  ];
  assert.equal(
    buildSupportTicketPrefill(messages, 'unsent draft'),
    'my payout is missing\n\nsecond question\n\nunsent draft',
  );
  // Draft already sent is not duplicated; junk input is empty.
  assert.equal(buildSupportTicketPrefill(messages, 'second question'), 'my payout is missing\n\nsecond question');
  assert.equal(buildSupportTicketPrefill(null, null), '');
  assert.equal(buildSupportTicketPrefill([{ role: 'assistant', content: 'only greeting' }], ''), '');
});

test('ticket identity comes from the session, guests stay blank', () => {
  assert.deepEqual(supportTicketIdentity(null), { signedIn: false, name: '', email: '' });
  assert.deepEqual(supportTicketIdentity({}), { signedIn: false, name: '', email: '' });
  assert.deepEqual(
    supportTicketIdentity({ id: 'u1', first_name: 'Ada', last_name: 'Lo', email: 'ada@example.com' }),
    { signedIn: true, name: 'Ada Lo', email: 'ada@example.com' },
  );
});

test('the chat page is never empty: loading, recovery, unavailable all render a body', async () => {
  const widget = await src('src/components/SupportWidget.jsx');
  const tail = widget.slice(widget.indexOf('export default function SupportWidget'));
  // Deleted dead end: no bare null for the page, no unexplained
  // escalation button as the whole unavailable page.
  assert.doesNotMatch(tail, /if \(loading\) return null;/);
  assert.doesNotMatch(tail, /navigate\('\/support\/escalation'\)/);
  // Router state, not the window.location global that dropped the
  // origin page and draft.
  assert.match(tail, /const location = useLocation\(\);/);
  assert.match(tail, /supportChatBackTarget\(location\.state\)/);
  // Loading skeleton with honest copy, recovery, and the form.
  assert.match(tail, /support\.hub\.loading/);
  assert.match(tail, /aria-busy="true"/);
  assert.match(tail, /<SessionRecoveryPanel \/>/);
  assert.match(tail, /support\.hub\.chatUnavailableTitle/);
  assert.match(tail, /support\.hub\.chatUnavailableBody/);
  assert.match(tail, /<SupportTicketForm key=\{scope\} user=\{user\} initialMessage=\{prefill\}/);
  // Prefill reads only the current scope, after identity is known.
  assert.match(tail, /loadHistory\(chatHistoryKey\(scope\)\)/);
  assert.match(tail, /pruneSupportChatStorage\(scope\)/);
  // Panel fallback goes to the one support entry, the hub.
  assert.match(tail, /onClick=\{\(\) => navigate\('\/support'\)\}/);
  assert.match(tail, /unavailableLatchedRef/);
});

test('session truth is decided before chat availability', async () => {
  const widget = await src('src/components/SupportWidget.jsx');
  const tail = widget.slice(widget.indexOf('export default function SupportWidget'));
  const recovery = tail.indexOf('if (!user && verificationUnavailable)');
  const unavailable = tail.indexOf("if (!isAvailable('aiSupport') || unavailableLatchedRef.current)");
  assert.ok(recovery > -1 && unavailable > recovery, 'recovery branch precedes unavailable branch');
  const hub = await src('src/pages/SupportHubPage.jsx');
  assert.match(hub, /verificationUnavailable/);
  assert.match(hub, /<SessionRecoveryPanel \/>/);
  assert.match(hub, /authLoading/);
  // One Case (Phase 2): the door itself is the only destination the
  // hub names; follow-up lives at My Cases (gate in
  // supportDestinations.test.mjs).
  assert.match(hub, /SUPPORT_DESTINATIONS\.myCases/);
  assert.doesNotMatch(hub, /SUPPORT_DESTINATIONS\.chat|SUPPORT_DESTINATIONS\.myTickets|SUPPORT_DESTINATIONS\.escalation/);
});

test('one shared completable form for hub and chat, email always offered', async () => {
  const form = await src('src/components/support/SupportTicketForm.jsx');
  const hub = await src('src/pages/SupportHubPage.jsx');
  const widget = await src('src/components/SupportWidget.jsx');
  assert.match(hub, /<SupportTicketForm/);
  assert.match(widget, /<SupportTicketForm/);
  // The hub private form copy is deleted.
  assert.doesNotMatch(hub, /api\.post\('\/support\/request'/);
  assert.match(form, /api\.get\('\/support\/areas'\)/);
  assert.match(form, /api\.post\('\/support\/request',\{\.\.\.body,clientRequestId:requestIdRef\.current\.id\}/);
  assert.match(form, /area: selected/);
  assert.match(form, /requestIdRef\.current\?\.signature!==signature/);
  assert.match(form, /mailto:\$\{SUPPORT_EMAIL\}/);
  assert.match(form, /support@oxsteed\.com/);
  // Honest states: staffing unknown still sends, errors are inline,
  // signed-in identity is locked, guest notice is explicit.
  assert.match(form, /support\.hub\.areasUnavailable/);
  assert.match(form, /role="alert"/);
  assert.match(form, /readOnly=\{identity\.signedIn\}/);
  assert.match(form, /support\.hub\.sendingAs/);
  assert.match(form, /support\.hub\.guestNotice/);
  assert.match(form, /support\.hub\.sentGuest/);
  // Mobile touch targets and theme tokens, no hard-coded surfaces.
  // The area select and the text inputs share INPUT_CLASS, so the
  // 44px floor appears once there plus on each standalone control.
  assert.ok((form.match(/min-h-\[44px\]/g) || []).length >= 4);
  assert.doesNotMatch(form, /bg-white|bg-black|text-black|#fff|#000/);
  assert.match(form, /bg-surf-slate-900/);
  assert.match(form, /text-fg-white/);
});

test('unavailable copy exists in five locales, names no AI, no em dashes', async () => {
  for (const code of LOCALES) {
    const hub = JSON.parse(await src(`src/locales/${code}.json`)).support.hub;
    for (const key of NEW_KEYS) {
      assert.ok(hub[key] && hub[key].length > 2, `${code} ${key}`);
      assert.doesNotMatch(hub[key], /—/, `${code} ${key} em dash`);
    }
    assert.doesNotMatch(hub.chatUnavailableTitle, /\bAI\b|Ollama/i, `${code} title names no AI`);
    assert.doesNotMatch(hub.chatUnavailableBody, /\bAI\b|Ollama/i, `${code} body names no AI`);
  }
});

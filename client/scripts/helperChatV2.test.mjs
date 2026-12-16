import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  HELPER_CHAT_QUICK_ACTIONS,
  buildDealTools,
  deriveJobContext,
  resolveAiAvailable,
  resolveStatusLine,
  shouldShowQuickActions,
} from '../src/components/helperProfile/chat/helperChatV2.js';

test('ai availability seam: prop wins, then session signal, then status', () => {
  assert.equal(resolveAiAvailable({ aiAvailable: false, session: { helperStatus: 'ai_assistant' } }), false);
  assert.equal(resolveAiAvailable({ aiAvailable: true, session: { helperStatus: 'live' } }), true);
  assert.equal(resolveAiAvailable({ session: { aiAvailable: false, helperStatus: 'ai_assistant' } }), false);
  assert.equal(resolveAiAvailable({ session: { ai_available: true, helperStatus: 'live' } }), true);
  assert.equal(resolveAiAvailable({ session: { helperStatus: 'ai_assistant' } }), true);
  assert.equal(resolveAiAvailable({ session: { helperStatus: 'live' } }), false);
  assert.equal(resolveAiAvailable({}), false);
});

test('one status line follows presence and availability', () => {
  assert.equal(resolveStatusLine({ helperStatus: 'live', aiAvailable: true }), 'online');
  assert.equal(resolveStatusLine({ helperStatus: 'offline', aiAvailable: true }), 'assistant');
  assert.equal(resolveStatusLine({ helperStatus: 'offline', aiAvailable: false }), 'offline');
  assert.equal(resolveStatusLine({ helperStatus: 'message_mode', aiAvailable: false }), 'message');
});

test('quick actions are the approved three, customer side only', () => {
  assert.deepEqual(HELPER_CHAT_QUICK_ACTIONS, ['check_availability', 'ask_pricing', 'get_quote']);
  assert.equal(shouldShowQuickActions({ isProvider: false, destination: 'helper' }), true);
  assert.equal(shouldShowQuickActions({ isProvider: true, destination: 'helper' }), false);
  assert.equal(shouldShowQuickActions({ isProvider: false, destination: 'oxsteed' }), false);
});

test('job card derives from latest booking event and taps through', () => {
  const job = deriveJobContext({
    timeline: [
      { itemType: 'message', content: 'hi' },
      { itemType: 'booking_event', content: 'Faucet repair', metadata: { bookingId: 'b1', serviceName: 'Faucet repair', whenLabel: 'Sat 10 AM', priceLabel: '$85', statusLabel: 'Quote sent' } },
    ],
    conversationId: 'c1',
  });
  assert.equal(job.title, 'Faucet repair');
  assert.equal(job.href, '/jobs/b1');
  assert.equal(job.priceLabel, '$85');
});

test('no job means no card and no customer deal tools', () => {
  assert.equal(deriveJobContext({ timeline: [{ itemType: 'message', content: 'hi' }] }), null);
  assert.deepEqual(buildDealTools({ hasJob: false, isProvider: false, canSchedule: true, canQuoteHistory: true }), []);
  assert.deepEqual(
    buildDealTools({ hasJob: true, isProvider: false, canSchedule: true, canQuoteHistory: true }),
    ['quote', 'schedule'],
  );
  assert.ok(buildDealTools({ hasJob: false, isProvider: true }).includes('quote'));
});

test('explicit job context wins and quote-only jobs open the conversation', () => {
  const job = deriveJobContext({
    jobContext: { title: 'Kitchen faucet repair', quoteId: 'q1', statusLabel: 'Quote sent' },
    timeline: [],
    conversationId: 'c9',
  });
  assert.equal(job.href, '/messages/c9');
});

test('v2 strings exist in all five locales with no em dashes', () => {
  for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
    const data = JSON.parse(readFileSync(new URL(`../src/locales/${loc}.json`, import.meta.url), 'utf8'));
    const m = data.helperProfile.messenger;
    for (const key of ['v2AssistantName', 'v2AssistantGreeting', 'v2HelperGreeting', 'v2QuickAvailability', 'v2QuickPricing', 'v2QuickQuote', 'v2Minimize', 'v2OpenFullPage']) {
      assert.ok(m[key], `${loc} missing ${key}`);
      assert.ok(!m[key].includes('—'), `${loc} ${key} has em dash`);
    }
    assert.ok(!/AI|assistant/i.test(m.v2HelperGreeting.replace('{{name}}', '')) || loc !== 'en');
  }
});

test('dock and composer carry the v2 controls, no fake disabled attach', () => {
  const dock = readFileSync(new URL('../src/components/helperProfile/chat/MessengerDock.jsx', import.meta.url), 'utf8');
  assert.match(dock, /v2Minimize/);
  assert.match(dock, /v2OpenFullPage/);
  const composer = readFileSync(new URL('../src/components/helperProfile/chat/MessageComposer.tsx', import.meta.url), 'utf8');
  assert.match(composer, /helper-chat-composer/);
  assert.match(composer, /canAttach &&/);
  assert.match(composer, /canVoice &&/);
  assert.doesNotMatch(composer, /attachNeedsConversation/);
});

test('status line makes no invented reply-time claim', () => {
  // Page honesty: no response-time data backs a "usually replies" claim,
  // so the fallback status is a neutral invitation in every locale.
  const expected = {
    en: 'Send a message',
    es: 'Envía un mensaje',
    fr: 'Envoyez un message',
    ht: 'Voye yon mesaj',
    ar: 'أرسل رسالة',
  };
  for (const [loc, value] of Object.entries(expected)) {
    const data = JSON.parse(readFileSync(new URL(`../src/locales/${loc}.json`, import.meta.url), 'utf8'));
    assert.equal(data.helperProfile.messenger.v2StatusMessage, value, loc);
  }
});

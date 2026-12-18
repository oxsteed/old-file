// Messages mobile refactor v2 contract tests (brief parity checklist gate).
// Source-level assertions for the shell invariants that unit tests cannot
// reach without a browser: per-thread state isolation, one breakpoint
// scale, single-pane stack, essential footer/help, visible doors.
//
// Run: node --test client/src/components/messaging/messagesShellV2.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, name), 'utf8');

test('wrong-person leak: thread, guest, and details panels are keyed per conversation', () => {
  const workspace = read('MessagingWorkspace.jsx');
  assert.match(workspace, /key=\{`guest-\$\{selectedGuestId\}`\}/);
  assert.match(workspace, /key=\{`thread-\$\{conversationId\}`\}/);
  assert.match(workspace, /key=\{`details-\$\{conversationId\}`\}/);
});

test('wrong-person leak: composer clears and guards every per-thread state', () => {
  const composer = read('ConversationComposer.jsx');
  for (const clear of [
    'setPendingAttachments([])',
    'setAltTexts({})',
    'setCaptions({})',
    'setSafetyCheck(null)',
    'setSizeWarning(null)',
    'uploadAbortRef.current?.abort()',
  ]) {
    assert.ok(composer.includes(clear), `composer must clear ${clear} on thread switch`);
  }
  assert.match(composer, /conversationIdRef\.current === uploadConversationId/);
});

test('wrong-person leak: guest draft resets when the guest changes', () => {
  const guest = read('GuestInquiryPanel.jsx');
  const reset = guest.slice(guest.indexOf('Wrong-person leak guard'));
  assert.match(reset.slice(0, 600), /setDraft\(''\)/);
  assert.match(reset.slice(0, 600), /setMessages\(\[\]\)/);
});

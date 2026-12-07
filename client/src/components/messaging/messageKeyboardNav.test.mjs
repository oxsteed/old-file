import assert from 'node:assert/strict';
import test from 'node:test';
import {
  moveListIndex,
  resolveTranslateTarget,
  resolveThreadRtl,
  isRtlLanguage,
  primaryLanguageTag,
  announceTextForMessage,
  announceTypingText,
  altTextForAttachment,
  displayPrefClasses,
} from './messageKeyboardNav.js';
import { toStoredAttachment } from '../../utils/messageAttachments.js';

// Item 81: arrow keys move between conversations, clamped at the ends.
test('moveListIndex steps down and up and clamps at both ends', () => {
  assert.equal(moveListIndex({ current: 0, count: 5, key: 'ArrowDown' }), 1);
  assert.equal(moveListIndex({ current: 4, count: 5, key: 'ArrowDown' }), 4);
  assert.equal(moveListIndex({ current: 4, count: 5, key: 'ArrowUp' }), 3);
  assert.equal(moveListIndex({ current: 0, count: 5, key: 'ArrowUp' }), 0);
});

test('moveListIndex jumps with Home and End and ignores other keys', () => {
  assert.equal(moveListIndex({ current: 2, count: 5, key: 'Home' }), 0);
  assert.equal(moveListIndex({ current: 2, count: 5, key: 'End' }), 4);
  assert.equal(moveListIndex({ current: 2, count: 5, key: 'Enter' }), 2);
  assert.equal(moveListIndex({ current: 0, count: 0, key: 'ArrowDown' }), 0);
  assert.equal(moveListIndex({ current: 9, count: 5, key: 'ArrowDown' }), 4);
});

// Item 84: per-conversation language selection for auto-translate.
test('resolveTranslateTarget prefers the per-conversation language', () => {
  assert.equal(resolveTranslateTarget({ prefLanguage: 'es', uiLanguage: 'en' }), 'es');
  assert.equal(resolveTranslateTarget({ prefLanguage: 'ar', uiLanguage: 'en' }), 'ar');
});

test('resolveTranslateTarget falls back to the UI language on auto or unknown prefs', () => {
  assert.equal(resolveTranslateTarget({ prefLanguage: 'auto', uiLanguage: 'fr' }), 'fr');
  assert.equal(resolveTranslateTarget({ prefLanguage: 'xx', uiLanguage: 'es-MX' }), 'es');
  assert.equal(resolveTranslateTarget({ prefLanguage: null, uiLanguage: 'en-US' }), 'en');
});

// Item 86: RTL layout support for Arabic.
test('isRtlLanguage and resolveThreadRtl detect Arabic from pref or UI language', () => {
  assert.equal(isRtlLanguage('ar'), true);
  assert.equal(isRtlLanguage('ar-EG'), true);
  assert.equal(isRtlLanguage('en'), false);
  assert.equal(primaryLanguageTag('ar-EG'), 'ar');
  assert.equal(resolveThreadRtl({ prefLanguage: 'ar', uiLanguage: 'en' }), true);
  assert.equal(resolveThreadRtl({ prefLanguage: 'auto', uiLanguage: 'ar' }), true);
  assert.equal(resolveThreadRtl({ prefLanguage: 'es', uiLanguage: 'ar' }), false);
  assert.equal(resolveThreadRtl({ prefLanguage: 'auto', uiLanguage: 'en' }), false);
});

// Item 82: screen-reader announcements for new inbound messages and typing.
test('announceTextForMessage names the sender and truncates long bodies at 200 chars', () => {
  assert.equal(announceTextForMessage({ senderName: 'Maria', text: 'Hello there' }), 'Maria: Hello there');
  const long = 'x'.repeat(250);
  const announced = announceTextForMessage({ senderName: 'Maria', text: long });
  assert.ok(announced.startsWith('Maria: '));
  assert.ok(announced.length < 'Maria: '.length + 250);
  assert.equal(announceTextForMessage({ senderName: 'Maria', text: '   ' }), null);
  assert.equal(announceTextForMessage({ senderName: '', text: 'Hi' }), 'Hi');
});

test('announceTypingText only announces when typing with a known name', () => {
  assert.equal(announceTypingText({ senderName: 'Maria', typing: true }), 'Maria');
  assert.equal(announceTypingText({ senderName: 'Maria', typing: false }), null);
  assert.equal(announceTypingText({ senderName: '', typing: true }), null);
});

// Item 90: alt text on image attachments.
test('altTextForAttachment prefers author alt text and falls back to the filename', () => {
  assert.equal(altTextForAttachment({ altText: 'A leaking pipe', filename: 'pipe.jpg' }), 'A leaking pipe');
  assert.equal(altTextForAttachment({ filename: 'pipe.jpg' }), 'pipe.jpg');
  assert.equal(altTextForAttachment({ altText: '   ', filename: 'pipe.jpg' }), 'pipe.jpg');
  assert.equal(altTextForAttachment(null), 'Attachment');
  assert.equal(altTextForAttachment({ altText: 'y'.repeat(300) }).length, 200);
});

test('toStoredAttachment preserves alt text on the stored attachment', () => {
  const stored = toStoredAttachment({ url: 'https://x/pipe.jpg', mimeType: 'image/jpeg', name: 'pipe.jpg', altText: 'A leaking pipe' });
  assert.equal(stored.altText, 'A leaking pipe');
  const plain = toStoredAttachment({ url: 'https://x/pipe.jpg', mimeType: 'image/jpeg', name: 'pipe.jpg' });
  assert.equal('altText' in plain, false);
});

// Item 83: display-pref classes.
test('displayPrefClasses maps prefs to workspace classes', () => {
  assert.equal(displayPrefClasses({ largerText: true }), 'msg-a11y-large-text');
  assert.equal(
    displayPrefClasses({ largerText: true, highContrastBubbles: true, reducedMotion: true }),
    'msg-a11y-large-text msg-a11y-high-contrast msg-a11y-reduced-motion'
  );
  assert.equal(displayPrefClasses({}), '');
});

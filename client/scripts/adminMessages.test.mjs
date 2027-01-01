import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const source = fs.readFileSync(
  path.resolve('src/admin/pages/AdminMessages.jsx'),
  'utf8',
);

test('admin messages uses localized and accessible controls', () => {
  assert.match(source, /useTranslation\(\)/);
  // The search runs through the shared SuggestDropdown combobox; the page
  // must pass it the localized accessible label (the component renders
  // aria-label on its input).
  assert.match(source, /const conversationSearchLabel = t\(exactContactSearch \? 'adminMessages\.exactContactSearchPlaceholder' : 'adminMessages\.searchPlaceholder'\)/);
  assert.match(source, /ariaLabel=\{conversationSearchLabel\}/);
  assert.match(source, /placeholder=\{conversationSearchLabel\}/);
  assert.match(source, /contactSearch: data\.contact_search/);
  assert.match(source, /role="dialog" aria-modal="true"/);
  assert.match(source, /role="status"/);
  assert.doesNotMatch(source, />Admin Messages</);
  assert.doesNotMatch(source, /placeholder="Search by name or email/);
});

test('super-admin conversation rows preserve conversation identity when opening threads', () => {
  assert.match(source, /loadThread\(conv\.user_id, conv\.id\)/);
  assert.match(source, /conversationId=\$\{encodeURIComponent\(conversationId\)\}/);
  assert.match(source, /selected\.conversation_id/);
});

test('conversation inbox exposes server pagination instead of silently capping at 100 rows', () => {
  assert.match(source, /limit=100&offset=\$\{listOffset\}/);
  assert.match(source, /total: Number\(data\.total \|\| 0\)/);
  assert.match(source, /offset: Number\(data\.offset \|\| 0\)/);
  assert.match(source, /setListOffset\(\(offset\) => offset \+ listPageSize\)/);
  assert.match(source, /adminMessages\.loadMore/);
  assert.match(source, /adminMessages\.showingCount/);
  assert.match(source, /new Map\(previous\.map/);
});

test('admin message sends keep a stable retry identity and failed draft', () => {
  assert.match(source, /createMessageRequestId/);
  assert.match(source, /'Idempotency-Key': clientMessageId/);
  assert.match(source, /data:\s*\{ content, clientMessageId \}/);
  assert.match(source, /pendingSendRef\.current/);
  assert.match(source, /setMessage\(current => current \|\| content\)/);
  assert.match(source, /send_error/);
  assert.doesNotMatch(source, /setThread\(prev => prev\.filter\(m => m\.id === optimisticId\)\)/);
});

test('new-conversation search uses the recipients endpoint with a distinct error state', () => {
  assert.match(source, /\/messages\/recipients\?q=\$\{encodeURIComponent\(query\)\}/);
  assert.doesNotMatch(source, /adminApi\(`\/users\?q=/);
  assert.match(source, /newUserSearchError/);
  assert.match(source, /t\('adminMessages\.searchFailed'\)/);
  assert.doesNotMatch(source, /adminMessages\.searchFailed', \{ defaultValue/);
});

test('thread bubbles align by sender identity, not admin role', () => {
  assert.match(source, /const isMine = String\(msg\.sender_id\) === String\(user\.id\)/);
  assert.match(source, /isMine \? 'justify-end' : 'justify-start'/);
  assert.doesNotMatch(source, /isAdmin \? 'justify-end'/);
});

test('recipient contact mode follows only the current recipient result, independent of inbox mode', () => {
  assert.match(source, /const \[recipientContactSearchMode, setRecipientContactSearchMode\] = useState\(null\)/);
  assert.match(source, /const recipientSearchLabel = t\(recipientContactSearchMode === 'legacy' \? 'adminMessages\.newUserPlaceholder' : 'adminMessages\.exactContactSearchPlaceholder'\)/);
  assert.match(source, /if \(userSearchRequestRef\.current\.seq !== seq\) return;\s*if \(query\.trim\(\)\.length >= 2\) setRecipientContactSearchMode\(data\.contact_search\?\.mode === 'exact_email' \? 'exact_email' : 'legacy'\);/);
  assert.match(source, /placeholder=\{recipientSearchLabel\}/);
  assert.match(source, /aria-label=\{recipientSearchLabel\}/);
});

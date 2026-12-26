import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const source = fs.readFileSync(new URL('../src/admin/pages/AdminMessages.jsx', import.meta.url), 'utf8');

test('admin message replies send a stable client id for retries', () => {
  assert.match(source, /const pendingSendRef = useRef\(null\)/);
  assert.match(source, /createMessageRequestId\(\)/);
  assert.match(source, /client_message_id: clientMessageId/);
  assert.match(source, /pending\.clientMessageId/);
});

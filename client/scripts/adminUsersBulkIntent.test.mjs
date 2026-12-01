import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const source = fs.readFileSync(
  path.join(process.cwd(), 'src/admin/pages/UsersList.jsx'),
  'utf8',
);

test('bulk user status actions send explicit desired state', () => {
  // Email-audit batch C10 (D-1025): the old per-user loop posted
  // { is_active: suspend } to /admin/users/:id/ban, so Suspend unbanned
  // and Reactivate banned. Bulk actions now make one call to the bulk-ban
  // endpoint with the explicit desired state (is_active: !suspend).
  assert.match(
    source,
    /adminApi\.post\('\/admin\/users\/bulk-ban',\s*\{\s*userIds:\s*ids,\s*is_active:\s*!suspend\s*\}\)/,
  );
  assert.doesNotMatch(source, /\/admin\/users\/\$\{id\}\/ban/);
});

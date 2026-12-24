import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFile(join(root, path), 'utf8');

const applications = await read('src/pages/Settings/ApplicationsPage.jsx');
const handoff = await read('src/components/helperProfile/chat/supportEscalationHandoff.js');
const app = await read('src/App.jsx');
const hub = await read('src/pages/SupportHubPage.jsx');
const form = await read('src/components/support/SupportTicketForm.jsx');
const ctrl = await read('../server/controllers/supportController.js');

assert.match(applications, /from=access-request&accessRequestId=/);
assert.match(applications, /OPEN\.includes\(r\.status\)/);
assert.match(handoff, /accessRequestId/);
assert.match(handoff, /\^\\d\{1,18\}\$/);
// One Case (Phase 2): the escalation page is deleted. Its route
// redirects into the one door preserving the handoff's query string
// and state, the hub reads the same handoff, the form posts the
// access request id, and the case stores it as context.
assert.match(app, /LegacySupportDoorRedirect/);
assert.match(app, /URLSearchParams\(location\.search\)/);
assert.match(hub, /readSupportEscalationHandoff/);
assert.match(hub, /accessRequestId=\{handoff\.accessRequestId\}/);
assert.match(form, /accessRequestId/);
assert.match(ctrl, /access_request_id/);

console.log('progressive access Support client contracts passed');

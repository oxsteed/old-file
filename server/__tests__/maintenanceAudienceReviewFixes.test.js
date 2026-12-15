'use strict';
// Review follow-up (D-2196): source contract for the helper and tenant
// response shaping on direct reads and the PATCH response.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../controllers/maintenanceRequestController.js'), 'utf8');

test('direct GET applies the helper allowlist and helper event filter', () => {
  expect(src).toContain('return res.json({ request: forHelper(hydrated), events: helperEvents(events) });');
});

test('PATCH response for a helper-only caller uses the helper allowlist', () => {
  expect(src).toContain('if (!teamScoped) out.request = forHelper(out.request);');
});

test('tenant event trail keeps only tenant-appropriate types and fields', () => {
  const block = src.slice(src.indexOf('const TENANT_EVENT_TYPES'), src.indexOf('function helperEvents'));
  for (const hidden of ['approval_requested', 'quote_selected', 'work_order_issued', 'approval_self_approved']) {
    expect(block).not.toContain(`'${hidden}'`);
  }
  expect(block).toContain('.filter((e) => TENANT_EVENT_TYPES.has(e.event_type))');
  expect(block).not.toContain("'metadata'");
});

test('helper events drop money metadata', () => {
  const block = src.slice(src.indexOf('const HELPER_EVENT_HIDDEN_METADATA'), src.indexOf('];', src.indexOf('const HELPER_EVENT_HIDDEN_METADATA')));
  for (const k of ['amount_cents', 'threshold_cents', 'vendor', 'not_to_exceed_cents', 'actual_cost_cents']) expect(block).toContain(`'${k}'`);
});

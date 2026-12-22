// Reviewer 851-900 re-audit (2026-12-22), client half: the reviewer
// queue never renders a false empty, a silent picker failure, a stale
// response over a newer one, a duplicated cursor page, or a date in the
// browser's locale instead of the reviewer's chosen language.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const queue = read('src/admin/pages/AccessRequestsQueue.jsx');

test('no locale-less date rendering remains on the reviewer page', () => {
  assert.doesNotMatch(queue, /toLocaleDateString\(\)/);
  assert.doesNotMatch(queue, /toLocaleString\(\)/);
  assert.match(queue, /function formatDate\(value, locale\)/);
  assert.match(queue, /formatDate\(r\.submittedAt, i18n\.language\)/);
});

test('picker loads fail honestly with a retry, never as an empty list', () => {
  assert.doesNotMatch(queue, /\.catch\(\(\) => setTemplates\(\[\]\)\)/);
  assert.doesNotMatch(queue, /\.catch\(\(\) => setReviewers\(\[\]\)\)/);
  assert.match(queue, /templatesFailed/);
  assert.ok((queue.match(/reviewersFailed/g) || []).length >= 4);
  for (const track of ['templates_retry', 'reviewers_retry', 'provisioning_reviewers_retry', 'provisioning_retry']) {
    assert.match(queue, new RegExp(`ui\\.admin\\.access_requests\\.${track}`), track);
  }
  // The retry copy already exists in all five shipped locales.
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/i18n/locales/${lang}/common.json`));
    assert.ok(catalog.progressiveAccess.loadFailed, `${lang} loadFailed`);
    assert.ok(catalog.progressiveAccess.actions.retry, `${lang} actions.retry`);
    assert.ok(catalog.progressiveAccess.loading, `${lang} loading`);
  }
});

test('provisioning queue has a loading state, so empty is never false', () => {
  assert.match(queue, /const \[provLoading, setProvLoading\] = useState\(true\)/);
  assert.match(queue, /provRequests\.length === 0 && provLoading/);
  assert.match(queue, /disabled=\{provLoading\} onClick=\{\(\) => loadProvisioning\(provCursor\)\}/);
});

test('only the latest queue or detail response writes state', () => {
  for (const seq of ['loadSeq', 'provSeq', 'detailSeq']) {
    assert.match(queue, new RegExp(`const ${seq} = useRef\\(0\\)`), seq);
    assert.match(queue, new RegExp(`seq !== ${seq}\\.current|seq === ${seq}\\.current`), seq);
  }
});

test('cursor pages append without duplicating a case', () => {
  assert.match(queue, /function appendUnique\(prev, next, keyOf/);
  assert.match(queue, /appendUnique\(prev, d\.requests\)/);
  assert.doesNotMatch(queue, /\[\.\.\.prev, \.\.\.\(d\.requests \|\| \[\]\)\]/);
});

test('second re-audit: grant, policy, and report sections share the honest-state rules', () => {
  // D-2540: one failed-with-retry component; no dead-end failed message
  // remains in the policy or report sections.
  assert.match(queue, /function LoadFailed\(\{ t, onRetry, track \}\)/);
  for (const track of ['policy_policies_retry', 'policy_eligibility_retry', 'policy_versions_retry',
    'policy_copy_retry', 'policy_rollback_plans_retry', 'reports_queue_age_retry',
    'reports_volume_retry', 'reports_pending_retry', 'reports_delay_retry', 'reports_samples_retry']) {
    assert.match(queue, new RegExp(`ui\\.admin\\.access_requests\\.${track}`), track);
  }
  // D-2541: grant queue/detail sequence guards and deduped appends.
  for (const seq of ['gcSeq', 'gcDetailSeq']) {
    assert.match(queue, new RegExp(`const ${seq} = useRef\\(0\\)`), seq);
    assert.match(queue, new RegExp(`seq !== ${seq}\\.current|seq === ${seq}\\.current`), seq);
  }
  assert.match(queue, /appendUnique\(prev, d\.items, keyOf\)/);
  assert.doesNotMatch(queue, /queue reload covers it/);
  // D-2542: rollback plans never fail into an empty list.
  assert.doesNotMatch(queue, /setRollbackPlans\(\[\]\)/);
  assert.match(queue, /rollbackPlansFailed/);
  assert.match(queue, /policySeq/);
  // D-2543: one guarded loader owns the five report reads.
  assert.match(queue, /guardedReport\('volume'/);
  assert.equal((queue.match(/guardedReport\('/g) || []).length, 5);
});

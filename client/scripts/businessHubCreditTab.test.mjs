// Slice C item 16 (BO-14): the Business hub Credit tab must load its own
// members, and a failed top-up history load must show an error, not an
// empty state. Opening /business/:id/workspace/credit directly used to
// pass members=[] to the funding panel (history rows showed raw recipient
// UUIDs) and a failed listBusinessCreditTopups call read as "No member
// Credit funded yet." Static source test: renderToString never runs
// useEffect, and the full hub page is too heavy to render in a unit test,
// so the tab-load wiring and the error branch are asserted here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/pages/BusinessHubPage.jsx', import.meta.url), 'utf8');
const creditSource = readFileSync(new URL('../src/components/businessHub/finance/BusinessCreditWorkspace.jsx', import.meta.url), 'utf8');

function tabLoadEffect() {
  const start = source.indexOf("if (tab === 'profile') loadProfile();");
  assert.notEqual(start, -1, 'tab-load effect body not found');
  const end = source.indexOf('}, [loadingBiz, businesses, bizId, tab,', start);
  assert.notEqual(end, -1, 'tab-load effect end not found');
  return source.slice(start, end);
}

test('the Credit tab loads team members without the Team tab having run', () => {
  const effect = tabLoadEffect();
  // A credit branch exists in the effect and it loads the team, so
  // members resolve to names when the tab opens by direct link.
  assert.match(effect, /tab === 'credit'/, 'no credit branch in the tab-load effect');
  const creditIdx = effect.indexOf("tab === 'credit'");
  const branch = effect.slice(creditIdx, creditIdx + 120);
  assert.match(branch, /loadTeam\(\)/, 'credit branch does not load the team');
});

test('a failed top-up history load shows an error, not the empty state', () => {
  const start = creditSource.indexOf('function BusinessCreditFundingTab');
  assert.notEqual(start, -1, 'BusinessCreditFundingTab not found');
  const end = creditSource.indexOf('// Slice C item 15', start);
  const fn = creditSource.slice(start, end === -1 ? start + 4000 : end);
  // The scoped resource distinguishes errors from genuinely empty rows.
  assert.match(fn, /useWorkspaceResource/, 'no scoped history resource');
  assert.match(fn, /historyError = resource\.status !== 'ready' && !historyLoading/, 'history load failure does not set the error state');
  // The render prefers the error branch over the empty state.
  assert.match(fn, /historyError \?/, 'no history-error render branch');
  assert.match(fn, /creditHistoryLoadFailed/, 'history error branch has no localized message');
});

test('the funding tab still resolves recipient names from loaded members', () => {
  const start = creditSource.indexOf('function BusinessCreditFundingTab');
  const fn = creditSource.slice(start, start + 4000);
  assert.match(fn, /memberName\(/, 'memberName resolver missing');
});

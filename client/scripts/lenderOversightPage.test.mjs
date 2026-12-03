import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  approvalState, buildQueueItems, computeKpis, filterLenders, diditLabel,
} from '../src/admin/lib/lenderOversightModel.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-03T15:00:00Z');

const snapshot = {
  raiseSummary: [
    { status: 'open', count: 1, goal_cents: '120000000', funded_cents: '64000000', reserved_cents: '18000000' },
    { status: 'fully_funded', count: 1, goal_cents: '100000000', funded_cents: '100000000', reserved_cents: '0' },
    { status: 'draft', count: 1, goal_cents: '25000000', funded_cents: '0', reserved_cents: '0' },
  ],
  lenderCounts: { active: 4, pending: 1, suspended: 1, total: 6 },
  inviteQueue: [{ id: 'i1', email: 'a@example.com', created_by: 'admin-a', created_by_name: 'Asha', expires_at: '2026-12-10T00:00:00Z' }],
  raiseOpenQueue: [{ id: 'r1', title: 'Spring', goal_cents: '50000000', created_by: 'admin-a', open_requested_by: 'admin-a', open_first_approved_by: null }],
  proofFundingQueue: [{ id: 'c1', lender_user_id: 'lender-1', amount_cents: '2500000', proof_first_confirmed_by: 'admin-a', first_approver_name: 'Jordan', raise_title: 'Q4' }],
  duePayoutQueue: [{ id: 'sp1', raise_title: 'Q4', amount_cents: '116667', due_date: '2026-11-30', lender_user_id: 'lender-1' }],
  payoutQueue: [{ id: 'pr1', raise_title: 'Q4', amount_cents: '240000', due_date: '2026-11-28', status: 'pending_second_approval', requested_by: 'admin-c', first_approved_by: 'admin-a', lender_user_id: 'lender-1' }],
  withdrawalQueue: [{ id: 'w1', lender_user_id: 'lender-2', amount_cents: '4000000', status: 'notice_period', earliest_release_at: '2026-12-12T00:00:00Z', first_approved_by: null }],
};

const by = (items, type) => items.find((i) => i.type === type);

test('same admin cannot do both steps (maker-checker, self-approval disabled)', () => {
  const asMaker = buildQueueItems(snapshot, 'admin-a', NOW);
  assert.equal(by(asMaker, 'invite').canApprove, false, 'invite proposer cannot approve send');
  assert.equal(by(asMaker, 'raiseOpen').canApprove, false, 'raise requester cannot give first approval');
  assert.equal(by(asMaker, 'proof').canApprove, false, 'first confirmer cannot confirm second');
  assert.equal(by(asMaker, 'proof').blockedReason, 'firstApprover');
  assert.equal(by(asMaker, 'proof').canReject, false, 'first confirmer cannot reject');
  assert.equal(by(asMaker, 'payout').canApprove, false);

  const asOther = buildQueueItems(snapshot, 'admin-b', NOW);
  assert.equal(by(asOther, 'invite').canApprove, true);
  assert.equal(by(asOther, 'raiseOpen').stage, 'first');
  assert.equal(by(asOther, 'proof').stage, 'second');
  assert.equal(by(asOther, 'proof').canApprove, true);
  assert.equal(by(asOther, 'payout').canReject, true);
});

test('requester of a payout and the lender are blocked', () => {
  assert.equal(by(buildQueueItems(snapshot, 'admin-c', NOW), 'payout').canApprove, false);
  assert.equal(by(buildQueueItems(snapshot, 'lender-1', NOW), 'payout').canApprove, false);
  assert.equal(by(buildQueueItems(snapshot, 'lender-1', NOW), 'duePayout').canApprove, false);
});

test('withdrawal approval waits for the notice period, reject stays available', () => {
  const w = by(buildQueueItems(snapshot, 'admin-b', NOW), 'withdrawal');
  assert.equal(w.noticeActive, true);
  assert.equal(w.canApprove, false);
  assert.equal(w.canReject, true);
  const later = by(buildQueueItems(snapshot, 'admin-b', Date.parse('2026-12-20T00:00:00Z')), 'withdrawal');
  assert.equal(later.canApprove, true);
});

test('only proof, payout and withdrawal can be rejected; invites can be revoked', () => {
  const items = buildQueueItems(snapshot, 'admin-b', NOW);
  assert.deepEqual(items.filter((i) => i.rejectable).map((i) => i.type).sort(), ['payout', 'proof', 'withdrawal']);
  assert.equal(by(items, 'invite').revocable, true);
});

test('KPIs come from the snapshot', () => {
  const items = buildQueueItems(snapshot, 'admin-b', NOW);
  const k = computeKpis(snapshot, items);
  assert.equal(k.fundedCents, 164000000);
  assert.equal(k.reservedCents, 18000000);
  assert.equal(k.goalCents, 220000000);
  assert.equal(k.fundedPct, 75);
  assert.equal(k.pending, 6);
  assert.equal(k.overdue, 1);
  assert.equal(k.activeLenders, 4);
  assert.equal(k.waitingSecond, 2);
});

test('lender filters and Didit label', () => {
  const lenders = [
    { name: 'Maya Chen', email: 'm@example.com', status: 'active', didit_status: 'verified' },
    { name: 'Sam', email: 's@example.com', status: 'suspended', didit_status: 'pending', didit_enforcement_required: true },
  ];
  assert.equal(filterLenders(lenders, { status: 'active' }).length, 1);
  assert.equal(filterLenders(lenders, { query: 'SAM' }).length, 1);
  assert.equal(filterLenders(lenders).length, 2);
  assert.equal(diditLabel(lenders[0]), 'verified');
  assert.equal(diditLabel(lenders[1]), 'required');
  assert.equal(approvalState({ userId: 'x', makerIds: ['x'] }).canApprove, false);
});

test('page uses the new API, tokens, dark variants and RTL-safe classes', () => {
  const src = read('src/admin/pages/LenderOversight.jsx');
  for (const fn of ['fetchLenderDirectory', 'fetchLenderAudit', 'revokeLenderInvite', 'rejectLenderProof', 'rejectLenderPayoutRelease', 'rejectLenderWithdrawal']) {
    assert.match(src, new RegExp(fn));
  }
  assert.match(src, /dark:/);
  assert.doesNotMatch(src, /\b(ml|mr|pl|pr)-\d|text-left|text-right|\bleft-\d|\bright-\d/, 'use logical (ms/me/text-start) classes for RTL');
  assert.match(src, /role="tablist"/);
});

test('API client points at the server routes', () => {
  const api = read('src/api/adminLender.js');
  assert.match(api, /\/admin\/lender\/lenders/);
  assert.match(api, /commitments\/\$\{commitmentId\}\/reject-proof/);
  assert.match(api, /payout-releases\/\$\{releaseId\}\/reject/);
  assert.match(api, /withdrawals\/\$\{withdrawalId\}\/reject/);
});

test('route is grant-guarded with every lender grant and in the manifest', () => {
  const lenderGrants = [
    'review_lender_participation',
    'review_lender_raises',
    'review_lender_funding',
    'review_lender_payouts',
    'review_lender_withdrawals',
  ];
  const app = read('src/admin/AdminApp.jsx');
  assert.match(
    app,
    /path=\{adminRoute\('lenderOversight'\)\.relative\}\s+element=\{\s*<GrantGuard grants=\{adminRoute\('lenderOversight'\)\.grants\}><LenderOversight \/><\/GrantGuard>/s,
    'lender oversight route must guard with the manifest grants array',
  );
  const manifest = read('src/admin/adminRouteManifest.js');
  assert.match(manifest, /lenderOversight: defineRoute\('\/admin\/lender\/oversight'/);
  assert.match(manifest, /grant: 'review_lender_participation'/);
  for (const g of lenderGrants) {
    assert.match(manifest, new RegExp(`lenderOversight:[^\n]*${g}`), `${g} must be in the lenderOversight manifest grants`);
  }
});

test('every new copy key exists in en, fr, es, ht and ar', () => {
  const src = read('src/admin/pages/LenderOversight.jsx');
  const needed = new Set([...src.matchAll(/\$\{OV\}\.([A-Za-z.]+)/g)].map((m) => m[1]).filter((k) => !k.endsWith('.')));
  for (const c of ['colType', 'colItem', 'colChecker', 'colAction', 'colGoal', 'colFunded', 'colReserved', 'colLender', 'colBank', 'colDidit', 'colBook']) needed.add(c);
  for (const t of ['invite', 'raiseOpen', 'proof', 'duePayout', 'payout', 'withdrawal']) { needed.add(`type.${t}`); needed.add(`tab.${t}`); }
  for (const t of ['maker', 'firstApprover']) needed.add(`blocked.${t}`);
  for (const t of ['all', 'active', 'pending_activation', 'suspended']) needed.add(`lenderFilter.${t}`);
  assert.ok(needed.size >= 70, `expected a full key set, got ${needed.size}`);
  for (const lang of ['en', 'fr', 'es', 'ht', 'ar']) {
    const ov = JSON.parse(read(`src/locales/${lang}.json`)).lender.admin.ov;
    for (const key of needed) {
      const val = key.split('.').reduce((o, p) => o?.[p], ov);
      assert.ok(typeof val === 'string' && val.length > 0, `${lang}: lender.admin.ov.${key}`);
    }
  }
});

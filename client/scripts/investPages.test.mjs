import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = (rel) => readFile(new URL(rel, root), 'utf8');

const PAGES = [
  'src/pages/InvestmentsWorkspacePage.jsx',
  'src/pages/invest/InvestDirectoryPage.jsx',
  'src/pages/invest/InvestOpportunityPage.jsx',
  'src/pages/invest/InvestApplicationPage.jsx',
  'src/pages/invest/InvestCommitPage.jsx',
  'src/pages/invest/InvestMyInvestmentsPage.jsx',
  'src/pages/invest/InvestEntityRaisePage.jsx',
  'src/pages/invest/InvestEntityRaisesPage.jsx',
  'src/pages/invest/InvestEntityManagePage.jsx',
  'src/pages/invest/InvestEntityRaiseEditPage.jsx',
];

test('invest routes are registered in App.jsx', async () => {
  const app = await read('src/App.jsx');
  for (const route of ['/investments"', '/invest"', '/invest/opportunities/:id"', '/invest/opportunities/:id/commit"', '/invest/apply"', '/invest/my-investments"']) {
    assert.match(app, new RegExp(`path="${route.replace(/"/g, '')}"`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), route);
  }
  for (const page of ['InvestmentsWorkspacePage', 'InvestDirectoryPage', 'InvestOpportunityPage', 'InvestApplicationPage', 'InvestCommitPage', 'InvestMyInvestmentsPage']) {
    if (page === 'InvestmentsWorkspacePage') {
      assert.ok(app.includes(`import('./pages/${page}')`), page);
    } else {
      const registry = await read('src/utils/deferredCapitalRoutes.js');
      assert.ok(app.includes(`lazyWithRetry(deferredCapitalRoute('${page}'))`), page);
      assert.ok(registry.includes(`import('../pages/invest/${page}')`), page);
    }
  }
});

test('commit button copy is exactly "Confirm investment commitment" and no page says "Buy now"', async () => {
  const en = JSON.parse(await read('src/locales/en.json'));
  assert.equal(en.invest.commit.confirmButton, 'Confirm investment commitment');
  for (const page of PAGES) {
    const src = await read(page);
    assert.doesNotMatch(src, /Buy now/i, page);
  }
  assert.doesNotMatch(JSON.stringify(en.invest), /Buy now/i);
});

test('directory uses neutral sort only and never ranks or scores', async () => {
  const src = await read('src/pages/invest/InvestDirectoryPage.jsx');
  assert.match(src, /publication_date/);
  assert.match(src, /closing_date/);
  assert.doesNotMatch(src, /\.score|score:|rank:/, 'no score or rank field');
  assert.doesNotMatch(src, /best investment/i);
  // Progress is computed from the API's reserved (pending) and completed
  // totals; the "pending commitments" wording itself lives in the locale
  // catalog (invest.directory.card.committed).
  assert.match(src, /opportunity\.reservedCents/);
  assert.match(src, /opportunity\.completedCents/);
  assert.match(src, /invest\.directory\.card\.committed/);
});

test('detail renders provenance and the verification note, and never promises a return', async () => {
  const src = await read('src/pages/invest/InvestOpportunityPage.jsx');
  const shared = await read('src/pages/invest/InvestShared.jsx');
  assert.match(shared, /provenanceLabelKey/);
  assert.match(src, /InvestVerificationNote/);
  assert.match(src, /verification\.verifiedItems/);
  assert.doesNotMatch(src, /guaranteed return/i);
  assert.match(src, /riskNotice/);
});

test('application keeps its five sections separate and never redirects the applicant away', async () => {
  const src = await read('src/pages/invest/InvestApplicationPage.jsx');
  for (const key of [
    'invest.application.sections.identity.title',
    'invest.application.sections.eligibility.title',
    'invest.application.sections.requirements.title',
    'invest.application.sections.documents.title',
    'invest.application.sections.agreement.title',
  ]) {
    assert.ok(src.includes(key), key);
  }
  assert.doesNotMatch(src, /useNavigate|navigate\(|window\.location/);
  assert.match(src, /noBlockNotice/);
  assert.match(src, /acceptAgreement/);
});

test('commit review screen shows every required row before confirmation', async () => {
  const src = await read('src/pages/invest/InvestCommitPage.jsx');
  for (const marker of [
    'invest.commit.review.amount',
    'invest.commit.review.valuationRule',
    'invest.commit.review.fees',
    'invest.commit.review.rights',
    'invest.commit.review.statusNote',
    'invest.commit.review.cancellationTerms',
    'invest.commit.review.riskNote',
    'invest.commit.review.agreementVersion',
    'commitReviewMissingRows',
    'invest.commit.gateOff',
  ]) {
    assert.ok(src.includes(marker), marker);
  }
  assert.match(src, /fees: \[\]/, 'empty fee list, never an invented fee');
});

test('my investments has every section and never shows a market value', async () => {
  const src = await read('src/pages/invest/InvestMyInvestmentsPage.jsx');
  for (const key of [
    'invest.my.pending.title',
    'invest.my.completed.title',
    'invest.my.cancelled.title',
    'invest.my.applications.title',
    'invest.my.updates.title',
    'invest.my.distributions.title',
    'invest.my.agreements.title',
    'invest.my.support.title',
  ]) {
    assert.ok(src.includes(key), key);
  }
  assert.doesNotMatch(src, /marketValue|totalValue|portfolioValue/i);
  assert.match(src, /suspendedNotice/);
  assert.match(src, /restrictedRead/);
});

test('invest pages render from the projection only: no role or mode checks, no defaultValue fallbacks', async () => {
  for (const file of [...PAGES, 'src/utils/invest.js', 'src/utils/navbarNavigation.js', 'src/api/invest.js']) {
    const raw = await read(file);
    // Comments may name the forbidden sources to say they are not used;
    // only code is checked.
    const src = raw.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(src, /default_mode/, file);
    assert.doesNotMatch(src, /user\?\.role|user\.role|\.role ===/, file);
    assert.doesNotMatch(src, /defaultValue/, file);
  }
});

test('invest locale strings have no em dashes and the API client only calls documented /api/invest routes', async () => {
  const en = JSON.parse(await read('src/locales/en.json'));
  assert.doesNotMatch(JSON.stringify(en.invest), /—/);
  const api = await read('src/api/invest.js');
  const calls = [...api.matchAll(/api\.(?:get|post|put|patch)\((?:'|`|")([^'"`]+)/g)].map((m) => m[1]);
  assert.ok(calls.length > 0);
  assert.ok(calls.every((path) => path.startsWith('/invest/')), calls.join(', '));
  assert.ok(calls.some((path) => path.includes('/commitments')), 'commit route present');
  assert.ok(calls.some((path) => path === '/invest/me'), 'my investments route present');
});

// ── Track 4: entity fundraising + reviewer UI ─────────────────────────────

const TRACK4_PAGES = [
  ...PAGES.slice(5),
  'src/admin/pages/InvestReviewQueue.jsx',
];

const TRACK4_ENTITY_KEYS = [
  'invest.entity.raise.title',
  'invest.entity.raise.authority.label',
  'invest.entity.raise.documentsNotice',
  'invest.entity.raise.submitReviewNote',
  'invest.entity.raise.created.title',
  'invest.entity.raise.preview.title',
  'invest.entity.raises.title',
  'invest.entity.raises.card.manage',
  'invest.entity.manage.questions.title',
  'invest.entity.manage.updates.title',
  'invest.entity.manage.updates.overdue',
  'invest.entity.manage.amendments.title',
  'invest.entity.manage.amendments.proposedState',
  'invest.entity.manage.agreements.title',
  'invest.entity.manage.obligations.title',
];

test('Track 4: entity routes are registered in App.jsx and the business hub links to them', async () => {
  const app = await read('src/App.jsx');
  for (const route of ['/invest/entity/raise"', '/invest/entity/raises"', '/invest/entity/raises/:id"']) {
    assert.match(app, new RegExp(`path="${route.replace(/"/g, '')}"`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), route);
  }
  for (const page of ['InvestEntityRaisePage', 'InvestEntityRaisesPage', 'InvestEntityManagePage']) {
    assert.ok(app.includes(`lazyWithRetry(deferredCapitalRoute('${page}'))`), page);
    assert.ok((await read('src/utils/deferredCapitalRoutes.js')).includes(`import('../pages/invest/${page}')`), page);
  }
  const hub = await read('src/pages/BusinessHubPage.jsx');
  assert.match(hub, /invest\/entity\/raises\?businessId=/);
  assert.match(hub, /investAccessFromProjection/);
  assert.match(hub, /businessHub\.raiseCapital/);
  assert.match(hub, /investAccess\.investEnabled/);
});

test('Track 4: raise form collects every application section and submission never publishes', async () => {
  const src = await read('src/pages/invest/InvestEntityRaisePage.jsx');
  for (const key of [
    'invest.entity.raise.authority.label',
    'invest.entity.raise.form.title.label',
    'invest.entity.raise.form.purpose.label',
    'invest.entity.raise.form.target.label',
    'invest.entity.raise.form.minimum.label',
    'invest.entity.raise.form.deadline.label',
    'invest.entity.raise.form.valuation.label',
    'invest.entity.raise.form.useOfProceeds.label',
    'invest.entity.raise.form.legal.label',
    'invest.entity.raise.form.financials.label',
    'invest.entity.raise.form.ownership.label',
    'invest.entity.raise.form.risks.label',
    'invest.entity.raise.form.relatedParties.label',
    'invest.entity.raise.form.agreement.label',
  ]) {
    assert.ok(src.includes(key), key);
  }
  assert.match(src, /documentsNotice/);
  assert.match(src, /getOpportunityPreview/);
  assert.match(src, /submitOpportunityForReview/);
  assert.match(src, /submitReviewNote/);
  assert.match(src, /createOpportunity/);
  assert.match(src, /createAgreementVersion/);
  assert.doesNotMatch(src, /publishOpportunity/);
  // Drafts are private: the create call never publishes.
  assert.doesNotMatch(src, /submit-for-review.*publish|publish.*submit-for-review/);
});

test('Track 4: manage page answers questions, publishes updates, and runs amendments', async () => {
  const src = await read('src/pages/invest/InvestEntityManagePage.jsx');
  for (const marker of [
    'answerQuestion',
    'invest.entity.manage.questions.answerButton',
    'createUpdate',
    'publishUpdate',
    'invest.entity.manage.updates.overdue',
    'updateStatusLabel',
    'createAmendment',
    'proposeAmendment',
    'invest.entity.manage.amendments.proposedState',
    'reconfirmationDeadlineAt',
    'noticeSentAt',
    'createAgreementVersion',
    'listAgreementVersions',
    'invest.entity.manage.obligations.title',
    'invest.entity.manage.status.conditionsApproved',
  ]) {
    assert.ok(src.includes(marker), marker);
  }
  // Missed updates show as OVERDUE, never disappear: the overdue label
  // and the overdue copy are both rendered from the API status.
  assert.match(src, /status === 'overdue'/);
  assert.doesNotMatch(src, /filter\(.*status !== 'overdue'/);
});

test('Track 4: review queue covers all four queues with stale-version and self-approval surfacing', async () => {
  const src = await read('src/admin/pages/InvestReviewQueue.jsx');
  for (const marker of [
    'getReviewQueue',
    'reviewApplication',
    'reviewOpportunity',
    'publishOpportunity',
    'approveClosingConditions',
    'recordClosingApproval',
    'closeOpportunity',
    'releaseProceeds',
    'recordDistribution',
    'invest.review.errors.versionConflict',
    'invest.review.errors.selfApproval',
    'invest.review.errors.proceedsBlocked',
    'invest.review.closing.gateOff',
    'invest.review.closing.separateApprovers',
    'reviewQueueTabLabel',
    'investAccessFromProjection',
  ]) {
    assert.ok(src.includes(marker), marker);
  }
  // Live-commitment gate: close, proceeds, and distribution actions are
  // disabled while the gate is off, never rendered as working buttons.
  assert.match(src, /disabled=\{!canAct \|\| busy \|\| !gateOn(?:\s*\|\|[^}]+)?\}/);
  assert.match(src, /!access\.investCommitmentsEnabled/);
  // Every queue tab comes from the server's capability-scoped response.
  assert.match(src, /queue\?\.queues/);
  assert.match(src, /invest_review_not_permitted/);
  // Proceeds rows carry the proceeds id; the detail key is the
  // opportunity id, so the detail fetch must use row.opportunityId.
  assert.match(src, /type\s*===\s*'proceeds'\s*\?\s*row\.opportunityId\s*:\s*row\.id/);
});

test('Track 4: admin invest review route is in the manifest, AdminApp, nav, and server allowlist', async () => {
  const investGrants = [
    'review_invest_participation',
    'review_invest_opportunity_publish',
    'review_invest_close',
    'review_invest_release_proceeds',
  ];
  const manifest = await read('src/admin/adminRouteManifest.js');
  assert.match(manifest, /investReviewQueue: defineRoute\('\/admin\/invest\/review-queue'/);
  for (const grant of investGrants) {
    assert.match(manifest, new RegExp(`investReviewQueue:[^\\n]*${grant}`), `${grant} must be in the investReviewQueue manifest grants`);
  }
  const app = await read('src/admin/AdminApp.jsx');
  assert.match(app, /adminRoute\('investReviewQueue'\)\.relative/);
  assert.match(
    app,
    /GrantGuard grants=\{adminRoute\('investReviewQueue'\)\.grants\}/,
    'invest review route must guard with the manifest grants array',
  );
  assert.match(app, /import\('\.\/pages\/InvestReviewQueue'\)/);
  const layout = await read('src/admin/layouts/AdminLayout.jsx');
  assert.match(layout, /routePath\('investReviewQueue'\)/);
  assert.match(layout, /adminNav\.investReviewQueue/);
  assert.match(layout, /grants: INVEST_REVIEW_GRANTS/);
  const allowlist = await read('../server/utils/adminSpaRoutes.js');
  assert.ok(allowlist.includes("'/admin/invest/review-queue'"), 'allowlist entry');
});

test('Track 4: entity and review API calls only use documented /api/invest routes', async () => {
  const api = await read('src/api/invest.js');
  for (const path of [
    '/invest/opportunities',
    '/invest/opportunities/${id}/submit-for-review',
    '/invest/opportunities/${id}/preview',
    '/invest/opportunities/${opportunityId}/agreement-versions',
    '/invest/opportunities/${opportunityId}/questions/${questionId}/answer',
    '/invest/opportunities/${opportunityId}/updates',
    '/invest/opportunities/${opportunityId}/amendments',
    '/invest/review-queue',
    '/invest/applications/${id}/review',
    '/invest/opportunities/${id}/review',
    '/invest/opportunities/${id}/publish',
    '/invest/opportunities/${id}/closing-conditions/approve',
    '/invest/opportunities/${id}/closing-approvals',
    '/invest/opportunities/${id}/close',
    '/invest/opportunities/${id}/release-proceeds',
    '/invest/opportunities/${opportunityId}/distributions',
  ]) {
    assert.ok(api.includes(path), path);
  }
  assert.match(api, /scope: 'mine'/);
  // Track 5: the draft-edit form saves through the documented PUT route.
  assert.match(api, /api\.put\(`\/invest\/opportunities\/\$\{id\}`/);
});

test('Track 4: entity and review locale keys exist in all five locales with no em dashes', async () => {
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    for (const key of TRACK4_ENTITY_KEYS) {
      const parts = key.split('.');
      let node = catalog;
      for (const part of parts) node = node?.[part];
      assert.equal(typeof node, 'string', `${lang} ${key}`);
    }
    assert.equal(typeof catalog.invest.review.title, 'string', `${lang} review title`);
    assert.equal(typeof catalog.businessHub.raiseCapital, 'string', `${lang} raise capital`);
    assert.equal(typeof catalog.adminNav.investReviewQueue, 'string', `${lang} admin nav`);
    assert.doesNotMatch(JSON.stringify(catalog.invest.entity), /—/, `${lang} entity em dash`);
    assert.doesNotMatch(JSON.stringify(catalog.invest.review), /—/, `${lang} review em dash`);
  }
});

test('Track 4: entity and review pages render from the projection only', async () => {
  for (const file of [...TRACK4_PAGES, 'src/utils/invest.js']) {
    const raw = await read(file);
    const src = raw.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(src, /default_mode/, file);
    assert.doesNotMatch(src, /user\?\.role|user\.role|\.role ===/, file);
    assert.doesNotMatch(src, /defaultValue/, file);
  }
  const util = await read('src/utils/invest.js');
  assert.match(util, /amendmentStatusLabel/);
  assert.match(util, /updateStatusLabel/);
  assert.match(util, /reviewQueueTabLabel/);
  assert.match(util, /opportunityDetailFieldLabel/);
});

// ── Track 5: draft-edit form ─────────────────────────────────────────────
// A draft opportunity could previously only be fixed through the PUT API;
// the edit form reuses the raise-page fields, saves through that endpoint
// with the opportunity's expectedVersion, shows the investor preview after
// save, and repeats the "submission does not publish" notice. Agreement
// text is not edited here (versions are created from the manage page), and
// there is no reviewer effective/reject step for amendments: the API
// offers draft-to-proposed only, and the controlled process is notice
// plus reconfirmation.

const TRACK5_EDIT_KEYS = [
  'invest.entity.edit.title',
  'invest.entity.edit.intro',
  'invest.entity.edit.draftNotice',
  'invest.entity.edit.save',
  'invest.entity.edit.saving',
  'invest.entity.edit.saved.title',
  'invest.entity.edit.saved.copy',
  'invest.entity.edit.notEditable.copy',
  'invest.entity.edit.error.loadFailed',
  'invest.entity.edit.error.saveFailed',
  'invest.entity.edit.error.amendmentRequired',
  'invest.entity.raises.card.edit',
];

test('Track 5: draft-edit route is registered in App.jsx', async () => {
  const app = await read('src/App.jsx');
  assert.match(app, /path="\/invest\/entity\/raises\/:id\/edit"/);
  assert.ok(app.includes("lazyWithRetry(deferredCapitalRoute('InvestEntityRaiseEditPage'))"));
  assert.ok((await read('src/utils/deferredCapitalRoutes.js')).includes("import('../pages/invest/InvestEntityRaiseEditPage')"));
});

test('Track 5: edit form reuses the raise fields, saves via PUT with expectedVersion, previews after save', async () => {
  const src = await read('src/pages/invest/InvestEntityRaiseEditPage.jsx');
  for (const marker of [
    'getOpportunity',
    'updateOpportunity',
    'getOpportunityPreview',
    'submitOpportunityForReview',
    'invest.entity.raise.submitReviewNote',
    'invest.entity.raise.preview.title',
    'invest.entity.edit.title',
    'invest.entity.edit.save',
    'invest.entity.edit.saved.title',
    'expectedVersion',
    'invest_opportunity_amendment_required',
    'invest.entity.edit.error.amendmentRequired',
  ]) {
    assert.ok(src.includes(marker), marker);
  }
  // Raise-page fields are reused, not duplicated: the same label keys.
  for (const key of [
    'invest.entity.raise.form.title.label',
    'invest.entity.raise.form.purpose.label',
    'invest.entity.raise.form.target.label',
    'invest.entity.raise.form.minimum.label',
    'invest.entity.raise.form.deadline.label',
    'invest.entity.raise.form.valuation.label',
    'invest.entity.raise.form.useOfProceeds.label',
    'invest.entity.raise.form.legal.label',
    'invest.entity.raise.form.financials.label',
    'invest.entity.raise.form.ownership.label',
    'invest.entity.raise.form.risks.label',
    'invest.entity.raise.form.relatedParties.label',
  ]) {
    assert.ok(src.includes(key), key);
  }
  // Only drafts can be edited here; non-drafts show the amendment notice.
  assert.match(src, /opportunity\.status === 'draft'/);
  assert.match(src, /invest\.entity\.edit\.notEditable\.copy/);
  // Saving never publishes and never touches agreement versions here.
  assert.doesNotMatch(src, /publishOpportunity/);
  assert.doesNotMatch(src, /createAgreementVersion/);
  // The API client sends the PUT with the version the page rendered.
  const api = await read('src/api/invest.js');
  assert.match(api, /export async function updateOpportunity/);
  assert.match(api, /expectedVersion/);
});

test('Track 5: manage and raises pages link to the edit form for drafts only', async () => {
  const manage = await read('src/pages/invest/InvestEntityManagePage.jsx');
  assert.match(manage, /\/invest\/entity\/raises\/\$\{opportunity\.id\}\/edit/);
  assert.match(manage, /opportunity\.status === 'draft' \? \(\n[\s\S]*?invest\.entity\.raises\.card\.edit/);
  const raises = await read('src/pages/invest/InvestEntityRaisesPage.jsx');
  assert.match(raises, /\/invest\/entity\/raises\/\$\{opportunity\.id\}\/edit/);
  assert.match(raises, /opportunity\.status === 'draft'/);
});

test('Track 5: draft-edit locale keys exist in all five locales with no em dashes', async () => {
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    for (const key of TRACK5_EDIT_KEYS) {
      const parts = key.split('.');
      let node = catalog;
      for (const part of parts) node = node?.[part];
      assert.equal(typeof node, 'string', `${lang} ${key}`);
    }
    assert.doesNotMatch(JSON.stringify(catalog.invest.entity.edit), /—/, `${lang} edit em dash`);
  }
});

const TRACK6_KEYS = [
  'invest.common.status.unsuccessful',
  'invest.review.tabs.amendments',
  'invest.review.amendments.changes',
  'invest.review.amendments.reconfirmationTitle',
  'invest.review.amendments.reconfirmation',
  'invest.review.amendments.reconfirmationNone',
  'invest.review.amendments.deadline',
  'invest.review.amendments.note',
  'invest.review.amendments.makeEffective',
  'invest.review.amendments.reject',
  'invest.review.amendments.effectiveNote',
  'invest.review.failClose.title',
  'invest.review.failClose.copy',
  'invest.review.failClose.reason',
  'invest.review.failClose.button',
  'invest.review.failClose.note',
  'invest.entity.manage.amendments.effectiveState',
  'invest.entity.manage.amendments.rejectedState',
  'invest.entity.manage.agreements.current',
];

test('Track 6: review queue decides amendments and fail-closes; entity page shows amendment outcomes', async () => {
  const queue = await read('src/admin/pages/InvestReviewQueue.jsx');
  for (const marker of [
    'reviewAmendment',
    'failCloseOpportunity',
    'AmendmentDetail',
    'invest.review.amendments.makeEffective',
    'invest.review.amendments.reject',
    'invest.review.amendments.reconfirmation',
    'invest.review.failClose.button',
    'invest.review.failClose.title',
    'amendmentStatusLabel',
    "type === 'amendments'",
  ]) {
    assert.ok(queue.includes(marker), marker);
  }
  const api = await read('src/api/invest.js');
  for (const fn of [
    'export async function reviewAmendment',
    'export async function failCloseOpportunity',
    'export async function recordPartnerEscrowConfirmation',
  ]) {
    assert.ok(api.includes(fn), fn);
  }
  for (const path of [
    '/invest/opportunities/${opportunityId}/fail-close',
    '/invest/commitments/${commitmentId}/escrow-confirmation',
  ]) {
    assert.ok(api.includes(path), path);
  }
  // reviewAmendment builds the effective/reject suffix from its decision
  // argument; both suffixes must be present in the one call.
  assert.match(api, /\/invest\/amendments\/\$\{amendmentId\}\/\$\{decision === 'effective' \? 'effective' : 'reject'\}/);
  const manage = await read('src/pages/invest/InvestEntityManagePage.jsx');
  for (const marker of [
    'invest.entity.manage.amendments.effectiveState',
    'invest.entity.manage.amendments.rejectedState',
    'invest.entity.manage.agreements.current',
    'opportunity.currentAgreementVersionId',
  ]) {
    assert.ok(manage.includes(marker), marker);
  }
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    for (const key of TRACK6_KEYS) {
      const parts = key.split('.');
      let node = catalog;
      for (const part of parts) node = node?.[part];
      assert.equal(typeof node, 'string', `${lang} ${key}`);
    }
    assert.doesNotMatch(JSON.stringify(catalog.invest.review.amendments), /—/, `${lang} amendments em dash`);
    assert.doesNotMatch(JSON.stringify(catalog.invest.review.failClose), /—/, `${lang} fail-close em dash`);
  }
});

// G-34: investor reporting has one canonical destination, /investments.
// Persona nav, the workspace sections, and Applications "use now" must all
// point there; /investor/dashboard is a legacy login landing, never a
// reporting destination.
test('investor reporting has one canonical destination: /investments', async () => {
  const { investorWorkspaceSections } = await import('../src/utils/invest.js');
  const reporting = { access: { personal: ['customer', 'investor.reporting'], investorAudience: { audienceKey: 'entity', datasets: ['overview'] } } };
  const reports = investorWorkspaceSections(reporting).find((section) => section.id === 'reports');
  assert.equal(reports.to, '/investments');
  assert.equal(reports.available, true);
  const noReporting = investorWorkspaceSections({ access: { personal: ['customer'] } });
  assert.equal(noReporting.find((section) => section.id === 'reports').to, '/settings/access');
  const applications = await read('src/pages/Settings/ApplicationsPage.jsx');
  assert.match(applications, /'investor\.reporting': '\/investments'/);
  assert.doesNotMatch(applications, /'investor\.reporting': '\/investor\/dashboard'/);
  const nav = await read('src/utils/personaNavigation.js');
  assert.match(nav, /'investor-reporting': \[\{ id: 'persona-investments', to: '\/investments'/);
});

// ── Slice 5g: separate participation (731-735) ───────────────────────────

test('Slice 5g (731): reporting-only banner names the mode on the investor dashboard', async () => {
  const src = await read('src/pages/InvestorDashboardPage.jsx');
  assert.match(src, /investorDashboard\.reportingOnly\.title/);
  assert.match(src, /investorDashboard\.reportingOnly\.copy/);
  assert.match(src, /investorDashboard\.reportingOnly\.action/);
  // Shown only to a reporting viewer without investor.participate, never
  // to a participant or a legacy admin.
  assert.match(src, /investor\.participate/);
  assert.match(src, /!canParticipate/);
  assert.match(src, /!legacyInvestor/);
  assert.match(src, /to="\/invest"/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    for (const key of ['title', 'copy', 'action']) {
      assert.equal(typeof catalog.investorDashboard.reportingOnly[key], 'string', `${lang} reportingOnly.${key}`);
    }
    assert.doesNotMatch(JSON.stringify(catalog.investorDashboard.reportingOnly), /—/, `${lang} em dash`);
  }
});

test('Slice 5g (732): directory explains planned participation, with a gate-conditional line', async () => {
  const src = await read('src/pages/invest/InvestDirectoryPage.jsx');
  for (const key of [
    'invest.directory.participation.title',
    'invest.directory.participation.creditOnly',
    'invest.directory.participation.structure',
    'invest.directory.participation.pending',
    'invest.directory.participation.gateOn',
    'invest.directory.participation.gateOff',
  ]) {
    assert.ok(src.includes(key), key);
  }
  // The gate line follows the live commitment gate, never a hard-coded state.
  assert.match(src, /access\.investCommitmentsEnabled \? t\('invest\.directory\.participation\.gateOn'\) : t\('invest\.directory\.participation\.gateOff'\)/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    for (const key of ['title', 'creditOnly', 'structure', 'pending', 'gateOn', 'gateOff']) {
      assert.equal(typeof catalog.invest.directory.participation[key], 'string', `${lang} participation.${key}`);
    }
    assert.doesNotMatch(JSON.stringify(catalog.invest.directory.participation), /—/, `${lang} em dash`);
  }
});

test('Slice 5g (733): issuer identity display renders the entity on the opportunity and the directory card', async () => {
  const detail = await read('src/pages/invest/InvestOpportunityPage.jsx');
  assert.match(detail, /opportunity\.entityName/);
  assert.match(detail, /opportunity\.entityActivity/);
  assert.match(detail, /opportunity\.entityLocation/);
  const directory = await read('src/pages/invest/InvestDirectoryPage.jsx');
  assert.match(directory, /opportunity\.entityName/);
  // The server detail already pins the issuer fields (investRoutes.db.test.js
  // asserts the listed opportunity carries entityName); a missing business
  // row falls back to a labelled unknown-entity string, never a blank.
  assert.match(directory, /invest\.directory\.entityUnknown/);
  const en = JSON.parse(await read('src/locales/en.json'));
  assert.equal(typeof en.invest.directory.entityUnknown, 'string');
});

test('Slice 5g (734): credit-only contribution policy notice is acknowledged at application and repeated at commit', async () => {
  const application = await read('src/pages/invest/InvestApplicationPage.jsx');
  assert.match(application, /creditOnlyAck/);
  assert.match(application, /invest\.application\.sections\.eligibility\.creditOnlyAck/);
  const commit = await read('src/pages/invest/InvestCommitPage.jsx');
  assert.match(commit, /invest\.commit\.amount\.hint/);
  assert.match(commit, /invest\.commit\.eligibleBalance/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    assert.equal(typeof catalog.invest.application.sections.eligibility.creditOnlyAck, 'string', `${lang} creditOnlyAck`);
    assert.equal(typeof catalog.invest.commit.amount.hint, 'string', `${lang} commit amount hint`);
    assert.doesNotMatch(catalog.invest.application.sections.eligibility.creditOnlyAck, /—/, `${lang} em dash`);
  }
});

test('Slice 5g (735): disabled commitment state shows the gate-off notice and disables both commit buttons', async () => {
  const src = await read('src/pages/invest/InvestCommitPage.jsx');
  assert.match(src, /invest\.commit\.gateOff/);
  assert.match(src, /\{!access\.investCommitmentsEnabled \? \(/);
  // Review button disabled while the gate is off; confirm button disabled
  // while the gate is off (as well as while confirming or incomplete).
  assert.match(src, /const canReview = Boolean\([^;]*access\.investCommitmentsEnabled[^;]*access\.canParticipate[^;]*acceptedVersion[^;]*\);/);
  assert.match(src, /disabled=\{!canReview\}/);
  assert.match(src, /disabled=\{confirming \|\| !canReview \|\| missingReviewRows\.length > 0\}/);
  // The server gate is already pinned (investRoutes.db.test.js returns 503
  // invest_commitments_disabled with the flag off); the page only renders
  // the disabled state, it never substitutes its own gate for the server's.
});

// ── Slice 5h: handle access changes (736-740) ──────────────────────────

test('Slice 5h (736): a withheld dataset renders a recovery note, never bare "No data"', async () => {
  const src = await read('src/pages/InvestorDashboardPage.jsx');
  // Every withheld section renders the recovery note naming the dataset.
  assert.match(src, /DatasetRecoveryNote/);
  assert.match(src, /<DatasetRecoveryNote dataset="revenue" \/>/);
  assert.match(src, /<DatasetRecoveryNote dataset="franchise" \/>/);
  assert.match(src, /<DatasetRecoveryNote dataset="supply_demand" \/>/);
  // The note names the dataset and links to Settings to re-apply.
  assert.match(src, /investorDashboard\.datasetRecovery\.copy/);
  assert.match(src, /investorDashboard\.datasetRecovery\.action/);
  assert.match(src, /to="\/settings\/applications"/);
  // No withheld section still renders the bare "No data" line: the only
  // remaining noData uses are genuine empty states (chart with no rows,
  // empty category table), never a withheld dataset.
  assert.doesNotMatch(src, /!datasetAllowed\('revenue'\)\s*\?\s*<p[^>]*>\{t\('investorDashboard\.noData'\)\}/);
  assert.doesNotMatch(src, /!datasetAllowed\('franchise'\)\s*\?\s*<p[^>]*>\{t\('investorDashboard\.noData'\)\}/);
  assert.doesNotMatch(src, /!datasetAllowed\('supply_demand'\)\s*\?\s*<p[^>]*>\{t\('investorDashboard\.noData'\)\}/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    assert.equal(typeof catalog.investorDashboard.datasetRecovery.copy, 'string', `${lang} datasetRecovery.copy`);
    assert.equal(typeof catalog.investorDashboard.datasetRecovery.action, 'string', `${lang} datasetRecovery.action`);
    assert.doesNotMatch(JSON.stringify(catalog.investorDashboard.datasetRecovery), /—/, `${lang} em dash`);
  }
});

test('Slice 5h (736): a missing-scope load failure renders a recovery panel, not the raw error', async () => {
  const src = await read('src/pages/InvestorDashboardPage.jsx');
  // The load captures the failure code and dataset, not just the message.
  assert.match(src, /errorCode === 'investor_audience_required'/);
  assert.match(src, /errorCode === 'access_required'/);
  assert.match(src, /errorCode === 'investor_dataset_not_granted'/);
  assert.match(src, /investorDashboard\.scopeRecovery\.title/);
  assert.match(src, /investorDashboard\.scopeRecovery\.copy'/);
  assert.match(src, /investorDashboard\.scopeRecovery\.copyDataset/);
  assert.match(src, /investorDashboard\.scopeRecovery\.action/);
  // A missing dataset names the dataset; any other load failure stays a
  // plain error panel.
  assert.match(src, /errorDataset/);
  assert.match(src, /bg-red-500\/10/);
  // G14-B7 (D-849): the no-reporting redirect goes to the access-
  // application page, not /dashboard: a revoked viewer is cleared off
  // the dashboard immediately, and the applications page lists the
  // capabilities they can apply for (including investor.reporting)
  // and their grant history with reasons.
  assert.match(src, /navigate\('\/settings\/applications', \{ replace: true \}\)/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    for (const key of ['title', 'copy', 'copyDataset', 'action']) {
      assert.equal(typeof catalog.investorDashboard.scopeRecovery[key], 'string', `${lang} scopeRecovery.${key}`);
    }
    assert.doesNotMatch(JSON.stringify(catalog.investorDashboard.scopeRecovery), /—/, `${lang} em dash`);
  }
});

test('Slice 5h (738): the reporting document library shows export cancellation status', async () => {
  const src = await read('src/components/investor/EntityReportingSection.jsx');
  // A cancelled export's date is the cancellation date, not its creation.
  assert.match(src, /doc\.cancelledAt/);
  assert.match(src, /doc\.state === 'cancelled' \? \(doc\.cancelledAt/);
  // An in-flight export with a cancellation request says so instead of
  // looking merely slow.
  assert.match(src, /doc\.cancelRequested/);
  assert.match(src, /investorDashboard\.entityReporting\.documents\.cancelRequested/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    assert.equal(typeof catalog.investorDashboard.entityReporting.documents.cancelRequested, 'string', `${lang} cancelRequested`);
    assert.doesNotMatch(catalog.investorDashboard.entityReporting.documents.cancelRequested, /—/, `${lang} em dash`);
  }
});

test('Slice 5h (739): the dashboard reporting section shows the audience-change history', async () => {
  const src = await read('src/components/investor/EntityReportingSection.jsx');
  assert.match(src, /\/me\/access-history/);
  assert.match(src, /accessHistory\.title/);
  assert.match(src, /event\.kind === 'audience'/);
  assert.match(src, /accessHistory\.actions\.\$\{event\.action\}/);
  assert.match(src, /accessHistory\.datasets/);
  const appSrc = await read('src/pages/Settings/ApplicationsPage.jsx');
  assert.match(appSrc, /historyAudience\.\$\{event\.action\}/);
  assert.match(appSrc, /historyAudienceScope/);
  const actions = ['granted', 'changed', 'removed', 'suspended', 'reinstated'];
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    const history = catalog.investorDashboard.entityReporting.accessHistory;
    assert.equal(typeof history.title, 'string', `${lang} accessHistory.title`);
    assert.equal(typeof history.datasets, 'string', `${lang} accessHistory.datasets`);
    assert.equal(typeof history.entities, 'string', `${lang} accessHistory.entities`);
    for (const action of actions) {
      assert.equal(typeof history.actions[action], 'string', `${lang} actions.${action}`);
    }
    const common = JSON.parse(await read(`src/i18n/locales/${lang}/common.json`));
    for (const action of actions) {
      assert.equal(typeof common.progressiveAccess.historyAudience[action], 'string', `${lang} historyAudience.${action}`);
    }
    assert.equal(typeof common.progressiveAccess.historyAudienceScope, 'string', `${lang} historyAudienceScope`);
  }
});

test('Slice 5h (740): the reviewer can retain scope from the prior audience', async () => {
  const src = await read('src/admin/pages/AccessRequestsQueue.jsx');
  // The selector renders only for an investor.reporting approval with a
  // prior audience to retain from.
  assert.match(src, /data\.priorAudience/);
  assert.match(src, /needsInvestorConfirmation && data\.priorAudience/);
  // Retention is explicit and off by default: both checkbox groups start
  // empty, and nothing is sent unless the reviewer checked something.
  assert.match(src, /const \[retainedDatasets, setRetainedDatasets\] = useState\(\[\]\)/);
  assert.match(src, /const \[retainedEntityIds, setRetainedEntityIds\] = useState\(\[\]\)/);
  assert.match(src, /checked=\{retainedDatasets\.includes\(dataset\)\}/);
  assert.match(src, /checked=\{retainedEntityIds\.includes\(entity\.id\)\}/);
  assert.match(src, /retainedScope: decision === 'approve' && \(retainedDatasets\.length \|\| retainedEntityIds\.length\)/);
  // Prior datasets not in the new request are marked, so the reviewer
  // can tell what the approval would drop.
  assert.match(src, /progressiveAccess\.admin\.retainedScope\.notRequested/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const common = JSON.parse(await read(`src/i18n/locales/${lang}/common.json`));
    const scope = common.progressiveAccess.admin.retainedScope;
    for (const key of ['title', 'help', 'datasets', 'entities', 'notRequested']) {
      assert.equal(typeof scope[key], 'string', `${lang} retainedScope.${key}`);
    }
  }
});

// ── Group 14 fix loop (2026-12-10): B13 client leg, 721/722 ─────────────

test('G14-B13 (client leg): the entity list pages like the documents list', async () => {
  const src = await read('src/components/investor/EntityReportingSection.jsx');
  // The fetch passes the limit; Show more raises it and refetches.
  assert.match(src, /api\.get\('\/investor\/reporting\/entities', \{ params: \{ limit: entitiesLimit \}/);
  assert.match(src, /const \[entitiesLimit, setEntitiesLimit\] = useState\(50\)/);
  assert.match(src, /setEntitiesLimit\(\(current\) => current \+ 50\)/);
  assert.match(src, /\[entitiesLimit\]\)/);
  // The total renders as "Showing X of N" only while more remain.
  assert.match(src, /investorDashboard\.entityReporting\.showing/);
  assert.match(src, /investorDashboard\.entityReporting\.showMore/);
  assert.match(src, /\(data\?\.total \?\? 0\) > entities\.length/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    const reporting = catalog.investorDashboard.entityReporting;
    assert.equal(typeof reporting.showing, 'string', `${lang} entityReporting.showing`);
    assert.equal(typeof reporting.showMore, 'string', `${lang} entityReporting.showMore`);
    assert.doesNotMatch(reporting.showing, /—/, `${lang} em dash`);
  }
});

test('G14 (721/722): the investor KPI surface carries a freshness stamp and a missing-data warning', async () => {
  const src = await read('src/pages/InvestorDashboardPage.jsx');
  // The stamp rides the KPI load and drives both renders.
  assert.match(src, /kpiFreshness/);
  assert.match(src, /setKpiFreshness\(k\.freshness \?\? null\)/);
  assert.match(src, /investorDashboard\.freshness\.current/);
  assert.match(src, /investorDashboard\.freshness\.partialTitle/);
  assert.match(src, /investorDashboard\.freshness\.partialCopy/);
  assert.match(src, /kpiFreshness\?\.state === 'partial'/);
  // The partial copy names the unavailable sources by localized label.
  assert.match(src, /investorDashboard\.freshness\.sources\.\$\{source\}/);
  // A current read names when the figures were computed.
  assert.match(src, /kpiFreshness\.computedAt/);
  const sources = ['users', 'helper_profiles', 'jobs', 'platform_ledger', 'subscriptions', 'payouts'];
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    const freshness = catalog.investorDashboard.freshness;
    for (const key of ['current', 'partialTitle', 'partialCopy']) {
      assert.equal(typeof freshness[key], 'string', `${lang} freshness.${key}`);
    }
    for (const source of sources) {
      assert.equal(typeof freshness.sources[source], 'string', `${lang} freshness.sources.${source}`);
    }
    assert.doesNotMatch(JSON.stringify(freshness), /—/, `${lang} em dash`);
  }
});

test('franchise pipeline rows localize every server status and never render a raw slug', async () => {
  const src = await read('src/pages/InvestorDashboardPage.jsx');
  // The status set is the server contract: APPLICATION_STATUSES in the
  // franchise territory lifecycle service (D-2314) is what the pipeline
  // endpoint can group by.
  const franchise = await read('../server/services/franchiseTerritoryLifecycle.js');
  const setMatch = franchise.match(/const APPLICATION_STATUSES = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(setMatch, 'APPLICATION_STATUSES set found');
  const statuses = [...setMatch[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(statuses.length > 0, 'server statuses parsed');
  for (const status of statuses) {
    assert.match(src, new RegExp(`investorDashboard\\.pipelineStatuses\\.${status}'`), status);
  }
  assert.match(src, /investorDashboard\.pipelineStatuses\.unknown'/);
  // No raw-slug fallback: an unmapped status takes the generic label.
  assert.doesNotMatch(src, /labelKey: status/);
  assert.doesNotMatch(src, /\|\| c\.labelKey/);
  assert.match(src, /labels\.unknown/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    const labels = catalog.investorDashboard.pipelineStatuses;
    assert.deepEqual(
      Object.keys(labels).sort(),
      [...statuses, 'unknown'].sort(),
      `${lang} pipelineStatuses keys`,
    );
    for (const [key, value] of Object.entries(labels)) {
      assert.equal(typeof value, 'string', `${lang} ${key}`);
      assert.ok(value.trim().length > 0, `${lang} ${key} non-empty`);
      assert.notEqual(value, key, `${lang} ${key} is not the raw slug`);
    }
    assert.doesNotMatch(JSON.stringify(labels), /—/, `${lang} em dash`);
  }
});

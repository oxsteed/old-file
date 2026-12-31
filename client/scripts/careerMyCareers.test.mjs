import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

// Slice E (D-1739): My Careers renders as a dashboard, not a bare tab
// shell. renderToString never runs effects, so every useLoad stays in its
// initial loading state: the page test proves structure (eight tabs, stat
// cards, ring, recommended section, rail, header actions), and the pure
// components are rendered standalone with props to prove their computed
// output (stat values, stepper, ring percent, preferences lines).
const API_NAMES = [
  'addProfileEntry', 'bookInterviewSlot', 'confirmMyInterview', 'createCareerAlert',
  'createCareerDispute', 'decideCareerOffer', 'declineCareerInvitation',
  'declineInterviewProposal', 'deleteCareerAlert', 'deleteCareerResume',
  'deleteProfileEntry', 'downloadResumePdf', 'getCareerAccessLog', 'getCareerEeo',
  'getCareerGrowth', 'getCareerPreferences', 'getCareerProfile', 'getCareerResumeUrl', 'downloadCareerResume',
  'getCareerTracker', 'getCareerWorkSummary', 'getJobsForYou', 'getMyCareerMessages', 'getMyInterviewProposals',
  'getMyOnboarding', 'getMyReferrals', 'getPendingCareerOfferCount', 'getScreenerDefaults', 'getStructuredProfile',
  'getTeamCareerMessages', 'importParsedResume', 'listCareerAlerts', 'listCareerFollows',
  'listMessageTemplates', 'listMyBackgroundChecks', 'listMyCareerApplications',
  'listMyCareerInvitations', 'muteCareerBusiness', 'myInterviewIcsUrl',
  'parseCareerResume', 'previewCareerProfile', 'reportMyCareerMessage',
  'reportTeamCareerMessage', 'requestInterviewReschedule', 'saveCareerEeo',
  'saveScreenerDefaults', 'sendMyCareerMessage', 'sendTeamCareerMessage',
  'setOnboardingPin', 'setSavedCareerJobStatus', 'unfollowCareerEmployer',
  'unmuteCareerBusiness', 'unsaveCareerJob', 'updateCareerAlert',
  'updateCareerPreferences', 'updateCareerProfile', 'updateProfileEntry',
  'uploadCareerResume', 'withdrawCareerApplication',
];

const TEXT = {
  'careers.my.stats.applicationsValue': '{{active}} Active, {{completed}} Completed',
  'careers.my.stats.invitationsValue': '{{pending}} Pending, {{archived}} Archived',
  'careers.my.stats.savedValue': '{{saved}} saved jobs, {{alerts}} job alerts',
  'careers.my.stats.historyValue': '{{count}} verified records',
  'careers.my.recommended.basedOn': 'Based on {{place}}',
};

const I18N_MOCK = `export const useTranslation = () => ({
  t: (key, vars) => {
    let out = (${JSON.stringify(TEXT)})[key] ?? String(key);
    for (const [k, v] of Object.entries(vars || {})) out = out.replaceAll('{{' + k + '}}', String(v));
    return out;
  },
  i18n: { language: 'en', exists: () => true },
});
export const initReactI18next = { type: '3rdParty', init: () => {} };`;

const API_MOCK = API_NAMES.map((n) => `export const ${n} = () => Promise.resolve(${n === 'getPendingCareerOfferCount' ? '0' : 'null'});`).join('\n');

async function renderModule(entry, label) {
  const mocks = {
    'react-i18next': I18N_MOCK,
    '../components/PageShell': `export default ({ children }) => <main>{children}</main>;`,
    '../components/PageMeta': `export default () => null;`,
    // Server rendering cannot subscribe to a mounted authenticated socket.
    '../hooks/useLiveRefresh': `export default () => {};`,
    'react-hot-toast': `export default { success: () => {}, error: () => {} };`,
    // The page is behind ProtectedRoute, so a user always exists; the
    // banner needs it to decide whether to fetch the work summary.
    '../context/AuthContext': `import { createContext } from 'react'; export const AuthContext = createContext(null); export const useAuth = () => ({ user: { id: 'u1' } });`,
  };
  const result = await build({
    stdin: {
      contents: `import React from 'react';
        import { renderToString } from 'react-dom/server';
        import { MemoryRouter } from 'react-router-dom';
        ${entry}
        export const render = (props) => renderToString(
          <MemoryRouter initialEntries={['/careers/me']}><Page {...props} /></MemoryRouter>
        );
        export const renderAt = (url, props) => renderToString(
          <MemoryRouter initialEntries={[url]}><Page {...props} /></MemoryRouter>
        );`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)),
      loader: 'jsx',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react-dom/*'],
    loader: { '.css': 'empty' },
    define: { 'import.meta.env': '{}' },
    plugins: [{ name: `${label}-render-dependencies`, setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, ({ path }) => {
        if (mocks[path]) return { path, namespace: `${label}-test` };
        if (/api\/careers$/.test(path)) return { path: 'api-careers', namespace: `${label}-test` };
        return undefined;
      });
      plugin.onLoad({ filter: /.*/, namespace: `${label}-test` }, ({ path }) => ({
        contents: path === 'api-careers' ? API_MOCK : mocks[path], loader: 'jsx',
      }));
    }}],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    createRequire(import.meta.url), module, module.exports);
  return module.exports;
}

const pageEntry = `import MyCareerApplicationsPage from './src/pages/MyCareerApplicationsPage.jsx';
  const Page = MyCareerApplicationsPage;`;
const statsEntry = `import MyCareersStats from './src/components/careers/worker/MyCareersStats.jsx';
  const Page = MyCareersStats;`;
const strengthEntry = `import ProfileStrength from './src/components/careers/worker/ProfileStrength.jsx';
  const Page = ProfileStrength;`;
const recommendedEntry = `import RecommendedRoles from './src/components/careers/worker/RecommendedRoles.jsx';
  const Page = RecommendedRoles;`;
const heroEntry = `import DashboardEmptyState from './src/components/careers/worker/DashboardEmptyState.jsx';
  const Page = (props) => <DashboardEmptyState {...props}><button type="button">child-action</button></DashboardEmptyState>;`;
const prefsEntry = `import JobSearchPreferences from './src/components/careers/worker/JobSearchPreferences.jsx';
  const Page = JobSearchPreferences;`;

let page;
test('My Careers has eight tabs: saved is new, tracker and settings are gone', async () => {
  page = await renderModule(pageEntry, 'my-careers');
  const html = page.render();
  for (const tab of ['applications', 'saved', 'invitations', 'jobs', 'profile', 'resume', 'alerts', 'privacy']) {
    assert.ok(html.includes(`careers.my.tabs.${tab}`), `missing tab ${tab}`);
  }
  assert.doesNotMatch(html, /careers\.my\.tabs\.tracker/);
  assert.doesNotMatch(html, /careers\.my\.tabs\.settings/);
  assert.equal((html.match(/role="tab"/g) || []).length, 8, 'expected 8 tab buttons');
});

test('My Careers header has Browse Open Roles and Upload Résumé, and the stat cards row', async () => {
  const html = page.render();
  assert.match(html, /careers\.browseRoles/);
  assert.match(html, /careers\.my\.uploadResume/);
  for (const key of ['stats.applications', 'stats.invitations', 'stats.saved', 'stats.history']) {
    assert.ok(html.includes(`careers.my.${key}`), `missing stat card ${key}`);
  }
  assert.match(html, /class="ox-careers-stats"/);
  assert.doesNotMatch(html, /ox-careers-stepper/, "no stage progression while application read is pending");
});

test('My Careers pending dashboard does not invent profile strength; shows recommendations and rail', async () => {
  const html = page.render();
  assert.doesNotMatch(html, /ox-careers-ring-progress|aria-label="0%"/);
  assert.match(html, /careers\.common\.loading/);
  assert.match(html, /careers\.my\.recommended\.title/);
  assert.match(html, /careers\.my\.resources\.title/);
  assert.match(html, /class="ox-careers-dashboard"/);
  assert.match(html, /class="ox-careers-dashboard-rail"/);
});

test('Saved tab mounts the saved-jobs tab and alerts tab merges alerts with settings', async () => {
  const savedHtml = page.renderAt('/careers/me?tab=saved');
  assert.match(savedHtml, /careers\.my\.tabs\.saved/);
  const alertsHtml = page.renderAt('/careers/me?tab=alerts');
  assert.match(alertsHtml, /careers\.mk\.alerts\.title/);
  // The old tracker tab no longer exists anywhere on the page.
  const src = await readFile(
    fileURLToPath(new URL('../src/pages/MyCareerApplicationsPage.jsx', import.meta.url)), 'utf8');
  assert.doesNotMatch(src, /TrackerTab/);
  assert.doesNotMatch(src, /tab === 'tracker'/);
  const savedSrc = await readFile(
    fileURLToPath(new URL('../src/components/careers/worker/SavedJobsTab.jsx', import.meta.url)), 'utf8');
  assert.match(savedSrc, /getCareerTracker/);
  assert.match(savedSrc, /DashboardEmptyState/);
});

test('Stat cards compute values from real data, with the stepper following the highest stage', async () => {
  const stats = await renderModule(statsEntry, 'my-careers-stats');
  const html = stats.render({
    apps: [
      { id: 1, stage: 'received', offers: [] },
      { id: 2, stage: 'interview', offers: [{ status: 'pending' }] },
      { id: 3, stage: 'hired', offers: [] },
    ],
    invitations: [
      { id: 1, status: 'sent', expires_at: '2999-01-01T00:00:00Z' },
      { id: 2, status: 'declined', expires_at: '2999-01-01T00:00:00Z' },
    ],
    tracker: { saved: [{ opening_id: 1 }, { opening_id: 2 }, { opening_id: 3 }] },
    alerts: [{ id: 1 }, { id: 2 }],
    facts: [{ fact_type: 'completed_jobs' }, { fact_type: 'tenure' }],
  });
  assert.match(html, /2 Active, 1 Completed/);
  assert.match(html, /1 Pending, 1 Archived/);
  assert.match(html, /3 saved jobs, 2 job alerts/);
  assert.match(html, /2 verified records/);
  assert.equal((html.match(/ox-careers-step reached/g) || []).length, 4, 'hired lights all four steps');
  const early = stats.render({
    apps: [{ id: 1, stage: 'received', offers: [] }],
    invitations: [], tracker: { saved: [] }, alerts: [], facts: [],
  });
  assert.equal((early.match(/ox-careers-step reached/g) || []).length, 1, 'received lights only Applied');
});

test('Profile strength ring shows the computed percent, not a hardcoded value', async () => {
  const strength = await renderModule(strengthEntry, 'my-careers-strength');
  const html = strength.render({
    profile: { skill_codes: ['cooking'], has_resume: false, min_pay_cents: null },
    facts: [{ fact_type: 'id_verified' }, { fact_type: 'tenure' }],
    onCompleteProfile: () => {},
  });
  assert.match(html, /aria-label="60%"/);
  assert.match(html, /careers\.my\.strength\.identity/);
  assert.match(html, /careers\.my\.strength\.salary/);
});

test('Recommended roles render openings from the jobs-for-you data', async () => {
  const recommended = await renderModule(recommendedEntry, 'my-careers-recommended');
  const html = recommended.render({
    jobs: {
      data: {
        openings: [{
          id: 7, title: 'Line Cook', employer_name: 'OxSteed', compensation_min: 15,
          compensation_max: 19, currency_code: 'USD', compensation_period: 'hourly',
        }],
      },
      loading: false, error: null, reload: () => {},
    },
    placeName: 'Springfield',
    onEditProfile: () => {},
  });
  assert.match(html, /Line Cook/);
  assert.match(html, /href="\/careers\/7"/);
  assert.match(html, /Based on Springfield/);
});

test('Empty-state hero has the illustrated shape, Browse Open Roles, and its child action', async () => {
  const hero = await renderModule(heroEntry, 'my-careers-hero');
  const html = hero.render({ title: 'Nothing yet', body: 'Try something.' });
  assert.match(html, /ox-careers-hero/);
  assert.match(html, /<svg/);
  assert.match(html, /Nothing yet/);
  assert.match(html, /href="\/careers"/);
  assert.match(html, /child-action/);
});

test('Job search preferences read the profile: place, roles, and open-to-work status', async () => {
  const prefs = await renderModule(prefsEntry, 'my-careers-prefs');
  const html = prefs.render({
    profile: {
      place_name: 'Springfield', desired_roles: ['Cook'], desired_employment: ['full_time'], open_to_work: true,
    },
    onEdit: () => {},
  });
  assert.match(html, /Springfield/);
  assert.match(html, /Cook/);
  assert.match(html, /careers\.profile\.openToWork/);
  assert.match(html, /careers\.my\.prefs\.edit/);
});

test('Slice E dashboard CSS exists: stats, stepper, ring, dashboard grid, hero', async () => {
  const css = await readFile(
    fileURLToPath(new URL('../src/styles/CareerSystem.css', import.meta.url)), 'utf8');
  for (const rule of ['.ox-careers-stats', '.ox-careers-stepper', '.ox-careers-ring-progress',
    '.ox-careers-dashboard {', '.ox-careers-hero', '.ox-careers-check-list']) {
    assert.ok(css.includes(rule), `missing CSS ${rule}`);
  }
  assert.match(css, /\.ox-careers-dashboard \{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) 20rem/s);
  assert.match(css, /@media \(max-width: 860px\) \{ \.ox-careers-dashboard \{ grid-template-columns: 1fr;/);
});

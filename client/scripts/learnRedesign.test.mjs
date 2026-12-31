import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const catalog = (lang) => JSON.parse(read(`src/locales/${lang}.json`));
const LANGUAGES = ['en', 'es', 'fr', 'ht', 'ar'];

const NEW_PAGE_KEYS = [
  'progressTitle', 'progressHint', 'upNext',
  'incomeCardTitle', 'incomeCardHint', 'incomeCardCta',
  'shareCardTitle', 'shareCardHint',
  'myLearning', 'myLearningSubtitle', 'startHereSubtitle',
  'needHelpTitle', 'needHelpText', 'continueLabel',
];

const WORKSPACE_TABS = [
  ['start', 'learn.startLearning.title'],
  ['training', 'learn.completeTraining.title'],
  ['mentoring', 'learn.getMentoring.title'],
  ['assess', 'learn.assessSkills.title'],
  ['record', 'learn.recordExperience.title'],
  ['opps', 'learn.findOpportunities.title'],
  ['growth', 'learn.planGrowth.title'],
  ['transition', 'learn.transitionToWork.title'],
  ['cohorts', 'learn.runCohorts.title'],
  ['close', 'learn.closeAccess.title'],
];

async function renderWithUser(user) {
  const mocks = {
    'react-i18next': `export const useTranslation = () => ({ t: (key) => key });`,
    '../context/AuthContext': `export const useAuth = () => ({ user: ${user ? "{ id: 'u1' }" : 'null'} });`,
    '../context/LanguageContext': `export const useLanguage = () => ({ preferredLanguage: 'en', setPreferredLanguage: () => {}, availableLanguages: [{ code: 'en', nativeName: 'English' }, { code: 'es', nativeName: 'Español' }, { code: 'fr', nativeName: 'Français' }, { code: 'ht', nativeName: 'Kreyòl ayisyen' }, { code: 'ar', nativeName: 'العربية' }] });`,
    '../hooks/useRecommendations': `export default () => ({ refresh: () => {} });`,
    '../components/PageShell': `export default ({ children }) => <main>{children}</main>;`,
    '../components/PageMeta': `export default () => null;`,
    '../api/axios': `export default {};`,
    '../api/marketplaceApi': `export const marketplaceApi = {};`,
    // WritingAssistant (mounted on the Learn handoff cover letter) deps.
    '../../context/AuthContext': `export const useAuth = () => ({ user: ${user ? "{ id: 'u1' }" : 'null'} });`,
    '../../api/axios': `export default { get: async () => ({ data: null }), post: async () => ({ data: {} }), put: async () => ({ data: {} }) };`,
    '../../hooks/useCapabilities': `export const useCapabilities = () => ({ isAvailable: () => false });`,
  };
  const result = await build({
    stdin: {
      contents: `import React from 'react';
        import { renderToString } from 'react-dom/server';
        import { MemoryRouter } from 'react-router-dom';
        import LearnModePage from './src/pages/LearnModePage.jsx';
        export const render = (entry, published = [{ id: "fix-leaky-faucet", title:"Fix a Leaky Faucet" }]) => renderToString(
          <MemoryRouter initialEntries={[entry]}><LearnModePage initialPublishedCatalog={published} /></MemoryRouter>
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
    plugins: [{ name: 'learn-redesign-dependencies', setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, ({ path }) => mocks[path]
        ? { path, namespace: 'learn-redesign-test' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'learn-redesign-test' }, ({ path }) => ({
        contents: mocks[path], loader: 'jsx',
      }));
    }}],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    createRequire(import.meta.url), module, module.exports);
  return module.exports.render;
}

test('learn redesign renders the two-column layout with sidebar for guests', async () => {
  const render = await renderWithUser(null);
  const html = render('/learn');
  for (const cls of ['lrn-layout', 'lrn-main', 'lrn-sidebar', 'lrn-progress-card',
    'lrn-featured-row', 'lrn-cat-btn', 'lrn-ladder']) {
    assert.match(html, new RegExp(cls), `guest render missing ${cls}`);
  }
  assert.match(html, /learn\.page\.progressTitle/);
  assert.match(html, /learn\.page\.hero\.guest\.cta/);
  assert.match(html, /Browse guides|learn\.page\.hero\.guest\.cta/);
  // The workspace is signed-in only.
  assert.doesNotMatch(html, /lrn-workspace/);
  assert.doesNotMatch(html, /Ask AI/);
});

test('start here featured cards size to content with a full-width thumb (item 18)', () => {
  const css = read('src/pages/LearnModePage.css');
  const rule = (selector) => {
    const match = css.match(new RegExp(selector.replace(/[.]/g, '\\.') + '\\s*\\{([^}]*)\\}'));
    assert.ok(match, `missing CSS rule ${selector}`);
    return match[1];
  };
  // Row must not stretch cards to the tallest card.
  assert.match(rule('.lrn-featured-row'), /align-items:\s*start/);
  assert.match(rule('.lrn-programs-grid'), /align-items:\s*start/);
  // Card children stretch so the thumb band spans the card.
  assert.match(rule('.lrn-featured-row .lrn-featured-card'), /align-items:\s*stretch/);
  assert.match(rule('.lrn-featured-thumb'), /width:\s*100%/);
  // Text is not pinned to the bottom of empty space.
  assert.match(rule('.lrn-featured-row .lrn-featured-name'), /flex:\s*none/);
  assert.match(rule('.lrn-featured-row .lrn-featured-meta'), /margin-top:\s*0/);
  assert.doesNotMatch(rule('.lrn-featured-body'), /flex:\s*1/);
});

test('learn redesign renders all ten workspace tabs for a signed-in learner', async () => {
  const render = await renderWithUser(true);
  const html = render('/learn');
  assert.match(html, /lrn-workspace/);
  assert.match(html, /lrn-work-tabs/);
  for (const [, titleKey] of WORKSPACE_TABS) {
    assert.match(html, new RegExp(titleKey.replace(/\./g, '\\.')),
      `workspace tab missing: ${titleKey}`);
  }
  // Default tab is Start learning; its full section renders.
  assert.match(html, /learn\.startLearning\.title/);
  assert.match(html, /learn\.startLearning\.goalLabel/);
  // The other nine panels render only when their tab is selected.
  assert.doesNotMatch(html, /learn\.completeTraining\.practiceSubmit/);
});

test('learn redesign guide detail has the Find a Helper card and no Ask AI control', async () => {
  const render = await renderWithUser(null);
  const html = render('/learn?guide=fix-leaky-faucet');
  assert.match(html, /lrn-need-help/);
  assert.match(html, /learn\.page\.needHelpTitle/);
  assert.match(html, /learn\.page\.needHelpText/);
  assert.match(html, /learn\.page\.findHelper/);
  assert.doesNotMatch(html, /Ask AI/);
  assert.doesNotMatch(html, /learn\.page\.askAi/);
  assert.doesNotMatch(html, /learn\.page\.aiDisclaimer/);
});

test('learn redesign carries the full section content into each tab panel', () => {
  const source = read('src/pages/LearnModePage.jsx');
  for (const [tab] of WORKSPACE_TABS) {
    assert.match(source, new RegExp(`workspaceTab === '${tab}' && \\(`),
      `missing tab gate for ${tab}`);
  }
  // Every section's distinctive content sits behind its tab gate.
  for (const key of [
    'learn.startLearning.baselineTitle',
    'learn.completeTraining.title',
    'learn.getMentoring.title',
    'learn.assessSkills.title',
    'learn.recordExperience.title',
    'learn.findOpportunities.title',
    'learn.planGrowth.title',
    'learn.transitionToWork.title',
    'learn.runCohorts.title',
    'learn.closeAccess.title',
  ]) {
    assert.match(source, new RegExp(key.replace(/\./g, '\\.')), `missing ${key}`);
  }
  // No Ask AI wiring anywhere in the page source.
  assert.doesNotMatch(source, /lrn-ask-ai-btn/);
  assert.doesNotMatch(source, /lrn-still-help/);
  assert.doesNotMatch(source, /learn\.page\.stillNeedHelp/);
  assert.doesNotMatch(source, /learn\.page\.askAiTitle/);
  assert.doesNotMatch(source, /learn\.page\.askAiPrefill/);
  assert.doesNotMatch(source, /learn\.page\.aiDisclaimer/);
  assert.doesNotMatch(source, /handleAskAI/);
  // The replacement card uses its own keys and classes.
  assert.match(source, /learn\.page\.needHelpTitle/);
  assert.match(source, /learn\.page\.needHelpText/);
  assert.match(source, /lrn-need-help/);
});

test('learn redesign strings exist in every shipped locale with matching placeholders', () => {
  const placeholders = (value) => [...value.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
  for (const lang of LANGUAGES) {
    const page = catalog(lang).learn?.page ?? {};
    assert.equal(page.hero?.guest?.cta, catalog(lang).learn.page.hero.guest.cta,
      `${lang}: hero.guest.cta missing`);
    assert.ok(typeof page.hero.guest.cta === 'string' && page.hero.guest.cta.trim().length > 0);
    for (const key of NEW_PAGE_KEYS) {
      assert.equal(typeof page[key], 'string', `${lang}: learn.page.${key} missing`);
      assert.ok(page[key].trim().length > 0, `${lang}: learn.page.${key} is empty`);
      assert.deepEqual(placeholders(page[key]), placeholders(catalog('en').learn.page[key]),
        `${lang}: learn.page.${key} placeholders differ from en`);
      assert.ok(!page[key].includes('—'), `${lang}: learn.page.${key} contains an em dash`);
    }
  }
  assert.equal(catalog('en').learn.page.hero.guest.cta, 'Browse guides');
  assert.equal(catalog('en').learn.page.needHelpText, 'Hand the job to a local Helper.');
  assert.equal(catalog('en').learn.page.upNext, 'Up next: {{title}}');
});

test('learn redesign decisions D-1197 to D-1200 are recorded', () => {
  const decisions = fs.readFileSync(path.join(root, '..', 'persona-roadmap-decisions.md'), 'utf8');
  assert.match(decisions, /D-1197\. Learn redesign ships with no Ask AI/);
  assert.match(decisions, /D-1198\. Learn redesign Up next row/);
  assert.match(decisions, /D-1199\. Learn redesign featured subtitle/);
  assert.match(decisions, /D-1200\. Learn redesign workspace gating/);
});

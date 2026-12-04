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

const NEW_KEYS = [
  'perItemSaveLabel',
  'perItemSaveServices',
  'perItemSaveSkills',
  'perItemSaveFaqs',
  'perItemSavePolicies',
  'perItemSavePhotos',
  'perItemSaveMedia',
  'endorsementsNote',
];

const PER_ITEM_SAVE_SECTIONS = ['services', 'skills', 'faqs', 'policies', 'gallery', 'media'];

test('helper profile edit redesign keeps the three grouped nav groups', () => {
  const src = read('src/components/EditProfileTab.jsx');
  for (const groupKey of ['groupYourProfile', 'groupWhatYouOffer', 'groupTrustDetails']) {
    assert.match(src, new RegExp(`profileStudio\\.${groupKey}`), `missing nav group ${groupKey}`);
  }
  // All 11 sections, same order as the mockup, each carrying its group.
  const sections = src.slice(src.indexOf('const SECTIONS = useMemo'), src.indexOf(']);', src.indexOf('const SECTIONS = useMemo')));
  const ids = [...sections.matchAll(/id: '(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(ids, [
    'cover', 'basics', 'qualifications', 'hours', 'services', 'skills',
    'faqs', 'policies', 'gallery', 'media', 'visibility',
  ]);
  assert.match(sections, /group: t\('profileStudio\.groupYourProfile'\)/);
  assert.match(sections, /group: t\('profileStudio\.groupWhatYouOffer'\)/);
  assert.match(sections, /group: t\('profileStudio\.groupTrustDetails'\)/);
  // Services and Skills keep their count badges.
  assert.match(sections, /id: 'services'[\s\S]*?count: services\.length/);
  assert.match(sections, /id: 'skills'[\s\S]*?count: skills\.length/);
});

test('helper profile edit redesign states per-item save on all six auto-save sections', () => {
  const tab = read('src/components/EditProfileTab.jsx');
  // The callout component renders the shared label plus the section's key.
  assert.match(tab, /function PerItemSaveCallout/);
  assert.match(tab, /perItemSaveKeyForSection\(section\)/);
  assert.match(tab, /t\('profileStudio\.perItemSaveLabel'\)/);
  assert.match(tab, /\{t\(key\)\}/);
  assert.match(tab, /role="note"/);
  // The callout sits at the top of each of the five in-tab sections.
  for (const section of ['services', 'skills', 'faqs', 'policies', 'gallery']) {
    const body = tab.slice(
      tab.indexOf(`} else if (section === '${section}')`),
      tab.indexOf(`} else if (section === '${section}')`) + 600,
    );
    assert.match(body, new RegExp(`<PerItemSaveCallout section="${section}" />`),
      `missing per-item save callout in ${section}`);
  }
  // Services keeps the mockup's exact pattern: callout first, then the list.
  const services = tab.slice(
    tab.indexOf("} else if (section === 'services')"),
    tab.indexOf("} else if (section === 'skills')"),
  );
  assert.ok(
    services.indexOf('<PerItemSaveCallout section="services" />')
      < services.indexOf("t('helperDashboard.noServices')"),
    'services callout is not at the top of the panel',
  );
  // Media lives in its own component and resolves its key through the map.
  const media = read('src/components/profileStudio/ProfileMediaSection.jsx');
  assert.match(media, /perItemSaveKeyForSection\('media'\)/);
  assert.match(media, /t\('profileStudio\.perItemSaveLabel'\)/);
  assert.match(media, /role="note"/);
  assert.ok(
    media.indexOf('perItemSaveLabel') < media.indexOf('business-media-composer'),
    'media callout is not above the composer',
  );
  // The map itself covers exactly the six sections (model tests pin the keys).
  for (const section of PER_ITEM_SAVE_SECTIONS) {
    assert.match(read('src/utils/profileStudio.js'), new RegExp(`${section}: 'profileStudio\\.perItemSave`));
  }
});

async function renderSkillChips(skills) {
  const mocks = {
    'react-i18next': `export const useTranslation = () => ({ t: (key) => key === 'helperDashboard.skillYearsUnit' ? 'yrs' : key });`,
  };
  const result = await build({
    stdin: {
      contents: `import React from 'react';
        import { renderToString } from 'react-dom/server';
        import SkillChipList from './src/components/profileStudio/SkillChipList.jsx';
        export const render = (skills) => renderToString(<SkillChipList skills={skills} onRemove={() => {}} />);`,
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
    plugins: [{ name: 'skill-chips-test', setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, ({ path }) => mocks[path]
        ? { path, namespace: 'skill-chips-test' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'skill-chips-test' }, ({ path }) => ({
        contents: mocks[path], loader: 'jsx',
      }));
    }}],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    createRequire(import.meta.url), module, module.exports);
  return module.exports.render(skills);
}

test('helper profile edit redesign renders skills as chips with no endorsement count', async () => {
  const html = await renderSkillChips([
    { id: 1, skill_name: 'Plumbing', category_name: 'Plumbing', years_exp: 8, endorsement_count: 34 },
    { id: 2, skill_name: 'Drain cleaning', category_name: 'Plumbing', years_exp: null },
  ]);
  // Chip shape from the mockup: name, years, remove control.
  assert.match(html, /Plumbing · 8 yrs/);
  assert.match(html, /Drain cleaning/);
  assert.doesNotMatch(html, /Drain cleaning ·/);
  assert.match(html, /×/);
  assert.match(html, /helperDashboard\.delete/);
  // No endorsement count is ever rendered, even when the row carries one (D-1212).
  assert.doesNotMatch(html, /★/);
  assert.doesNotMatch(html, /34/);
  assert.doesNotMatch(html, /endorse/i);
  // Category survives as hover context, not as chip text.
  assert.match(html, /title="Plumbing"/);

  assert.equal(await renderSkillChips([]), '');
  assert.equal(await renderSkillChips(null), '');
});

test('helper profile edit redesign keeps the skill add form and delete-with-undo', () => {
  const tab = read('src/components/EditProfileTab.jsx');
  const skills = tab.slice(
    tab.indexOf("} else if (section === 'skills')"),
    tab.indexOf("} else if (section === 'faqs')"),
  );
  // Category select + skill name + years field, unchanged.
  assert.match(skills, /helperDashboard\.skillCategory/);
  assert.match(skills, /helperDashboard\.skillName/);
  assert.match(skills, /helperDashboard\.skillYears/);
  assert.match(skills, /onSubmit=\{addSkill\}/);
  assert.match(skills, /<SkillChipList skills=\{skills\} onRemove=\{deleteSkill\} \/>/);
  // The endorsement note from the mockup sits under the chips.
  assert.match(skills, /profileStudio\.endorsementsNote/);
  // deleteSkill still schedules the undo toast instead of confirming.
  assert.match(tab, /key: `helper-skill-\$\{id\}`/);
  assert.match(tab, /onFinalize: \(\) => api\.delete\(`\/helper-profile\/skills\/\$\{id\}`\)/);
});

test('helper profile edit redesign route /helper/profile/edit is registered', () => {
  const app = read('src/App.jsx');
  assert.match(app, /<Route path="\/helper\/profile\/edit"/);
  assert.match(app, /<HelperProfileEditPage \/>/);
  const page = read('src/pages/helper/HelperProfileEditPage.jsx');
  assert.match(page, /<EditProfileTab \/>/);
  // Growth analytics: the route is in both registries beside /helper/payouts.
  for (const file of ['src/growth/routes.json', '../server/growth/events/routes.json']) {
    const routes = JSON.parse(read(file));
    assert.ok(routes.includes('/helper/profile/edit'), `${file} missing /helper/profile/edit`);
    assert.ok(routes.indexOf('/helper/profile/edit') > routes.indexOf('/helper/payouts'),
      `${file}: /helper/profile/edit is not beside /helper/payouts`);
  }
  // Growth --write annotated the new chip remove button in both registries.
  for (const file of ['src/growth/elementKeys.json', '../server/growth/events/elementKeys.json']) {
    const keys = JSON.parse(read(file));
    assert.ok(keys.includes('ui.500dbb0b94.1'), `${file} missing the skill chip remove key`);
  }
});

test('helper profile edit redesign gallery and media match the mockup', () => {
  const tab = read('src/components/EditProfileTab.jsx');
  const gallery = tab.slice(
    tab.indexOf("} else if (section === 'gallery')"),
    tab.indexOf("} else if (section === 'visibility')"),
  );
  // Tiles with caption + remove, add by URL and caption.
  assert.match(gallery, /grid-cols-2 sm:grid-cols-3/);
  assert.match(gallery, /g\.caption/);
  assert.match(gallery, /deleteImage\(g\.id\)/);
  assert.match(gallery, /helperDashboard\.imageUrl/);
  assert.match(gallery, /helperDashboard\.captionLabel/);
  assert.match(gallery, /onSubmit=\{addImage\}/);
  // Gallery delete keeps the 5s undo toast; save semantics unchanged.
  assert.match(tab, /key: `helper-photo-\$\{id\}`/);

  const media = read('src/components/profileStudio/ProfileMediaSection.jsx');
  // Composer + own posts list, unchanged save semantics.
  assert.match(media, /profileMedia\.composePlaceholder/);
  assert.match(media, /api\.post\('\/media\/posts'/);
  assert.match(media, /<MediaPostCard key=\{post\.id\} post=\{post\} onUpdate=\{load\} \/>/);
  assert.match(media, /profileMedia\.empty/);
});

test('helper profile edit redesign strings exist in every shipped locale with matching placeholders', () => {
  const placeholders = (value) => [...value.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
  for (const lang of LANGUAGES) {
    const studio = catalog(lang).profileStudio ?? {};
    for (const key of NEW_KEYS) {
      assert.equal(typeof studio[key], 'string', `${lang}: profileStudio.${key} missing`);
      assert.ok(studio[key].trim().length > 0, `${lang}: profileStudio.${key} is empty`);
      assert.ok(!studio[key].includes('—'), `${lang}: profileStudio.${key} contains an em dash`);
      assert.deepEqual(placeholders(studio[key]), placeholders(catalog('en').profileStudio[key]),
        `${lang}: profileStudio.${key} placeholders differ from en`);
    }
  }
  assert.equal(catalog('en').profileStudio.perItemSaveLabel, 'Per-item save:');
  assert.equal(
    catalog('en').profileStudio.perItemSaveServices,
    'adding, editing, or removing a service saves it right away. No need to use the Save bar below.',
  );
  assert.equal(
    catalog('en').profileStudio.endorsementsNote,
    'Endorsements come from completed jobs only, one per customer per skill. You cannot add them yourself.',
  );
});

test('helper profile edit redesign decisions D-1212 to D-1214 are recorded', () => {
  const decisions = fs.readFileSync(path.join(root, '..', 'persona-roadmap-decisions.md'), 'utf8');
  assert.match(decisions, /D-1212\. Helper profile edit skills chips carry no endorsement count/);
  assert.match(decisions, /D-1213\. Helper profile edit per-item save callout on the six CRUD sections/);
  assert.match(decisions, /D-1214\. Helper profile edit route registered for growth analytics/);
});

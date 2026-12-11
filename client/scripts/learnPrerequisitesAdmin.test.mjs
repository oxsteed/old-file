import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const catalog = (lang) => JSON.parse(read(`src/locales/${lang}.json`));
const LANGUAGES = ['en', 'es', 'fr', 'ht', 'ar'];

const source = read('src/admin/pages/LearnMentorsAdmin.jsx');

// G16-A5 (804): the prerequisites editor lives on the Learn guides
// admin surface (LearnMentorsAdmin, next to the guide translations).
// It lists, adds, and removes prerequisite relations between guides
// through the admin prerequisites API; the server refuses a cycle
// (409 prerequisite_cycle) and the editor shows that refusal.
test('prerequisites editor lists, adds, and removes relations through the admin API', () => {
  assert.match(source, /adminApi\.get\(`\/learn\/admin\/guides\/\$\{guideId\}\/prerequisites`\)/);
  assert.match(source, /adminApi\.post\(`\/learn\/admin\/guides\/\$\{prereqGuide\}\/prerequisites`, \{\n\s+prerequisite_guide_id: prereqAdd,\n\s+\}\)/);
  assert.match(source, /adminApi\.delete\(`\/learn\/admin\/guides\/\$\{prereqGuide\}\/prerequisites\/\$\{prerequisiteId\}`\)/);
  assert.match(source, /loadPrerequisites\(prereqGuide\)/);
  assert.match(source, /prereqList\.map\(\(p\) =>/);
  assert.match(source, /handlePrereqDelete\(p\.id\)/);
});

test('prerequisites editor never offers the guide itself or a relation that already exists', () => {
  assert.match(source, /g\.id !== prereqGuide && !prereqList\.some\(\(p\) => p\.id === g\.id\)/);
});

test('prerequisites editor surfaces the server refusal text instead of swallowing it', () => {
  assert.match(source, /setPrereqError\(err\?\.response\?\.data\?\.error \|\| t\('adminLearnMentors\.prerequisitesError'\)\)/);
  assert.match(source, /role="alert"/);
});

test('prerequisites editor strings exist in all five locales with no em dashes', () => {
  const keys = [
    'prerequisitesTitle', 'prerequisitesDesc', 'prerequisitesGuideLabel',
    'prerequisitesGuidePlaceholder', 'prerequisitesEmpty', 'prerequisitesAddLabel',
    'prerequisitesAddPlaceholder', 'prerequisitesAdd', 'prerequisitesError',
    'prerequisitesHint',
  ];
  for (const lang of LANGUAGES) {
    const ns = catalog(lang).adminLearnMentors;
    for (const key of keys) {
      assert.equal(typeof ns[key], 'string', `${lang} adminLearnMentors.${key}`);
      assert.ok(ns[key].length > 0, `${lang} adminLearnMentors.${key} is empty`);
      assert.doesNotMatch(ns[key], /—/, `${lang} adminLearnMentors.${key} has an em dash`);
    }
  }
  for (const key of keys) {
    assert.match(source, new RegExp(`adminLearnMentors\\.${key}`));
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(p)=>fs.readFileSync(new URL(p,import.meta.url),'utf8');
// D-3211 homepage: consumer comfortable, wide, one primary, compact skills.
test('homepage spacing, primary, lanes, deletions, five locales', () => {
  const css=read('../src/styles/HomePage.css');
  assert.match(css,/\.hp-container \{ max-width: 1280px/);
  assert.match(css,/\.hp-section \{ padding: 3rem 0; \}/);
  assert.match(css,/minmax\(118px, 1fr\)/);
  assert.doesNotMatch(css,/hp-btn-food/);
  const hero=read('../src/components/Hero.jsx');
  assert.equal((hero.match(/hp-btn-primary/g)||[]).length,1);
  assert.match(hero,/hero\.orderFood/);
  assert.doesNotMatch(hero,/browseHelpers|myWork/);
  const home=read('../src/pages/HomePage.jsx');
  assert.match(home,/ox-density-consumer/);
  assert.match(home,/user \? <RecentlyViewedStrip/);
  assert.match(home,/homePage\.popularSearches/);
  assert.match(home,/homePage\.lanes\.foodTitle/);
  assert.match(home,/homePage\.how\.title/);
  assert.match(home,/slice\(0, 10\)/);
  assert.doesNotMatch(home,/postJobInstead/);
  assert.doesNotMatch(home,/SupportWidget/);
  for (const lang of ['en','es','fr','ht','ar']) {
    const c=JSON.parse(read(`../src/locales/${lang}.json`));
    assert.ok(c.homePage.popularSearches && c.homePage.lanes.directCta && c.homePage.how.step3Desc, lang);
  }
});

// D-3217 homepage live parity.
test('live truth, smaller skills, chips recently', () => {
  const live = fs.readFileSync(new URL('../src/components/LiveHelpersHeroCard.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(live, /rating \|\| 4\.5/);
  assert.doesNotMatch(live, /displayName\.split/);
  const css = fs.readFileSync(new URL('../src/styles/HomePage.css', import.meta.url), 'utf8');
  assert.match(css, /minmax\(118px/);
});

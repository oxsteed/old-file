import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(p)=>fs.readFileSync(new URL(p,import.meta.url),'utf8');
// D-3211 homepage: consumer comfortable, wide, one primary, compact skills.
test('homepage spacing, primary, lanes, deletions, five locales', () => {
  const css=read('../src/styles/HomePage.css');
  assert.match(css,/\.hp-container \{ max-width: 1180px/);
  assert.match(css,/\.hp-section \{ padding: 3rem 0; \}/);
  assert.match(css,/\.hp-cat-grid \{[^}]*repeat\(5, 1fr\)/);
  assert.doesNotMatch(css,/hp-btn-food/);
  const hero=read('../src/components/Hero.jsx');
  assert.equal((hero.match(/hp-btn-primary/g)||[]).length,1);
  assert.match(hero,/hero\.orderFood/);
  assert.match(hero,/hero\.browseHelpers/);
  assert.match(hero,/hero\.hungryInstead/);
  // The Order Food link must read as a link: the .hp-root anchor reset
  // (color: inherit, no underline) outranks .hp-text-link, so the food
  // line scopes its own brand color, weight, and underline above it.
  assert.match(css,/\.hp-hero-food-line \.hp-text-link \{[^}]*color: var\(--hp-primary\)[^}]*font-weight: 600[^}]*text-decoration: underline/);
  // Breakpoint rules must come after the base grid rule in the file:
  // same specificity means a later base rule silently wins at every
  // width (mobile rendered 5 squeezed columns, words breaking mid-word).
  const baseIdx = css.indexOf('.hp-cat-grid {');
  assert.ok(css.indexOf('@media (max-width: 900px) { .hp-cat-grid') > baseIdx, '900px grid breakpoint after base rule');
  assert.ok(css.indexOf('@media (max-width: 560px) { .hp-cat-grid') > baseIdx, '560px grid breakpoint after base rule');
  assert.doesNotMatch(hero,/myWork/);
  const home=read('../src/pages/HomePage.jsx');
  assert.match(home,/ox-density-consumer/);
  assert.match(home,/user \? <RecentlyViewedStrip/);
  assert.match(home,/homePage\.popularSearches/);
  assert.match(home,/homePage\.lanes\.foodEyebrow/);
  assert.match(home,/homePage\.how\.title/);
  assert.match(home,/slice\(0, 5\)/);
  assert.doesNotMatch(home,/hp-consulting-section/);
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
  assert.match(live, /slice\(0, 3\)/);
  assert.match(live, /liveHelpers\.noReviews/);
  assert.match(live, /liveHelpers\.reviewsCount/);
  assert.match(live, /location_lat/);
  const css = fs.readFileSync(new URL('../src/styles/HomePage.css', import.meta.url), 'utf8');
  assert.match(css, /repeat\(5, 1fr\)/);
});

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

// Slice D (D-1728): Interview Tips renders as cards, not a flat bullet list.
// The mock translator returns realistic copy for the strings the restructure
// parses (STAR "Label: rest") or displays verbatim (question headers,
// checklist), and the raw key everywhere else, so the test proves the
// structure and the split against real-shaped copy.
const TEXT = {
  'careers.mk.tips.sections.star.p1': 'Situation: where you were and what was happening.',
  'careers.mk.tips.sections.star.p2': 'Task: what you needed to do.',
  'careers.mk.tips.sections.star.p3': 'Action: what you did, step by step.',
  'careers.mk.tips.sections.star.p4': 'Result: what happened, with a number if you can.',
  'careers.mk.tips.sections.questions.q1': 'Tell me about yourself',
  'careers.mk.tips.sections.questions.q2': 'Why do you want to work here?',
  'careers.mk.tips.sections.questions.q3': 'When can you start, and which shifts can you work?',
  'careers.mk.tips.sections.questions.q4': 'Questions you can ask',
  'careers.mk.tips.checklist.title': 'Quick checklist',
  'careers.mk.tips.checklist.item1': 'ID and work authorization ready',
  'careers.mk.tips.checklist.item2': 'Quiet place with good signal',
  'careers.mk.tips.checklist.item3': 'Arrive ten minutes early',
  'careers.mk.tips.checklist.item4': 'One or two questions ready for the employer',
};

const SECTIONS = ['before', 'questions', 'star', 'video', 'phone', 'inPerson', 'after', 'rights'];

async function renderPage() {
  const mocks = {
    'react-i18next': `export const useTranslation = () => ({ t: (key) => (${JSON.stringify(TEXT)})[key] ?? key });`,
    '../components/PageShell': `export default ({ children }) => <main>{children}</main>;`,
    '../components/PageMeta': `export default () => null;`,
  };
  const result = await build({
    stdin: {
      contents: `import React from 'react';
        import { renderToString } from 'react-dom/server';
        import { MemoryRouter } from 'react-router-dom';
        import CareerInterviewTipsPage from './src/pages/CareerInterviewTipsPage.jsx';
        export const render = () => renderToString(
          <MemoryRouter initialEntries={['/careers/interview-tips']}><CareerInterviewTipsPage /></MemoryRouter>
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
    plugins: [{ name: 'tips-render-dependencies', setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, ({ path }) => mocks[path]
        ? { path, namespace: 'tips-test' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'tips-test' }, ({ path }) => ({
        contents: mocks[path], loader: 'jsx',
      }));
    }}],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(
    createRequire(import.meta.url), module, module.exports);
  return module.exports.render();
}

test('Interview Tips keeps all eight anchors, renders cards with a sticky jump nav and CTAs', async () => {
  const html = await renderPage();
  for (const s of SECTIONS) {
    assert.match(html, new RegExp(`id="tips-${s}"`), `missing anchor #tips-${s}`);
    assert.match(html, new RegExp(`href="#tips-${s}"`), `missing jump link #tips-${s}`);
  }
  assert.match(html, /class="ox-careers-jump"/);
  assert.match(html, /href="\/careers"/);
  assert.match(html, /href="\/careers\/me\?tab=resume"/);
  assert.match(html, /careers\.mk\.tips\.title/);
});

test('Common Questions renders one closed accordion per question', async () => {
  const html = await renderPage();
  const details = html.match(/<details/g) || [];
  assert.equal(details.length, 4, `expected 4 accordions, got ${details.length}`);
  assert.doesNotMatch(html, /<details[^>]*\bopen\b/, 'accordions start closed');
  for (const q of ['Tell me about yourself', 'Why do you want to work here?',
    'When can you start, and which shifts can you work?', 'Questions you can ask']) {
    assert.match(html, new RegExp(`<summary>${q.replace(/[?]/g, '\\?')}</summary>`));
  }
  for (let i = 1; i <= 4; i += 1) {
    assert.match(html, new RegExp(`careers\\.mk\\.tips\\.sections\\.questions\\.p${i}`));
  }
});

test('STAR renders a four-box layout split from the existing copy', async () => {
  const html = await renderPage();
  assert.match(html, /class="ox-careers-star"/);
  for (const [letter, label, body] of [
    ['S', 'Situation', 'where you were and what was happening.'],
    ['T', 'Task', 'what you needed to do.'],
    ['A', 'Action', 'what you did, step by step.'],
    ['R', 'Result', 'what happened, with a number if you can.'],
  ]) {
    assert.match(html, new RegExp(`<span class="ox-careers-star-letter"[^>]*>${letter}</span>${label}`));
    assert.ok(html.includes(body), `STAR box ${letter} missing body`);
  }
  assert.equal((html.match(/ox-careers-star-box/g) || []).length, 4);
});

test('Quick Checklist card draws its items from the page copy, and Your rights is an amber callout', async () => {
  const html = await renderPage();
  assert.match(html, /Quick checklist/);
  for (const item of ['ID and work authorization ready', 'Quiet place with good signal',
    'Arrive ten minutes early', 'One or two questions ready for the employer']) {
    assert.ok(html.includes(item), `checklist missing: ${item}`);
  }
  assert.match(html, /ox-careers-tips-rights/);
});

test('Jump nav is a sticky bar that clears the navbar', async () => {
  const css = await readFile(
    fileURLToPath(new URL('../src/styles/CareerSystem.css', import.meta.url)), 'utf8');
  const rule = /\.ox-careers-jump \{[^}]*\}/s.exec(css);
  assert.ok(rule, 'missing .ox-careers-jump rule');
  assert.match(rule[0], /position:\s*sticky/);
  assert.match(rule[0], /top:\s*calc\(3\.75rem/);
  assert.match(rule[0], /z-index:\s*40/);
  assert.match(css, /\.ox-careers-tip-card \{[^}]*scroll-margin-top:\s*7\.5rem/s);
});

// D-1631 regression test: the --messages-* theme tokens used by the
// messaging CSS must be defined for both themes in SharedMessengerShell.css.
// Before D-1631 the tokens were used (65 var(--messages-*) calls) but never
// defined anywhere, so every consumer fell back to its light fallback value
// and the Conversation details panel, timeline strip, checklist, tip form
// and notify surfaces rendered light/white in dark mode.
//
// Run: node --test client/src/components/messaging/messagesTokens.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const shellCss = readFileSync(join(here, 'SharedMessengerShell.css'), 'utf8');
const moneyCss = readFileSync(join(here, 'MsgMoney.css'), 'utf8');

const EXPECTED_TOKENS = [
  '--messages-border',
  '--messages-chip-bg',
  '--messages-link',
  '--messages-surface',
  '--messages-surface-muted',
  '--messages-text',
  '--messages-text-muted',
];

function blockValues(css, pattern, label) {
  const match = css.match(pattern);
  assert.ok(match, `${label} block must exist in SharedMessengerShell.css`);
  const values = new Map();
  for (const [, token, value] of match[1].matchAll(/(--messages-[a-z-]+)\s*:\s*([^;]+);/g)) {
    values.set(token, value.trim());
  }
  return values;
}

// Dark is the default: the base :root block is the dark theme.
const darkValues = blockValues(shellCss, /:root\s*\{([^}]*)\}/, 'dark :root');
// Light mode removes .dark: the html:not(.dark) block is the light theme.
const lightValues = blockValues(shellCss, /html:not\(\.dark\)\s*\{([^}]*)\}/, 'light html:not(.dark)');

test('D-1631: all 7 --messages-* tokens are defined in the dark base', () => {
  for (const token of EXPECTED_TOKENS) {
    assert.ok(darkValues.has(token), `dark theme must define ${token}`);
  }
  assert.equal(darkValues.size, EXPECTED_TOKENS.length, 'no unexpected dark tokens');
});

test('D-1631: all 7 --messages-* tokens are defined in the light override', () => {
  for (const token of EXPECTED_TOKENS) {
    assert.ok(lightValues.has(token), `light theme must define ${token}`);
  }
  assert.equal(lightValues.size, EXPECTED_TOKENS.length, 'no unexpected light tokens');
});

test('D-1631: dark and light values differ for every token', () => {
  for (const token of EXPECTED_TOKENS) {
    assert.notEqual(
      darkValues.get(token),
      lightValues.get(token),
      `${token} must change between themes (a copy-paste would leave the panel light in dark mode)`,
    );
  }
});

test('D-1631: every var(--messages-*) use in messaging CSS references a defined token', () => {
  const used = new Set();
  for (const file of readdirSync(here).filter((name) => name.endsWith('.css'))) {
    const css = readFileSync(join(here, file), 'utf8');
    for (const [, token] of css.matchAll(/var\((--messages-[a-z-]+)/g)) {
      used.add(token);
    }
  }
  assert.ok(used.size > 0, 'expected var(--messages-*) uses in messaging CSS');
  for (const token of used) {
    assert.ok(
      EXPECTED_TOKENS.includes(token),
      `${token} is used but not defined in either theme`,
    );
  }
  for (const token of EXPECTED_TOKENS) {
    assert.ok(used.has(token), `${token} is defined but never used`);
  }
});

test('D-1631: quick-reply pill keeps light text in both themes', () => {
  // The pill is dark in light mode (chip-bg rgba(2, 6, 23, 0.28)) and
  // light-translucent in dark mode, so --messages-text (dark #0f172a in
  // light mode) would be unreadable on it; its text must stay light.
  const rule = shellCss.match(/\.messages-quick-reply\s*\{([^}]*)\}/);
  assert.ok(rule, '.messages-quick-reply rule must exist');
  assert.ok(rule[1].includes('color: #e2e8f0'), 'quick-reply text must stay #e2e8f0');
  assert.ok(!rule[1].includes('var(--messages-text'), 'quick-reply text must not use --messages-text');
});

test('D-1631: money error/countdown text uses theme-aware tokens, not hardcoded light colors', () => {
  assert.ok(!/color:\s*#b91c1c/.test(moneyCss), 'MsgMoney.css must not hardcode #b91c1c text');
  assert.ok(!/color:\s*#b45309/.test(moneyCss), 'MsgMoney.css must not hardcode #b45309 text');
  assert.ok(moneyCss.includes('var(--color-error'), 'error text must use --color-error');
  assert.ok(moneyCss.includes('var(--color-warning'), 'countdown text must use --color-warning');
});

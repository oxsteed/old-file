import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function luminance([r, g, b]) {
  const f = (v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function ratio(fg, bg) {
  const [a, b] = [luminance(fg), luminance(bg)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// D-3203: panel body text holds 4.5:1 on every gradient stop, darkest
// included; white and 92% white are the only panel text colors.
test('auth brand panel white text passes 4.5 on every gradient stop', () => {
  const css = read('src/components/AuthBrandPanel.css');
  const stops = [...css.matchAll(/#[0-9a-f]{6}/gi)].map((m) => m[0].toLowerCase());
  assert.deepEqual([...new Set(stops)].sort(), ['#7c2d12', '#9a3412', '#c2410c', '#ffffff']);
  for (const stop of ['#7c2d12', '#c2410c', '#9a3412']) {
    assert.ok(ratio(hex('#ffffff'), hex(stop)) >= 4.5, `white on ${stop}`);
    const bg = hex(stop);
    const blended = bg.map((v) => Math.round(255 * 0.92 + v * 0.08));
    assert.ok(ratio(blended, bg) >= 4.5, `92% white on ${stop}`);
  }
  assert.doesNotMatch(css, /fg-orange|color-text|fed7aa/);
  assert.match(css, /\.auth-brand-tagline \{[^}]*font-size: 18px;[^}]*font-weight: 600;/s);
  assert.match(css, /\.auth-brand-feature-sub \{[^}]*font-size: 15px;/s);
  assert.match(css, /\.auth-brand-copyright \{[^}]*color: #ffffff;[^}]*font-size: 13px;/s);
});

test('login, forgot, reset share the panel; bespoke panel deleted', () => {
  for (const page of ['Login.jsx', 'ForgotPassword.jsx', 'ResetPassword.jsx']) {
    const src = read(`src/pages/${page}`);
    assert.match(src, /AuthBrandPanel/, page);
    assert.doesNotMatch(src, /text-fg-orange-strong/, page);
    assert.doesNotMatch(src, /linear-gradient\(155deg/, page);
  }
  const join = read('src/pages/JoinPage.css');
  assert.match(join, /\.signup-benefit p\{font-size:16px/);
});

test('panel copy exists in all five locales', () => {
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/locales/${lang}.json`));
    for (const key of ['brandTagline', 'copyright', 'feature1Title', 'feature1Sub',
      'feature2Title', 'feature2Sub', 'feature3Title', 'feature3Sub']) {
      assert.ok(catalog.login[key], `${lang} login.${key}`);
    }
  }
});

// D-3212: desktop split is 45-55 (50/50), features fit first viewport.
test('auth shell split is 50/50 and panel rhythm fits first viewport', () => {
  const css = read('src/components/AuthBrandPanel.css');
  assert.match(css, /flex: 0 0 50%;/);
  assert.match(css, /max-width: 50%;/);
  assert.match(css, /\.auth-form-panel \{[^}]*flex: 1 1 50%;/s);
  assert.doesNotMatch(css, /flex: 1 1 50%;\n  \}\n\}/);
  assert.match(css, /gap: 32px;/);
  assert.match(css, /padding: 40px 48px;/);
  assert.match(css, /\.auth-brand-features \{[^}]*gap: 20px;/s);
  for (const page of ['Login.jsx', 'ForgotPassword.jsx', 'ResetPassword.jsx']) {
    const src = read(`src/pages/${page}`);
    assert.match(src, /auth-form-panel/, page);
    assert.match(src, /max-w-\[520px\]/, page);
  }
});

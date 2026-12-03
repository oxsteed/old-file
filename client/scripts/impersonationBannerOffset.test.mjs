import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('N-2: the sticky navbar offsets itself by the published impersonation banner height', async () => {
  const [navbarJsx, navbarCss] = await Promise.all([read('../src/components/Navbar.jsx'), read('../src/components/Navbar.css')]);
  assert.match(navbarCss, /\.ox-navbar\s*\{\s*top:\s*var\(--ox-impersonation-banner-height,\s*0px\)/);
  const navStyle = navbarJsx.match(/className="ox-navbar"[\s\S]*?style=\{\{([\s\S]*?)\n\s*\}\}/)[1];
  assert.match(navStyle, /position:\s*'sticky'/);
  assert.doesNotMatch(navStyle, /\btop:/, 'an inline top would override the banner offset');
});

test('N-2: the banner publishes its height, offsets page content, and cleans up', async () => {
  const [banner, css] = await Promise.all([read('../src/components/ImpersonationBanner.jsx'), read('../src/components/ImpersonationBanner.css')]);
  assert.match(banner, /import '\.\/ImpersonationBanner\.css'/);
  assert.match(banner, /setProperty\('--ox-impersonation-banner-height'/);
  assert.match(banner, /removeProperty\('--ox-impersonation-banner-height'\)/);
  assert.match(banner, /new ResizeObserver\(publish\)/);
  assert.match(banner, /removeAttribute\('data-impersonating'\)/);
  assert.match(css, /html\[data-impersonating\] body\s*\{\s*padding-block-start:\s*var\(--ox-impersonation-banner-height/);
  const zIndex = Number(css.match(/\.ox-impersonation-banner\s*\{\s*z-index:\s*(\d+)/)?.[1]);
  assert.ok(zIndex > 50, 'the banner stays above the navbar layer');
});

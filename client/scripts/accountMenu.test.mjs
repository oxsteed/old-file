import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Account menu redesign (approved mockup 2026-12-10, built 2026-12-12):
// collapsed single-open sections with one-line summaries, a true overlay
// panel capped at the viewport with internal scroll, pinned identity
// header and Sign Out footer, a mobile bottom sheet, and the attention
// badge visible on the collapsed Profile header. Nothing was removed from
// the live menu and item order is preserved.

const jsx = await readFile(new URL('../src/components/Navbar.jsx', import.meta.url), 'utf8');
const css = await readFile(new URL('../src/components/Navbar.css', import.meta.url), 'utf8');
const disclosure = jsx.slice(jsx.indexOf('function AccountDisclosure'));

test('sections are collapsed by default and single-open', () => {
  assert.match(disclosure, /const \[openSection, setOpenSection\] = useState\(null\)/);
  // Reopening the menu starts fully collapsed again.
  assert.match(disclosure, /if \(!open\) setOpenSection\(null\)/);
  // One state slot for the open section: opening one closes any other.
  assert.match(disclosure, /setOpenSection\(expanded \? null : id\)/);
  assert.match(disclosure, /aria-expanded=\{expanded\}/);
  assert.match(disclosure, /hidden=\{!expanded\}/);
  assert.match(css, /\.ox-acct-section-items\[hidden\] \{ display: none; \}/);
});

test('each section header carries a one-line summary of its items', () => {
  assert.match(disclosure, /ox-acct-section-summary/);
  assert.match(disclosure, /summaryItems\.filter\(Boolean\)\.map\(\(item\) => t\(item\.labelKey\)\)\.join\(', '\)/);
  assert.match(css, /\.ox-acct-section-summary \{[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/s);
});

test('attention badge stays visible on the collapsed Profile header', () => {
  assert.match(
    disclosure,
    /section\('profile', 'nav\.profile', \[profile, improveProfile, findHelpers\], badge,/,
  );
  // The badge renders in the section header, outside the hidden items.
  const head = disclosure.slice(disclosure.indexOf('ox-acct-section-head'), disclosure.indexOf('ox-acct-section-items'));
  assert.match(head, /ox-acct-section-badge/);
  // And it still renders on the Access row itself once expanded.
  assert.match(disclosure, /row\(access, \{\s*badgeCount: badge,/);
});

test('panel is a viewport-capped overlay with internal scroll only', () => {
  assert.doesNotMatch(css, /max-height:\s*none/);
  assert.doesNotMatch(css, /overflow:\s*visible/);
  assert.match(css, /\.ox-acct-panel \{[^}]*max-height: calc\(100dvh - 5rem\);[^}]*overflow: hidden;/s);
  assert.match(css, /\.ox-acct-panel \{[^}]*background: var\(--color-surface\);/s);
  assert.match(css, /\.ox-acct-body \{[^}]*overflow-y: auto;/s);
  // Scrim dims the page behind the panel, portaled out of the nav whose
  // backdrop-filter would shrink a fixed descendant to the nav box.
  assert.match(disclosure, /createPortal\(\s*<button[^>]*ox-acct-scrim/);
});

test('identity header and Sign Out footer are pinned outside the scroll area', () => {
  const headAt = disclosure.indexOf('ox-acct-head');
  const bodyAt = disclosure.indexOf('ox-acct-body');
  const footAt = disclosure.indexOf('ox-acct-foot');
  assert.ok(headAt > -1 && bodyAt > headAt && footAt > bodyAt);
  const head = disclosure.slice(headAt, bodyAt);
  assert.match(head, /ox-nav-account-identity/);
  assert.match(head, /BusinessSwitcher|ox-acct-ws-personal/);
  const foot = disclosure.slice(footAt);
  assert.match(foot, /settings/);
  assert.match(foot, /help/);
  assert.match(foot, /ox-nav-signout/);
  assert.match(css, /\.ox-acct-head \{\s*flex: none;/);
  assert.match(css, /\.ox-acct-foot \{\s*flex: none;/);
  assert.match(css, /\.ox-acct-body \{[^}]*flex: 1 1 auto;[^}]*min-height: 0;/s);
});

test('mobile menu is a bottom sheet with a drag handle', () => {
  assert.match(disclosure, /ox-acct-panel--sheet/);
  assert.match(disclosure, /ox-acct-grab/);
  assert.match(disclosure, /mobile \? createPortal\(panel, document\.body\) : panel/);
  assert.match(
    css,
    /\.ox-nav-account-panel\.ox-acct-panel--sheet \{[^}]*position: fixed;[^}]*bottom: 0;[^}]*max-height: 88dvh;[^}]*border-radius: 22px 22px 0 0;/s,
  );
  assert.match(css, /\.ox-acct-panel--sheet \.ox-acct-grab \{ display: block; \}/);
});

test('every prior menu item is still present, in the same order', () => {
  const order = [
    "section('profile'",
    'row(profile)',
    'row(improveProfile)',
    'row(findHelpers)',
    "section('access'",
    'row(access,',
    'row(messagesItem,',
    'row(household)',
    "section('money', 'nav.sectionMoney', money, 0, grid(money, '2'))",
    "section('ordersWork', 'nav.sectionOrdersWork', work, 0, grid(work, '3'))",
    "section('business', 'nav.sectionBusiness', extra, 0, grid(extra, '2'))",
    'ox-acct-foot',
    't(settings.labelKey)',
    't(help.labelKey)',
    "t('nav.signOut')",
  ];
  let last = -1;
  for (const marker of order) {
    const at = disclosure.indexOf(marker);
    assert.ok(at > last, `${marker} present and after the previous item`);
    last = at;
  }
  // Section labels reuse existing localized keys; no new strings.
  for (const key of ['nav.profile', 'nav.access', 'nav.sectionMoney', 'nav.sectionOrdersWork', 'nav.sectionBusiness']) {
    assert.ok(disclosure.includes(`'${key}'`), key);
  }
});

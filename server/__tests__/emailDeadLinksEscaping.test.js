'use strict';

/**
 * Dec 2 audit batch B8 (P2-7): dead links and unescaped names in mail.
 *
 * - New-ticket admin mail linked to https://app.oxsteed.com/admin/support,
 *   which has no route (staff use /support/agent). Both send sites fixed:
 *   the HTML mail in supportController.js and the plain-text chat-escalation
 *   mail in supportChatController.js (same dead link, same "View in Admin
 *   Dashboard" line). Both now use absoluteUrl('/support/agent').
 * - Guest food-order mail (checkoutCompletionHtml) interpolated the
 *   restaurant display_name raw into <h1>/<p>/<title>. All four values are
 *   now escaped with escapeHtml (safe for text nodes and the quoted href).
 * - The "Local Food Directory app" line now says OxSteed.
 */
const fs = require('fs');
const path = require('path');

const escapeHtml = require('../utils/escapeHtml');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

function loadCheckoutCompletionHtml() {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'server/controllers/foodController.js'), 'utf8');
  const start = src.indexOf('function checkoutCompletionHtml(');
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf('\n}\n', start) + 3;
  const fnSrc = src.slice(start, end);
  return new Function('escapeHtml', `${fnSrc}; return checkoutCompletionHtml;`)(escapeHtml);
}

describe('support admin mail links to the live staff route (Dec 2 B8)', () => {
  test('no app.oxsteed.com/admin/support link survives in server sources', () => {
    const hits = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '__tests__') continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.js') && fs.readFileSync(p, 'utf8').includes('app.oxsteed.com/admin/support')) hits.push(p);
      }
    };
    walk(path.join(REPO_ROOT, 'server'));
    expect(hits).toEqual([]);
  });

  test('both new-ticket admin mails point at /support/agent, which exists', () => {
    for (const rel of ['server/controllers/supportController.js', 'server/controllers/supportChatController.js']) {
      const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      expect(src).toContain("absoluteUrl('/support/agent')");
    }
    const appJsx = fs.readFileSync(path.join(REPO_ROOT, 'client/src/App.jsx'), 'utf8');
    expect(appJsx).toContain('/support/agent');
  });
});

describe('guest food-order mail escapes restaurant names (Dec 2 B8)', () => {
  test('a hostile restaurant name is escaped in every slot', () => {
    const checkoutCompletionHtml = loadCheckoutCompletionHtml();
    const html = checkoutCompletionHtml({
      title: 'Order ready for pickup',
      detail: 'Your order #3 at <script>alert(1)</script> & "Cafe" is ready for pickup.',
      actionLabel: 'Track <b>your</b> order',
      actionHref: 'https://oxsteed.com/food/track/abc" onclick="alert(2)',
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>your</b>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&amp; &quot;Cafe&quot;');
    expect(html).toContain('&quot; onclick=&quot;alert(2)');
    expect(html).toContain('Track &lt;b&gt;your&lt;/b&gt; order');
  });

  test('no "Local Food Directory app" copy survives; the line says OxSteed', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'server/controllers/foodController.js'), 'utf8');
    expect(src).not.toContain('Local Food Directory');
    expect(src).toContain('You can return to OxSteed at any time.');
  });
});

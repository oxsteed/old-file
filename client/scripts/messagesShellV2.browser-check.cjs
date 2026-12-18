// Messages mobile refactor v2 shell fixture: the real shell CSS over the
// shell DOM structure at 360/390/768/1024/1280, light, dark, and RTL.
// Asserts single-pane under 1024, two panes to 1279 (details sheet),
// three panes from 1280, bounded height, and the essential footer.
// Run: node --test scripts/messagesShellV2.browser-check.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright-core');

const css = [
  '../src/pages/MessagesPage.css',
  '../src/components/messaging/SharedMessengerShell.css',
  '../src/components/messaging/MsgMoney.css',
  '../src/components/messaging/MsgMobile.css',
  '../src/components/messaging/MsgShellV2.css',
].map((file) => readFileSync(path.join(__dirname, file), 'utf8')).join('\n');

function pageHtml({ hasThread, detailsOpen, dark, rtl }) {
  return `<!doctype html><html lang="en" dir="${rtl ? 'rtl' : 'ltr'}" class="${dark ? 'dark' : ''}">
<head><meta charset="utf-8"><style>
  * { box-sizing: border-box; } body { margin: 0; font-family: sans-serif; }
  .ox-page { display: flex; flex-direction: column; min-height: 100vh; }
  .ox-main { flex: 1; min-width: 0; }
  nav { height: 56px; flex: 0 0 auto; }
  ${css}
</style></head><body>
<div class="ox-page"><nav>nav</nav><main class="ox-main">
<div class="messages-page workspace${hasThread ? ' has-thread' : ''}">
  <div class="messages-workspace has-context-panel">
    <div class="messages-inbox-pane">
      <div class="msg-inbox-head"><div class="msg-list-title-row"><h1>Messages</h1></div></div>
      <div class="msg-pull-refresh"><div class="messages-panel">rows</div></div>
      <footer class="msg-list-legal-footer"><div class="msg-list-legal-bar">
        <button class="msg-list-legal-toggle">© 2026 OxSteed LLC</button>
        <button class="msg-list-help-btn">Help</button>
      </div></footer>
    </div>
    <div class="messages-thread-pane">
      <section class="messages-thread">
        <header class="messages-thread-head">thread head</header>
        <div class="messages-thread-scroll">${'<p>message</p>'.repeat(40)}</div>
        <div class="messages-composer">composer</div>
      </section>
    </div>
    <div class="msg-details-pane${detailsOpen ? ' is-open' : ''}">
      <aside class="msg-money-panel">details</aside>
    </div>
  </div>
</div>
</main></div>
</body></html>`;
}

async function layout(page, options) {
  await page.setViewportSize({ width: options.width, height: 800 });
  await page.setContent(pageHtml(options));
  return page.evaluate(() => {
    const visible = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return false;
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== 'none' && rect.width > 0 && rect.height > 0;
    };
    const composer = document.querySelector('.messages-composer')?.getBoundingClientRect();
    return {
      inbox: visible('.messages-inbox-pane'),
      thread: visible('.messages-thread-pane'),
      details: visible('.msg-details-pane'),
      footer: visible('.msg-list-legal-footer'),
      help: visible('.msg-list-help-btn'),
      pageScrolls: document.documentElement.scrollHeight > window.innerHeight + 1,
      composerBottom: composer ? Math.round(composer.bottom) : null,
      viewportHeight: window.innerHeight,
    };
  });
}

test('messages shell v2 pane scale, bounded height, footer', async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage();
    for (const width of [360, 390, 768]) {
      const list = await layout(page, { width, hasThread: false });
      assert.equal(list.inbox, true, `${width} list visible`);
      assert.equal(list.thread, false, `${width} thread hidden in list pane`);
      assert.equal(list.footer, true, `${width} legal footer at list end`);
      assert.equal(list.help, true, `${width} help visible`);
      assert.equal(list.pageScrolls, false, `${width} page does not scroll`);

      const thread = await layout(page, { width, hasThread: true });
      assert.equal(thread.inbox, false, `${width} list hidden in thread pane`);
      assert.equal(thread.thread, true, `${width} thread visible`);
      assert.equal(thread.details, false, `${width} details closed by default`);
      assert.ok(thread.composerBottom <= thread.viewportHeight, `${width} composer pinned in viewport`);

      const sheet = await layout(page, { width, hasThread: true, detailsOpen: true });
      assert.equal(sheet.details, true, `${width} details sheet opens`);
    }

    const twoPane = await layout(page, { width: 1024, hasThread: true });
    assert.equal(twoPane.inbox, true, '1024 list visible');
    assert.equal(twoPane.thread, true, '1024 thread visible');
    assert.equal(twoPane.details, false, '1024 details is a sheet, not a third pane');

    const threePane = await layout(page, { width: 1280, hasThread: true });
    assert.equal(threePane.inbox, true, '1280 list visible');
    assert.equal(threePane.thread, true, '1280 thread visible');
    assert.equal(threePane.details, true, '1280 details third pane');

    for (const variant of [{ dark: true }, { rtl: true }, { dark: true, rtl: true }]) {
      const result = await layout(page, { width: 390, hasThread: true, ...variant });
      assert.equal(result.thread, true, `variant ${JSON.stringify(variant)} thread visible`);
      assert.equal(result.pageScrolls, false, `variant ${JSON.stringify(variant)} bounded`);
    }
  } finally {
    await browser.close();
  }
});

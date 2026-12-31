// Phone/touch visual checks for inbox reactions and shell (PR #1660 phase 2).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright-core');

const css = [
  '../src/pages/MessagesPage.css',
  '../src/components/messaging/SharedMessengerShell.css',
  '../src/components/messaging/MsgMoney.css',
  '../src/components/messaging/MsgMobile.css',
  '../src/components/messaging/MsgShellV2.css',
  '../src/components/messaging/MessagesInbox.css',
  '../src/components/messaging/MsgThread.css',
  '../src/components/messaging/MsgComposer.css',
  '../src/components/messaging/MsgEmbeddedBubbles.css',
].map((file) => readFileSync(path.join(__dirname, file), 'utf8')).join('\n');

function threadHtml() {
  return `<section class="messages-thread">
    <header class="messages-thread-head"><span class="messages-thread-name">Contact</span></header>
    <div class="messages-thread-scroll" id="scroll">
      <div class="messages-bubble-wrap theirs msg-group-first" id="wrap">
        <div class="messages-bubble-stack">
          <div class="messages-bubble theirs"><p id="bubble-text">No problem — any updates on the quote?</p></div>
          <button type="button" class="msg-reactions-add" aria-label="Add reaction">+</button>
        </div>
        <div class="messages-bubble-meta" id="meta">
          <time datetime="2026-12-31T20:02:00Z">08:02 PM</time>
          <button type="button" class="messages-bubble-menu-btn" aria-label="Actions">…</button>
        </div>
      </div>
      <div class="messages-bubble-wrap mine">
        <div class="messages-bubble-stack">
          <div class="messages-bubble mine"><p>Own message body</p></div>
          <span class="msg-reactions" id="mine-react"><button class="msg-reaction-chip">👍</button></span>
        </div>
        <div class="messages-bubble-meta" id="mine-meta">
          <time>08:03 PM</time>
          <span class="msg-receipt seen">Seen 08:03 PM</span>
        </div>
      </div>
    </div>
    <div class="msg-mobile-sheet"><div class="msg-mobile-sheet-row"><textarea placeholder="Type a message to Emile Jean Philippe…"></textarea></div></div>
  </section>`;
}

test('inbox reactions and composer at phone/touch/RTL/dark/keyboard', { timeout: 120000 }, async () => {
  const outDir = '/opt/cursor/artifacts';
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const scenario of [
      { w: 412, h: 915, dark: false, rtl: false, tag: 'inbox-thread-phone412-light' },
      { w: 412, h: 500, dark: false, rtl: false, tag: 'inbox-thread-keyboard412x500-light', keyboard: true },
      { w: 412, h: 915, dark: true, rtl: false, tag: 'inbox-thread-phone412-dark' },
      { w: 412, h: 915, dark: false, rtl: true, tag: 'inbox-thread-phone412-ar' },
    ]) {
      const context = await browser.newContext({
        viewport: { width: scenario.w, height: scenario.h },
        hasTouch: true,
        isMobile: true,
        colorScheme: scenario.dark ? 'dark' : 'light',
      });
      await context.addInitScript(({ rtl }) => {
        document.documentElement.dir = rtl ? 'rtl' : 'ltr';
        document.documentElement.lang = rtl ? 'ar' : 'en';
      }, { rtl: scenario.rtl });
      const page = await context.newPage();
      await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
        body{margin:0;font-family:system-ui,sans-serif}
        *{box-sizing:border-box}
        :root{--msg-visual-height:${scenario.h}px;--msg-keyboard-inset:0px;}
        ${css}
        .messages-page.workspace.has-thread{max-height:var(--msg-visual-height);overflow:hidden}
        .messages-thread{display:flex;flex-direction:column;height:${scenario.h - 56}px}
        .messages-thread-scroll{flex:1;overflow-y:auto}
      </style></head><body>
      <div class="messages-page workspace messages-page--inbox has-thread" style="height:${scenario.h}px;display:flex;flex-direction:column">
      <div class="messages-thread-pane" style="flex:1;min-height:0">${threadHtml()}</div></div></body></html>`, { waitUntil: 'domcontentloaded' });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.evaluate(() => {
        document.querySelector('.messages-bubble-stack')?.classList.add('messages-bubble-stack--touch-armed');
      });
      if (scenario.keyboard) {
        await page.evaluate(() => {
          document.documentElement.style.setProperty('--msg-visual-height', '500px');
          document.documentElement.style.setProperty('--msg-keyboard-inset', '180px');
        });
        await page.locator('textarea').focus();
      }
      const layout = await page.evaluate(() => {
        const stack = document.querySelector('.messages-bubble-stack');
        const meta = document.getElementById('meta');
        const react = document.querySelector('.msg-reactions-add');
        const menu = document.querySelector('.messages-bubble-menu-btn');
        const br = (el) => el && el.getBoundingClientRect();
        const s = br(stack); const m = br(meta); const r = br(react); const menuR = br(menu);
        const textarea = document.querySelector('textarea');
        const ta = br(textarea);
        const bubbleText = document.getElementById('bubble-text');
        const bt = br(bubbleText);
        const overlap = (a, b) => a && b && a.width > 0 && b.width > 0
          && a.left < b.right - 2 && a.right > b.left + 2
          && a.top < b.bottom - 2 && a.bottom > b.top + 2;
        const noOverlap = !r || !m || (r.bottom <= m.top + 1 || r.top >= m.bottom - 1 || r.right <= m.left + 4 || r.left >= m.right - 4);
        const menuClear = !r || !menuR || r.bottom <= menuR.top || r.top >= menuR.bottom || r.right <= menuR.left || r.left >= menuR.right;
        const textClearOfReaction = !bt || !r || !overlap(bt, r);
        const bubble = document.querySelector('.messages-bubble.theirs');
        const bb = br(bubble);
        const reactionBelowBubble = !r || !bb || r.top >= bb.bottom - 2;
        return {
          noOverlap,
          menuClear,
          textClearOfReaction,
          reactionBelowBubble,
          textareaHeight: ta?.height,
          placeholderVisible: ta ? ta.height >= 40 : false,
        };
      });
      assert.equal(layout.noOverlap, true, JSON.stringify(layout));
      assert.equal(layout.menuClear, true, JSON.stringify(layout));
      assert.equal(layout.textClearOfReaction, true, JSON.stringify(layout));
      assert.equal(layout.reactionBelowBubble, true, JSON.stringify(layout));
      if (!scenario.keyboard) {
        const ph = await page.locator('textarea').evaluate((el) => {
          const s = getComputedStyle(el);
          return { h: el.getBoundingClientRect().height, fs: s.fontSize };
        });
        assert.ok(ph.h >= 40, JSON.stringify(ph));
      }
      await page.screenshot({ path: path.join(outDir, `${scenario.tag}.png`), fullPage: false });
      await context.close();
    }
  } finally {
    await browser.close();
  }
});

const careersCss = readFileSync(path.join(__dirname, '../src/styles/CareerSystem.css'), 'utf8');

test('business embedded keyboard and careers hiring contrast', { timeout: 120000 }, async () => {
  const outDir = '/opt/cursor/artifacts';
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 412, height: 500 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    const shellCss = [
      '../src/components/messaging/MsgShellV2.css',
      '../src/components/messaging/MsgMobile.css',
      '../src/components/messaging/MsgComposer.css',
      '../src/components/messaging/SharedMessengerShell.css',
    ].map((f) => readFileSync(path.join(__dirname, f), 'utf8')).join('\n');
    await page.setContent(`<!doctype html><html class="msg-keyboard-open"><head><meta charset="utf-8"><style>
      body{margin:0;font:14px system-ui,sans-serif}
      :root{--msg-visual-height:500px;--msg-keyboard-inset:180px;}
      ${shellCss}
      .messages-embedded-workspace>.messages-page.workspace{height:500px;display:flex;flex-direction:column}
      .messages-workspace{flex:1;display:grid;grid-template-columns:1fr;min-height:0}
      .messages-thread{display:flex;flex-direction:column;flex:1;min-height:0}
    </style></head><body>
    <div class="messages-embedded-workspace"><div class="messages-page workspace has-thread" style="max-height:500px;overflow:hidden">
    <div class="messages-workspace"><div class="messages-thread-pane"><section class="messages-thread">
    <header class="messages-thread-head"><span class="messages-thread-name">Guest</span></header>
    <div class="provider-messenger-toolbar"><button type="button">Quote</button></div>
    <div class="messages-thread-scroll"><p>Message one</p><p>Message two</p></div>
    <div class="msg-mobile-sheet"><div class="msg-mobile-sheet-row"><textarea placeholder="Type your reply..."></textarea></div></div>
    </section></div></div></div></div></body></html>`, { waitUntil: 'domcontentloaded' });
    const biz = await page.evaluate(() => {
      const scroll = document.querySelector('.messages-thread-scroll');
      const ta = document.querySelector('textarea');
      return {
        scrollHeight: scroll?.getBoundingClientRect().height,
        taTop: ta?.getBoundingClientRect().top,
        taHeight: ta?.getBoundingClientRect().height,
        placeholder: ta ? getComputedStyle(ta).lineHeight : null,
      };
    });
    assert.ok((biz.scrollHeight || 0) >= 80, JSON.stringify(biz));
    assert.ok((biz.taHeight || 0) >= 36, JSON.stringify(biz));
    await page.screenshot({ path: path.join(outDir, 'business-workspace-keyboard412x500-composer.png') });

    await page.setContent(`<!doctype html><html><head><style>${careersCss}
      .messages-bubble.mine{background:#1c2638;padding:12px;border-radius:8px;max-width:85%}
      .messages-bubble.mine p{margin:0;color:rgb(82,97,118)}
    </style></head><body><div class="ox-careers-panel">
      <div class="messages-bubble mine"><p id="hire">We would like to schedule an interview.</p></div>
    </div></body></html>`, { waitUntil: 'domcontentloaded' });
    const color = await page.locator('#hire').evaluate((el) => getComputedStyle(el).color);
    assert.match(color, /rgb\(248,\s*250,\s*252\)|#f8fafc/i, color);
    await page.screenshot({ path: path.join(outDir, 'careers-hiring-phone412-thread-contrast.png') });
    await context.close();
  } finally {
    await browser.close();
  }
});
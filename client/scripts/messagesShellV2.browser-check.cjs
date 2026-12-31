// Messages mobile refactor v2 shell fixture: the real shell CSS over the
// shell DOM structure at 360/390/768/1024/1280, light, dark, and RTL.
// Asserts single-pane under 1024, two panes to 1279 (details sheet),
// three panes from 1280, bounded height, and the full site footer.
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
  '../src/components/messaging/MsgNotify.css',
  '../src/components/messaging/MsgShellV2.css',
  '../src/components/messaging/MessagesInbox.css',
  '../src/components/messaging/MsgList.css',
  '../src/components/messaging/MsgMedia.css',
  '../src/components/messaging/MsgTrust.css',
  '../src/components/messaging/MsgThread.css',
  '../src/components/messaging/MsgComposer.css',
  '../src/components/Footer.css',
  '../src/styles/PwaExperience.css',
].map((file) => readFileSync(path.join(__dirname, file), 'utf8')).join('\n');

function pageHtml({ hasThread, detailsOpen, dark, rtl, guest, embedded }) {
  return `<!doctype html><html lang="en" dir="${rtl ? 'rtl' : 'ltr'}" class="${dark ? 'dark' : ''}">
<head><meta charset="utf-8"><style>
  * { box-sizing: border-box; } body { margin: 0; font-family: sans-serif; }
  .ox-page { display: flex; flex-direction: column; min-height: 100vh; }
  .ox-main { flex: 1; min-width: 0; }
  nav { height: 56px; flex: 0 0 auto; }
  ${css}
</style></head><body>
${embedded ? '<div class="messages-embedded-workspace">' : '<div class="ox-page"><nav>nav</nav><main class="ox-main">'}
<div class="messages-page workspace${embedded ? '' : ' messages-page--inbox'}${hasThread ? ' has-thread' : ''}">
  <div class="messages-workspace${detailsOpen ? ' has-context-panel' : ''}">
    <div class="messages-inbox-pane">
      <div class="msg-inbox-head"><div class="msg-list-title-row"><h1>Messages</h1></div></div>
      <div class="msg-pull-refresh"><div class="messages-panel">
        <div class="msg-list-row-wrap msg-list-row--swiped" style="position:relative;min-height:72px">
          <div class="messages-row">row</div>
          <div class="msg-list-row-actions"><button class="msg-list-row-action"><span>Archive</span></button></div>
        </div>
      </div></div>
    </div>
    <div class="messages-thread-pane">
      ${guest ? `<div class="messages-guest-panel embedded">
        <div class="messages-guest-card messages-guest-card--live">
          <header class="messages-guest-thread-head">Guest</header>
          <div class="messages-guest-scroll"><div class="messages-guest-thread">${'<p>message</p>'.repeat(40)}</div></div>
          <form class="messages-guest-composer"><textarea aria-label="Reply"></textarea></form>
        </div>
      </div>` : `<section class="messages-thread">
        <header class="messages-thread-head" style="display:flex;justify-content:flex-end;gap:8px">
          ${embedded ? `<button class="messages-back mobile-only">Back</button>
            <div class="messages-thread-person">
              <div class="msg-notify-avatar-wrap"><div class="messages-avatar">A</div></div>
              <div style="min-width:0"><span class="messages-thread-name">Contact</span>
                <p class="msg-notify-reply-time">Typically replies in about 15 minutes</p>
              </div>
            </div>
            <div class="messages-thread-actions">${'<button>Tool</button>'.repeat(4)}</div>` : 'thread head'}
          <details class="messages-thread-overflow" open><summary>More</summary>
            <div class="messages-thread-overflow-menu"><button>Shared files</button></div>
          </details>
        </header>
        ${embedded ? '<div class="msg-thread-hero" style="min-height:54px">Thread context</div>' : ''}
        <div class="msg-trust-scam-banner"><div class="msg-trust-scam-body"><p class="msg-trust-scam-title">Safety</p><p class="msg-trust-scam-text">Long banner text that must wrap without clipping at narrow widths.</p></div><div class="msg-trust-scam-actions"><button class="msg-trust-btn">Dismiss</button></div></div>
        <div class="messages-thread-scroll" id="thread-scroll">
          <p data-order="1">oldest</p><p data-order="2">middle</p>
          <div class="msg-media-image-error" role="alert"><span>This photo could not load.</span><button class="msg-media-image-retry">Retry</button></div>
          <div class="messages-bubble-actions"><button>Reply</button><button>Star</button><details class="messages-bubble-overflow" open><summary>More</summary><div class="messages-bubble-overflow-menu"><button>Copy</button></div></details></div>
          ${'<p>message</p>'.repeat(30)}<p data-order="3">newest</p>
        </div>
        <div class="msg-reactions"><button class="msg-reaction-chip is-mine" aria-pressed="true">heart 2</button><span class="msg-reactions-picker-wrap"><span class="msg-reactions-picker" role="menu"><button class="msg-reactions-picker-btn">+</button></span></span></div>
        <div style="position:relative"><div class="msg-composer-popover"><div class="msg-composer-gif-grid"><button class="msg-composer-gif">GIF</button></div></div></div>
        <button class="messages-jump-latest">New messages</button>
        <div class="msg-reply-banner"><span class="msg-reply-banner-text">Replying to a long message that must remain fully readable instead of clipped.</span><button>Cancel</button></div>
        <div class="msg-desktop-composer"><div class="messages-composer"><form class="messages-composer-row"><textarea aria-label="Message"></textarea><button type="submit" disabled aria-label="Send">Send</button></form></div></div>
        <div class="msg-mobile-sheet"><form class="messages-composer-row msg-mobile-sheet-row"><textarea aria-label="Message"></textarea><button type="submit" disabled aria-label="Send">Send</button></form></div>
      </section>`}
    </div>
    ${detailsOpen ? '<div class="msg-details-pane is-open"><aside class="msg-money-panel">details</aside></div>' : ''}
  </div>
</div>
${embedded ? '</div>' : `</main><footer class="site-footer">
  <div style="min-height: 1800px">Site navigation and newsletter</div>
  <div class="site-footer__bottom"><p class="site-footer__copyright">© 2026 OxSteed LLC</p><button class="site-footer__support-button">Chat with support</button></div>
</footer></div>`}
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
    const composer = ['.msg-mobile-sheet', '.messages-guest-composer', '.messages-composer'].find(visible);
    const composerRect = composer && document.querySelector(composer).getBoundingClientRect();
    const rectOf = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        width: rect.width, height: rect.height,
        color: style.color, background: style.backgroundColor,
        inViewport: rect.left >= -1 && rect.right <= window.innerWidth + 1,
      };
    };
    const scroll = document.querySelector('#thread-scroll');
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
    const send = composer && document.querySelector(composer).querySelector('button[type="submit"]');
    return {
      pill: rectOf('.messages-jump-latest'),
      menu: rectOf('.messages-thread-overflow-menu'),
      bubbleMenu: rectOf('.messages-bubble-overflow-menu'),
      rowMenu: rectOf('.msg-list-row-actions'),
      banner: rectOf('.msg-trust-scam-banner'),
      reactionPicker: rectOf('.msg-reactions-picker'),
      gifPopover: rectOf('.msg-composer-popover'),
      replyBanner: rectOf('.msg-reply-banner'),
      retryVisible: visible('.msg-media-image-retry'),
      sendDisabled: Boolean(send?.disabled),
      sendStyle: send ? { color: getComputedStyle(send).color, background: getComputedStyle(send).backgroundColor, cursor: getComputedStyle(send).cursor } : null,
      order: [...document.querySelectorAll('[data-order]')].map((el) => el.dataset.order),
      atBottom: scroll ? scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 2 : false,
      inbox: visible('.messages-inbox-pane'),
      thread: visible('.messages-thread-pane'),
      details: visible('.msg-details-pane'),
      footer: visible('.site-footer'),
      help: visible('.site-footer__support-button'),
      footerTop: rectOf('.site-footer')?.top,
      listHeight: rectOf('.msg-pull-refresh')?.height,
      threadHeight: rectOf('.messages-thread-scroll')?.height,
      threadBottom: rectOf('.messages-thread-pane')?.bottom,
      replyWidth: rectOf('.msg-notify-reply-time')?.width,
      composerTop: composerRect?.top,
      composerShift: composerRect && rectOf(composer).top - composerRect.top,
      composerBottom: composerRect ? Math.round(composerRect.bottom) : null,
      viewportHeight: window.innerHeight,
    };
  });
}

test('messages shell v2 pane scale, bounded height, footer', async () => {
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : { channel: 'chrome' });
  try {
    const page = await browser.newPage();
    for (const width of [360, 390, 768]) {
      const list = await layout(page, { width, hasThread: false });
      assert.equal(list.inbox, true, `${width} list visible`);
      assert.equal(list.thread, false, `${width} thread hidden in list pane`);
      assert.equal(list.footer, true, `${width} regular site footer visible`);
      assert.equal(list.help, true, `${width} help visible`);
      assert.ok(list.listHeight > 300, `${width} usable conversation list (${list.listHeight}px)`);
      assert.ok(list.footerTop >= list.viewportHeight - 1, `${width} footer follows the inbox`);
      await page.locator('.site-footer__support-button').scrollIntoViewIfNeeded();
      const footerEnd = await page.locator('.site-footer').boundingBox();
      assert.ok(footerEnd.y + footerEnd.height <= list.viewportHeight + 1, `${width} footer end reachable`);

      const thread = await layout(page, { width, hasThread: true });
      assert.equal(thread.inbox, false, `${width} list hidden in thread pane`);
      assert.equal(thread.thread, true, `${width} thread visible`);
      assert.equal(thread.details, false, `${width} details closed by default`);
      assert.equal(thread.footer, true, `${width} regular site footer visible below thread`);
      assert.ok(thread.threadHeight > 0, `${width} message history visible`);
      assert.equal(thread.composerShift, 0, `${width} scrolling the history keeps the composer pinned`);
      assert.ok(thread.composerBottom <= thread.viewportHeight && thread.composerTop > thread.viewportHeight / 2, `${width} composer pinned in viewport`);
      assert.ok(thread.footerTop >= thread.viewportHeight - 1, `${width} footer follows the thread`);

      const guest = await layout(page, { width, hasThread: true, guest: true });
      assert.equal(guest.inbox, false, `${width} guest hides list`);
      assert.ok(guest.composerBottom <= guest.viewportHeight && guest.composerTop > guest.viewportHeight / 2, `${width} guest composer pinned`);
      assert.ok(guest.footerTop >= guest.viewportHeight - 1, `${width} footer follows guest thread`);

      const embedded = await layout(page, { width, hasThread: true, embedded: true });
      assert.equal(embedded.footer, false, `${width} embedded thread has no site footer`);
      assert.ok(embedded.replyWidth > 80, `${width} embedded reply time can wrap at word boundaries (${embedded.replyWidth}px)`);
      assert.ok(embedded.threadHeight > 0, `${width} embedded history visible`);
      assert.ok(embedded.composerBottom <= embedded.threadBottom + 1, `${width} embedded composer inside its pane`);

      const sheet = await layout(page, { width, hasThread: true, detailsOpen: true });
      assert.equal(sheet.details, true, `${width} details sheet opens`);
    }

    const twoPane = await layout(page, { width: 1024, hasThread: true });
    assert.ok(twoPane.footerTop >= twoPane.viewportHeight - 1, 'tablet footer follows the workspace');
    assert.equal(twoPane.inbox, true, '1024 list visible');
    assert.equal(twoPane.thread, true, '1024 thread visible');
    assert.equal(twoPane.details, false, '1024 details is a sheet, not a third pane');

    const closedDetails = await layout(page, { width: 1280, hasThread: true });
    assert.equal(closedDetails.details, false, '1280 details hidden until opened, no blank column');
    const threePane = await layout(page, { width: 1280, hasThread: true, detailsOpen: true });
    assert.ok(threePane.footerTop >= threePane.viewportHeight - 1, 'desktop footer follows the workspace');
    assert.equal(threePane.inbox, true, '1280 list visible');
    assert.equal(threePane.thread, true, '1280 thread visible');
    assert.equal(threePane.details, true, '1280 opened details third pane');

    for (const variant of [{ dark: true }, { rtl: true }, { dark: true, rtl: true }]) {
      const result = await layout(page, { width: 390, hasThread: true, ...variant });
      assert.equal(result.thread, true, `variant ${JSON.stringify(variant)} thread visible`);
      assert.equal(result.footer, true, `variant ${JSON.stringify(variant)} regular footer visible`);
    }

    for (const variant of [{}, { dark: true }, { rtl: true }, { dark: true, rtl: true }]) {
      const result = await layout(page, { width: 360, hasThread: true, ...variant });
      assert.deepEqual(result.order, ['1', '2', '3'], `order oldest to newest ${JSON.stringify(variant)}`);
      assert.equal(result.atBottom, true, 'thread can anchor at newest');
      assert.equal(result.retryVisible, true, 'broken photo retry visible');
      assert.equal(result.sendDisabled, true, 'empty send disabled');
      assert.equal(result.sendStyle.cursor, 'not-allowed', 'empty send visibly disabled');
      for (const key of ['pill', 'menu', 'bubbleMenu', 'banner', 'replyBanner', 'reactionPicker', 'gifPopover']) {
        assert.ok(result[key]?.inViewport, `${key} in viewport ${JSON.stringify(variant)} ${JSON.stringify(result[key])}`);
      }
      assert.notEqual(result.menu.color, result.menu.background, 'menu text contrasts with menu surface');
    }
    const row = await layout(page, { width: 390, hasThread: false });
    assert.ok(row.rowMenu?.inViewport, `row menu in viewport ${JSON.stringify(row.rowMenu)}`);
    assert.notEqual(row.rowMenu.color, row.rowMenu.background, 'row menu not white on white');
  } finally {
    await browser.close();
  }
});

// Exercise the shared real observer + the production shell styles, including
// the exact physical gap rather than merely checking "inside the viewport".
test('docked keyboard keeps the active composer flush and footer out of the way', async () => {
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : { channel: 'chrome' });
  const viewportSource=readFileSync(path.join(__dirname,'../src/utils/mobileViewport.js'),'utf8').replace(/^export /gm,'');
  try {
    const page=await browser.newPage();
    for (const scenario of [
      {width:390,height:844,visible:520,offset:0,guest:false,embedded:false},
      {width:412,height:915,visible:635,offset:90,guest:true,embedded:false},
      {width:700,height:480,visible:320,offset:0,embedded:true},
      {width:701,height:480,visible:315,offset:0,embedded:true},
      {width:1023,height:520,visible:300,offset:0,embedded:true},
      {width:390,height:844,visible:500,offset:0,layoutShrinks:true},
    ]) {
      await page.setViewportSize({width:scenario.width,height:scenario.height});
      await page.setContent(pageHtml({hasThread:true,...scenario}));
      await page.addScriptTag({content:'(()=>{'+viewportSource+'\nwindow.stopMobileViewport=observeMobileViewport();})();'});
      const input=page.locator('textarea:visible').first();
      await input.fill('synthetic draft');
      await input.focus();
      if (scenario.layoutShrinks) await page.setViewportSize({width:scenario.width,height:scenario.visible});
      else await page.evaluate(({visible,offset})=>{
        Object.defineProperty(window.visualViewport,'height',{configurable:true,value:visible});
        Object.defineProperty(window.visualViewport,'offsetTop',{configurable:true,value:offset});
        window.visualViewport.dispatchEvent(new Event('resize'));
      },scenario);
      await page.waitForFunction(()=>document.documentElement.classList.contains('mobile-composer-open'),null,{timeout:5000});
      const result=await input.evaluate(el=>{
        const bar=el.closest('[data-mobile-composer-active]'),r=bar.getBoundingClientRect(),f=el.getBoundingClientRect();
        const end=parseFloat(document.documentElement.style.getPropertyValue('--pwa-viewport-bottom'));
        const footer=document.querySelector('.site-footer');
        return {gap:end-r.bottom,fieldBottom:f.bottom,fieldTop:f.top,visibleTop:window.visualViewport.offsetTop,end,footer:getComputedStyle(footer??document.body).display,active:bar.className};
      });
      assert.ok(Math.abs(result.gap)<=2,JSON.stringify({scenario,result}));
      assert.ok(result.fieldBottom<=result.end+2 && result.fieldTop>=result.visibleTop-2,JSON.stringify({scenario,result}));
      if (!scenario.embedded) assert.equal(result.footer,'none',JSON.stringify({scenario,result}));
      assert.equal(await input.inputValue(),'synthetic draft');
      // Dismissal restores the original layout and footer without losing draft.
      if (scenario.layoutShrinks) await page.setViewportSize({width:scenario.width,height:scenario.height});
      else await page.evaluate(()=>{delete window.visualViewport.height;delete window.visualViewport.offsetTop;window.visualViewport.dispatchEvent(new Event('resize'));});
      await page.waitForFunction(()=>!document.documentElement.classList.contains('mobile-composer-open'),null,{timeout:5000});
      assert.equal(await input.inputValue(),'synthetic draft');
      if (!scenario.embedded) assert.notEqual(await page.locator('.site-footer').evaluate(el=>getComputedStyle(el).display),'none');
      await page.evaluate(()=>window.stopMobileViewport());
    }
  } finally {await browser.close();}
});

test('opted-in inline writing controls dock without moving ordinary inputs', async () => {
  const browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{channel:'chrome'});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    await page.setContent('<style>*{box-sizing:border-box}body{margin:0}.card{margin:8px;padding:8px}'+css+'</style><div style="height:600px">history</div><form class="card" data-mobile-composer="dock"><textarea aria-label="Reply"></textarea><button type="submit">Send</button></form><input aria-label="Search" style="margin-top:30px">');
    const src=readFileSync(path.join(__dirname,'../src/utils/mobileViewport.js'),'utf8').replace(/^export /gm,'');
    await page.addScriptTag({content:'(()=>{'+src+'\nwindow.stopMobileViewport=observeMobileViewport();})();'});
    const input=page.getByRole('textbox',{name:'Reply'});await input.fill('unsent message');
    await page.evaluate(()=>{Object.defineProperty(visualViewport,'height',{configurable:true,value:500});visualViewport.dispatchEvent(new Event('resize'));});
    await page.waitForFunction(()=>document.querySelector('[data-mobile-composer-active]'));
    const rect=await input.evaluate(el=>{const bar=el.closest('[data-mobile-composer-active]'),send=bar.querySelector('button');return {bar:bar.getBoundingClientRect().bottom,send:send.getBoundingClientRect().bottom,field:el.getBoundingClientRect().bottom};});
    assert.ok(Math.abs(rect.bar-500)<=2,JSON.stringify(rect));
    assert.ok(rect.field<=500&&rect.send<=500,JSON.stringify(rect));
    await page.getByRole('textbox',{name:'Search'}).focus();
    await page.waitForFunction(()=>!document.querySelector('[data-mobile-composer-active]'));
    assert.equal(await input.inputValue(),'unsent message');
    assert.notEqual(await page.getByRole('textbox',{name:'Search'}).evaluate(el=>getComputedStyle(el).position),'fixed');
    await page.evaluate(()=>{delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'));window.stopMobileViewport();});
  } finally {await browser.close();}
});

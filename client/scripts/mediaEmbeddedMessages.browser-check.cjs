// Real production client + synthetic loopback API (requires npm run build).
// Exercise the existing messaging workspace from its actual Media route;
// there are no real messages, accounts, services or sends.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');

test('embedded Media messaging retains thread and draft controls above navigation', { timeout: 300000 }, async () => {
  const fixture = await startPwaFixture({distDirectory:process.env.OXSTEED_DIST_DIRECTORY});
  const artifacts = process.env.OXSTEED_TEST_ARTIFACTS_DIR || '/opt/cursor/artifacts';
  fs.mkdirSync(artifacts, { recursive: true });
  const screenshots = fs.mkdtempSync('/tmp/media-embedded-messages-');
  const artifactNames = {
    '1320-en': 'r2-03-media-desktop1280-second-row.png',
    '412-en': 'r2-03-media-keyboard412x500-focus.png',
    '412-nofocus-en': 'r2-03-media-keyboard412x500-nofocus.png',
    '390-en': 'r2-03-media-phone412-thread.png',
  };
  let browser;
  try {
    browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, headless: true } : { channel: 'chrome', headless: true });
    const conversation = '30000000-0000-4000-8000-000000000004';
    const other = '30000000-0000-4000-8000-000000000008';
    fixture.state.readResponses['/api/messages/conversations'] = { conversations: [{
      id: conversation, other_user_id: other, other_user_name: 'Synthetic conversation',
      customer_id: fixture.state.user.id, helper_id: other, unread_count: 0,
      last_message_preview: 'A synthetic conversation preview', last_message_at: '2026-12-21T09:00:00Z',
    }], hasMore: false };
    fixture.state.readResponses['/api/messages/conversations/' + conversation] = [];
    fixture.state.readResponses['/api/messages/guest-inquiries'] = [];
    fixture.state.readResponses['/api/media/verification'] = { publishers: [] };
    for (const scenario of [
      { width: 390, height: 844, dark: false, language: 'en' },
      { width: 412, height: 500, dark: false, language: 'en', keyboard: true },
      { width: 412, height: 500, dark: false, language: 'en', nofocus: true },
      { width: 320, height: 800, dark: true, language: 'ar' },
      { width: 701, height: 520, dark: false, language: 'en', keyboard: true },
      { width: 1023, height: 520, dark: false, language: 'en', keyboard: true },
      { width: 1320, height: 900, dark: false, language: 'en' },
    ]) {
      fixture.state.user = { ...fixture.state.user, preferred_language: scenario.language };
      const context = await browser.newContext({ viewport: { width: scenario.width, height: scenario.height }, reducedMotion: 'reduce',
        colorScheme: scenario.dark ? 'dark' : 'light' });
      await context.route('**/*', route => new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
      await context.addInitScript(({ dark, language }) => {
        localStorage.setItem('theme', dark ? 'dark' : 'light');
        localStorage.setItem('language', language);
        localStorage.setItem('oxsteed_cookie_consent', JSON.stringify({ essential:true,analytics:false,marketing:false,functional:false,version:'2026-10-13',timestamp:'2026-12-21T09:00:00Z' }));
      }, scenario);
      const page = await context.newPage();
      page.setDefaultTimeout(70000);
      page.on('pageerror',error=>console.log('Fixture page error:',error.message));
      await page.goto(fixture.origin + '/media/messages', { waitUntil: 'domcontentloaded' });
      try { await page.locator('.media-messages-page .messages-embedded-workspace').waitFor(); } catch (error) { console.log('Embedded route:', new URL(page.url()).pathname, (await page.locator('body').innerText()).slice(0, 400), fixture.state.requests.filter(r=>r.path.startsWith('/api/')).map(r=>r.path).slice(-30)); throw error; }
      await page.getByText('Synthetic conversation', { exact: true }).first().click();
      const composer = page.locator('.media-messages-page textarea:visible').last();
      await composer.waitFor();
      if (!scenario.nofocus) {
        await composer.fill('Synthetic unsent draft');
        assert.equal(await composer.inputValue(), 'Synthetic unsent draft');
      }
      await composer.evaluate(el=>el.scrollIntoView({block:'nearest',inline:'nearest'}));
      const shotKey = scenario.nofocus ? `${scenario.width}-nofocus-${scenario.language}` : `${scenario.width}-${scenario.language}`;
      const shotPath = path.join(screenshots, `${shotKey}.png`);
      await page.screenshot({ path: shotPath });
      if (artifactNames[shotKey]) {
        fs.copyFileSync(shotPath, path.join(artifacts, artifactNames[shotKey]));
      }
      assert.equal(new URL(page.url()).pathname, '/media/messages');
      const layout = await page.evaluate(() => {
        const nav = document.querySelector('.media-bottom-nav');
        const rect = [...document.querySelectorAll('.media-messages-page textarea')].filter(el => el.getBoundingClientRect().height > 0).at(-1)?.getBoundingClientRect();
        const threadPane = document.querySelector('.media-messages-page .messages-thread-pane');
        return {
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
          bottom: rect?.bottom,
          navTop: nav?.getBoundingClientRect().top,
          navVisible: getComputedStyle(nav).display !== 'none',
          threadWidth: threadPane?.getBoundingClientRect().width,
        };
      });
      assert.equal(layout.overflow, false, JSON.stringify(layout));
      if (scenario.width >= 1024) {
        const composerBox = await page.evaluate(() => {
          const pane = document.querySelector('.media-messages-page .messages-thread-pane');
          const textarea = [...document.querySelectorAll('.media-messages-page textarea')].find((el) => el.getBoundingClientRect().height > 0);
          const submit = document.querySelector('.media-messages-page .messages-composer-row button[type="submit"]')
            || document.querySelector('.media-messages-page .msg-mobile-sheet button[type="submit"]');
          const pr = pane?.getBoundingClientRect();
          const tr = textarea?.getBoundingClientRect();
          const sr = submit?.getBoundingClientRect();
          return {
            threadWidth: pr?.width,
            textareaRight: tr?.right,
            paneRight: pr?.right,
            submitRight: sr?.right,
          };
        });
        assert.ok((layout.threadWidth || 0) >= 275, JSON.stringify({ layout, composerBox }));
        assert.ok((composerBox.submitRight || 0) <= (composerBox.paneRight || 0) + 2, JSON.stringify(composerBox));
        assert.ok((composerBox.textareaRight || 0) <= (composerBox.paneRight || 0) + 2, JSON.stringify(composerBox));
        const timelineStyles = await page.evaluate(() => (
          [...document.querySelectorAll('.media-messages-page .msg-money-timeline-name')]
            .map((el) => getComputedStyle(el).whiteSpace)
        ));
        if (timelineStyles.length) {
          assert.ok(timelineStyles.every((value) => value === 'nowrap' || value === 'pre'), JSON.stringify(timelineStyles));
        }
      }
      if (scenario.width < 701 && layout.navVisible) assert.ok(layout.bottom <= layout.navTop + 1, JSON.stringify(layout));
      if (scenario.nofocus) {
        const nofocus = await page.evaluate(() => {
          const nav = document.querySelector('.media-bottom-nav');
          const textarea = [...document.querySelectorAll('.media-messages-page textarea')].find((el) => el.getBoundingClientRect().height > 0);
          const tr = textarea?.getBoundingClientRect();
          return {
            navHidden: getComputedStyle(nav).visibility === 'hidden',
            composerInView: tr ? tr.top >= 0 && tr.bottom <= innerHeight + 1 : false,
          };
        });
        assert.equal(nofocus.navHidden, true, JSON.stringify(nofocus));
        assert.equal(nofocus.composerInView, true, JSON.stringify(nofocus));
      }

      if (scenario.keyboard || (scenario.width < 701 && !scenario.nofocus)) {
        await composer.focus();
        await page.evaluate(() => {
          const viewport = window.visualViewport;
          Object.defineProperty(viewport, 'height', { configurable:true, value:innerHeight-250 });
          viewport.dispatchEvent(new Event('resize'));
        });
        // Observe the authoritative active composer, not only the shell's
        // derived class. Wait for all geometry and chrome conditions to
        // settle together, and still assert exact measured/hit-tested values.
        const snapshot=el=>{
          const bar=el.closest('[data-mobile-composer-active]'),shell=el.closest('.media-reference-shell');
          if(!bar||!shell||!document.documentElement.classList.contains('mobile-composer-open'))return null;
          const box=bar.getBoundingClientRect(),bottom=window.visualViewport.offsetTop+window.visualViewport.height;
          const button=bar.querySelector('button[type="submit"]'),f=el.getBoundingClientRect(),send=button?.getBoundingClientRect();
          const hit=(target,r)=>Boolean(r&&target?.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)));
          const nav=shell.querySelector('.media-bottom-nav'),header=shell.querySelector('.media-app-header');
          return {gap:bottom-box.bottom,fieldBottom:f.bottom,sendBottom:send?.bottom,bottom,active:bar.className,
            navVisibility:getComputedStyle(nav).visibility,headerVisibility:getComputedStyle(header).visibility,
            fieldHit:hit(el,f),sendHit:hit(button,send)};
        };
        await page.waitForFunction(()=>{
          const field=[...document.querySelectorAll('.media-messages-page textarea')].find(el=>el.closest('[data-mobile-composer-active]'));
          const shell=field?.closest('.media-reference-shell');
          return document.documentElement.classList.contains('mobile-composer-open')&&shell&&
            getComputedStyle(shell.querySelector('.media-bottom-nav')).visibility==='hidden'&&
            getComputedStyle(shell.querySelector('.media-app-header')).visibility==='hidden';
        });
        const keyboardLayout=await composer.evaluate(snapshot);
        assert.ok(keyboardLayout,'canonical active composer required');
        assert.equal(keyboardLayout.navVisibility,'hidden');
        assert.equal(keyboardLayout.headerVisibility,'hidden');
        // Reproduce a shell rerender losing only its imperatively applied
        // class. The canonical marker remains active in the same JS turn.
        const withoutDerivedClass=await composer.evaluate(el=>{
          const shell=el.closest('.media-reference-shell'),had=shell.classList.contains('media-keyboard-open');
          shell.classList.remove('media-keyboard-open');
          const nav=shell.querySelector('.media-bottom-nav'),head=shell.querySelector('.media-app-header');
          const bar=el.closest('[data-mobile-composer-active]'),box=bar.getBoundingClientRect(),bottom=visualViewport.offsetTop+visualViewport.height;
          const result={nav:getComputedStyle(nav).visibility,header:getComputedStyle(head).visibility,gap:bottom-box.bottom};
          if(had)shell.classList.add('media-keyboard-open');
          return result;
        });
        assert.deepEqual({nav:withoutDerivedClass.nav,header:withoutDerivedClass.header},{nav:'hidden',header:'hidden'},JSON.stringify({width:scenario.width,...withoutDerivedClass}));
        assert.ok(Math.abs(withoutDerivedClass.gap)<=2,JSON.stringify(withoutDerivedClass));
        console.log('keyboard geometry',JSON.stringify({width:scenario.width,height:scenario.height,...keyboardLayout}));
        assert.ok(Math.abs(keyboardLayout.gap)<=2,JSON.stringify(keyboardLayout));
        assert.ok(keyboardLayout.fieldBottom<=keyboardLayout.bottom+2,JSON.stringify(keyboardLayout));
        assert.ok(keyboardLayout.sendBottom<=keyboardLayout.bottom+2,JSON.stringify(keyboardLayout));
        assert.equal(keyboardLayout.fieldHit,true,JSON.stringify(keyboardLayout));
        assert.equal(keyboardLayout.sendHit,true,JSON.stringify(keyboardLayout));
        assert.equal(await composer.inputValue(),'Synthetic unsent draft');
        await page.evaluate(() => { delete window.visualViewport.height; window.visualViewport.dispatchEvent(new Event('resize')); });
        // The resize observer and CSS :has() invalidation need not settle in
        // the same frame. Observe restored geometry, chrome and markers in
        // one browser snapshot instead of sampling between separate waits.
        const restored=await page.waitForFunction(expectNav=>{
          const root=document.documentElement,shell=document.querySelector('.media-reference-shell');
          if(!shell)return false;
          const header=shell.querySelector('.media-app-header'),nav=shell.querySelector('.media-bottom-nav');
          if(!header||!nav)return false;
          const state={
            open:root.classList.contains('pwa-keyboard-open')||root.classList.contains('mobile-composer-open')||
              Boolean(document.querySelector('.media-keyboard-open'))||Boolean(document.querySelector('.media-messages-page [data-mobile-composer-active]')),
            header:getComputedStyle(header).visibility,nav:getComputedStyle(nav).visibility,
            height:window.visualViewport.height,layoutHeight:innerHeight,
          };
          return !state.open&&Math.abs(state.height-state.layoutHeight)<=2&&state.header==='visible'&&
            (!expectNav||state.nav==='visible') ? state : false;
        },scenario.height>520,{timeout:5000});
        const restoredState=await restored.jsonValue();
        await restored.dispose();
        assert.equal(restoredState.open,false);
        assert.equal(restoredState.header,'visible');
        assert.ok(Math.abs(restoredState.height-restoredState.layoutHeight)<=2,JSON.stringify(restoredState));
        if(scenario.height>520)assert.equal(restoredState.nav,'visible');
        assert.equal(await composer.inputValue(),'Synthetic unsent draft');
        assert.equal(new URL(page.url()).pathname,'/media/messages');
      }

      assert.equal(fixture.state.writes.includes('/api/messages/conversations/' + conversation), false);
      await context.close();
    }
    console.log('Embedded messaging screenshots: ' + screenshots);
  } finally { await browser?.close(); await fixture.close(); }
});

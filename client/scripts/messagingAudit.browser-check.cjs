// node --test scripts/messagingAudit.browser-check.cjs (installed Chrome, no API server)
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright-core');
const { build } = require('esbuild');
const src = path.resolve(__dirname, '../src');
const read = name => readFileSync(path.join(src, name), 'utf8');
let browser, js, css;
before(async () => {
  const routes = [...read('App.jsx').matchAll(/<Route path="(\/(?:helper\/)?messages[^"]*)"[^\n]*?<RouteErrorBoundary><(\w+) /g)];
  assert.equal(routes.length, 7);
  const modules = [...new Set(routes.map(m => m[2]))];
  const workspace = read('pages/BusinessHubPage.jsx').match(/<MessagingWorkspace key=\{workspaceScopeKey\}[^>]*embedded \/>/)?.[0];
  assert.ok(workspace && read('App.jsx').includes('path="/business/:businessId/workspace/:tab"'));
  const files = await build({
    entryPoints: [path.join(__dirname, 'messagingAudit.fixture.jsx')], bundle: true, write: false, outdir: 'unused',
    preserveSymlinks: true, minify: true, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({VITE_DELIVERY_ASSIGNMENT_CHAT_INBOX_ENABLED:'true'}) },
    mainFields: ['browser', 'main', 'module'], loader: { '.js': 'jsx' }, logLevel: 'silent',
    plugins: [{ name: 'synthetic', setup(b) {
      b.onLoad({ filter: /locales\/(en|ar|fr)\.json$/ }, args => {
        const all = JSON.parse(readFileSync(args.path, 'utf8'));
        const selected = Object.fromEntries(Object.entries(all).filter(([key]) =>
          /^(msg|messages|helperProfile|common|partsList|disputes|toolRentals|delivery)/.test(key)));
        return { loader: 'json', contents: JSON.stringify(selected) };
      });
      b.onResolve({ filter: /^(mounted-message-routes|.*\/(AuthContext|useAuth|useSocket|axios|Navbar|Footer|PageMeta)(\.jsx?)?)$/ },
        args => ({ path: path.basename(args.path).split('.')[0], namespace: 'fixtures' }));
      b.onLoad({ filter: /.*/, namespace: 'fixtures' }, ({ path: id }) => ({
        loader: 'jsx', resolveDir: src, contents: ({
          'mounted-message-routes': modules.map(m => `import ${m} from './pages/${m}';`).join('\n')
            + `
               import MessagingWorkspace from './components/messaging/MessagingWorkspace';
               import DisputeDetail from './pages/disputes/DisputeDetail';
               import RentalDisputesPanel from './components/RentalDisputesPanel';
               function RentalFixture(){return <RentalDisputesPanel booking={{id:4,status:'returned'}} isOwner currentUserId={window.user.id}/>;}
               import { useParams } from 'react-router-dom';
               function MerchantMessages() {
                 const { businessId: bizId } = useParams();
                 const workspaceScopeKey = JSON.stringify([window.user.id, bizId]);
                 return ${workspace};
               }`
            + "export default [['/disputes/:id', DisputeDetail],['/rental-fixture',RentalFixture],['/business/:businessId/workspace/messages', MerchantMessages]," + routes.map(m => `['${m[1]}', ${m[2]}]`).join(',') + ']',
          useAuth: 'export function useAuth(){return {user:window.user}}',
          AuthContext: 'export function useAuth(){ return {user: window.user, hasHelperAccess: window.user.id==="provider"} }',
          useSocket: 'export function subscribeSocketReconnect(fn){window.socket.on("reconnect", fn);return () => window.socket.off("reconnect", fn)} export function useSocket(){return {socket: window.socket, joinConversation() {}, leaveConversation() {}, connected:true}}',
          axios: 'export default new Proxy({}, {get: (_,key) => window.api[key]})',
          Navbar: 'export default () => <nav className="ox-navbar" style={{flex:"0 0 56px"}}/>',
          Footer: 'export default () => <footer className="site-footer">Footer</footer>',
          PageMeta: 'export default () => null',
        })[id],
      }));
    } }],
  });
  js = files.outputFiles.find(f => f.path.endsWith('.js')).text;
  css = '*{box-sizing:border-box}body,h2,h3,p{margin:0}button,input{font:inherit}button{border:none}svg{max-width:20px;max-height:20px}'
    + read('index.css').replace(/^@.*$/gm, line => /^@(import|config)/.test(line) ? '' : line)
    + files.outputFiles.find(f => f.path.endsWith('.css')).text;
  browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), headless: true });
});
after(() => browser?.close());
async function open(t, route, width, height, rtl = false, pair = {}) {
  const page = await browser.newPage({ viewport: { width, height } });
  t.after(() => page.close());
  page.setDefaultTimeout(7000);
  page.on('pageerror', err => console.error(err.message.slice(0, 250)));
  const self = route.startsWith('/helper') ? 'helper' : 'customer';
  pair[self] = page;
  await page.exposeFunction('relay', (event, data) => {
    const other = pair[self === 'helper' ? 'customer' : 'helper'];
    if (other && !other.isClosed()) return other.evaluate(([e, d]) => window.receive(e, d), [event, data]);
  });
  await page.route('**/*', r => r.request().isNavigationRequest() && r.request().url() === 'https://fixture.invalid' + route
    ? r.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="${rtl ? 'ar' : route.includes('?fr') ? 'fr' : 'en'}" dir="${rtl ? 'rtl' : 'ltr'}" class="${rtl ? 'dark' : ''}"><meta name="viewport" content="width=device-width"><style>${css}</style><body><div id="root"></div></body></html>` })
    : r.abort());
  await page.goto('https://fixture.invalid' + route);
  await page.addScriptTag({ content: js });
  await page.locator('.messages-page').waitFor();
  return page;
}
const actionTrigger = '.messages-thread-head [aria-haspopup="dialog"]';
const quoteButton = '[data-conversation-action="quote"]';
async function openActions(page, trigger = actionTrigger) {
  await page.locator(trigger).click();
  await page.locator('dialog.conversation-actions-sheet[open]').waitFor();
}
async function closeActions(page) {
  await page.locator('dialog.conversation-actions-sheet .conversation-actions-close').click();
  await page.locator('dialog.conversation-actions-sheet').waitFor({ state: 'detached' });
}
async function selectAction(page, id, trigger = actionTrigger) {
  await openActions(page, trigger);
  await page.locator(`[data-conversation-action="${id}"]`).click();
}

const send = '.quote-share-panel__send';
async function visible(page, selector) {
  const result = await page.locator(selector).evaluate(el => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    const vv = window.visualViewport;
    return { left, right, top, bottom, reachable: top >= vv.offsetTop && bottom <= vv.height + vv.offsetTop
      && left >= 0 && right <= innerWidth && el.contains(document.elementFromPoint((left + right)/2, (top + bottom)/2)) };
  });
  assert.ok(result.reachable, selector + JSON.stringify(result));
}
test('mobile lead overflow anchors to the actual visible viewport with browser chrome, keyboard and long actions', async t => {
  const page=await open(t,'/messages/one?lead',375,640);
  const sheet='dialog.conversation-actions-sheet[open]';
  await page.locator(actionTrigger).waitFor();
  // Headless mobile emulation has no real Android browser toolbar. Simulate
  // its large vh being 90px taller than the fixed positioning containing
  // block, while the app publishes measured viewport CSS coordinates.
  // Only substitute the legacy large-vh calculation if it still exists.
  await page.evaluate(()=>{
    for(const style of document.querySelectorAll('style')){
      if(style.textContent.includes('100vh - var(--pwa-viewport-bottom,100vh)')){
        style.textContent=style.textContent.replace('100vh - var(--pwa-viewport-bottom,100vh)','(100vh + 90px) - var(--pwa-viewport-bottom,100vh)');
      }
      // Bundled CSS may remove whitespace and the default 100vh.
      style.textContent=style.textContent.replace(/100vh\s*-\s*var\(--pwa-viewport-bottom,\s*100vh\)/g,'(100vh + 90px) - var(--pwa-viewport-bottom,100vh)');
    }
    const root=document.documentElement.style;
    root.setProperty('--pwa-viewport-top','0px');
    root.setProperty('--pwa-viewport-height','640px');
    root.setProperty('--pwa-viewport-bottom','640px');
  });
  await openActions(page);
  await page.locator(sheet+' [data-conversation-action="draft-price-list"]').waitFor();
  const measure=()=>page.locator(sheet).evaluate(el=>{
    const r=el.getBoundingClientRect(),head=el.querySelector('.conversation-actions-header').getBoundingClientRect(),body=el.querySelector('.conversation-actions-content'),style=getComputedStyle(document.documentElement);
    return {top:r.top,bottom:r.bottom,headerTop:head.top,headerBottom:head.bottom,visibleTop:parseFloat(style.getPropertyValue('--pwa-viewport-top')),visibleBottom:parseFloat(style.getPropertyValue('--pwa-viewport-bottom')),scrollHeight:body.scrollHeight,clientHeight:body.clientHeight};
  });
  for(const [top,bottom] of [[0,640],[37,510],[10,280]]){
    await page.evaluate(([top,bottom])=>{
      const root=document.documentElement.style;
      root.setProperty('--pwa-viewport-top',top+'px');root.setProperty('--pwa-viewport-bottom',bottom+'px');
      root.setProperty('--pwa-viewport-height',(bottom-top)+'px');
    },[top,bottom]);
    const r=await measure();
    assert.ok(r.top>=r.visibleTop-1&&Math.abs(r.bottom-r.visibleBottom)<=1&&r.headerTop>=r.visibleTop&&r.headerBottom<=r.visibleBottom,JSON.stringify(r));
    if(top===0&&process.env.OXSTEED_LEAD_SCREENSHOT)await page.screenshot({path:process.env.OXSTEED_LEAD_SCREENSHOT});
    await page.locator(sheet+' .conversation-actions-content').evaluate(el=>el.scrollTop=el.scrollHeight);
    const last=await page.locator(sheet+' [data-conversation-action="block"]').boundingBox();
    assert.ok(last.y+last.height<=r.visibleBottom+1,'last safety action must scroll fully into view');
    const close=await page.locator(sheet+' .conversation-actions-close').boundingBox();
    assert.ok(close.y>=r.visibleTop&&close.y+close.height<=r.visibleBottom,'close remains reachable');
  }
  await closeActions(page);
  assert.equal(await page.evaluate(()=>document.activeElement.matches('.messages-thread-head [aria-haspopup="dialog"]')),true);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:1180,height:700});
  await page.evaluate(()=>{const r=document.documentElement.style;r.setProperty('--pwa-viewport-top','0px');r.setProperty('--pwa-viewport-bottom','700px');r.setProperty('--pwa-viewport-height','700px');});
  await openActions(page);
  const desktop=await page.locator(sheet).evaluate(el=>{const b=el.getBoundingClientRect();return {transform:getComputedStyle(el).transform,x:b.x,y:b.y,w:b.width,h:b.height};});
  assert.equal(desktop.transform,'none');
  assert.ok(Math.abs(desktop.x+desktop.w/2-590)<=1&&Math.abs(desktop.y+desktop.h/2-350)<=1,JSON.stringify(desktop));
  await closeActions(page);
});
test('mobile overflow remains within measured viewport for Hiring, Guest and Business team/customer', async t=>{
  const guest='11111111-1111-4111-8111-111111111111';
  const cases=[
    ['/messages/one',actionTrigger,null],
    ['/helper/messages/guest/'+guest,'.messages-guest-card [aria-haspopup="dialog"]',null],
    ['/business/41/workspace/messages',actionTrigger,'Jamie'],
    ['/business/41/workspace/messages',actionTrigger,'Staff huddle'],
  ];
  for(const [route,trigger,row] of cases){
    const page=await open(t,route,375,640,route.includes('/guest/'));
    await page.emulateMedia({reducedMotion:'reduce'});
    if(row)await page.locator('.messages-row').filter({hasText:row}).first().click();
    await page.locator(trigger).waitFor();
    await openActions(page,trigger);
    // Open in normal layout before synthesizing an app viewport update,
    // just as browser chrome/keyboard can resize an already open sheet.
    await page.evaluate(()=>{
      Object.defineProperty(visualViewport,'height',{value:446,configurable:true});
      Object.defineProperty(visualViewport,'offsetTop',{value:24,configurable:true});
      const root=document.documentElement.style;
      root.setProperty('--pwa-viewport-top','24px');root.setProperty('--pwa-viewport-bottom','470px');
      root.setProperty('--pwa-viewport-height','446px');
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await page.waitForFunction(()=>Math.abs(document.querySelector('dialog.conversation-actions-sheet[open]').getBoundingClientRect().bottom-470)<=1);
    const rect=await page.locator('dialog.conversation-actions-sheet[open]').evaluate(el=>{
      const b=el.getBoundingClientRect(),c=el.querySelector('.conversation-actions-close').getBoundingClientRect();
      return {top:b.top,bottom:b.bottom,closeTop:c.top,closeBottom:c.bottom};
    });
    assert.ok(rect.top>=23&&Math.abs(rect.bottom-470)<=1&&rect.closeTop>=24&&rect.closeBottom<=470,route+' '+JSON.stringify(rect));
    await page.locator('.conversation-actions-content').evaluate(el=>el.scrollTop=el.scrollHeight);
    const last=await page.locator('.conversation-actions-content [data-conversation-action]').last().boundingBox();
    assert.ok(last.y+last.height<=471,route+' last action scrolls into view');
    if(row==='Staff huddle')assert.equal(await page.locator(quoteButton).count(),0,'team must not receive provider quote action');
    await closeActions(page);
    await page.close();
  }
});
async function installTypingViewport(page) {
  const source = read('utils/mobileViewport.js').replace(/^export /gm, '');
  await page.addScriptTag({content:'(()=>{'+source+'\nwindow.stopMobileViewport=observeMobileViewport();})();'});
}
async function keyboardViewport(page, height, offsetTop = 0) {
  await page.evaluate(({height,offsetTop})=>{
    Object.defineProperty(visualViewport,'height',{value:height,configurable:true});
    Object.defineProperty(visualViewport,'offsetTop',{value:offsetTop,configurable:true});
    visualViewport.dispatchEvent(new Event('resize'));
  },{height,offsetTop});
}
async function restoreKeyboardViewport(page) {
  await page.evaluate(()=>{delete visualViewport.height;delete visualViewport.offsetTop;visualViewport.dispatchEvent(new Event('resize'));});
}
test('typing focus fills the mobile keyboard viewport, restores the normal header and preserves drafts across roles', async t=>{
  const guest='11111111-1111-4111-8111-111111111111';
  for (const scenario of [
    {route:'/messages/one?lead',width:320,offset:0,height:410},
    {route:'/helper/messages/one',width:390,offset:22,height:420},
    {route:'/helper/messages/guest/'+guest,width:430,offset:32,height:450,guest:true,rtl:true},
    {route:'/business/41/workspace/messages',width:390,offset:0,height:320,row:'Staff huddle'},
    {route:'/business/41/workspace/messages',width:430,offset:0,height:350,row:'Jamie'},
  ]) {
    const page=await open(t,scenario.route,scenario.width,850,scenario.rtl);
    if(scenario.row) await page.locator('.messages-row').filter({hasText:scenario.row}).first().click();
    const header=page.locator(scenario.guest?'.messages-guest-thread-head':'.messages-thread-head');
    const composer=page.locator(scenario.guest?'.messages-guest-composer':'.msg-mobile-sheet:visible');
    const input=composer.locator('textarea:visible').first();
    const exit=header.locator('.msg-typing-focus-exit');
    const tray=page.locator(scenario.guest?'.messages-guest-quick-section':'.msg-mobile-quick-disclosure');
    await input.waitFor();
    await installTypingViewport(page);
    assert.equal(await exit.isVisible(),false);
    const calls=await header.locator('.inbox-call').count();
    if(scenario.guest||scenario.row)assert.equal(calls,0);
    const controlsBefore=await composer.locator('button[type=submit],input[type=file]').count();
    await input.fill('Keep this unsent draft');
    assert.equal(await exit.isVisible(),false,'hardware keyboard/focus alone must not compact layout');
    await keyboardViewport(page,scenario.height,scenario.offset);
    await exit.waitFor({state:'visible'});
    const g=await composer.evaluate((el)=>{
      const header=el.closest('.messages-thread,.messages-guest-card').querySelector('.messages-thread-head,.messages-guest-thread-head');
      const bar=el.getBoundingClientRect(),h=header.getBoundingClientRect(),field=el.querySelector('textarea').getBoundingClientRect();
      const history=el.closest('.messages-thread,.messages-guest-card').querySelector('.messages-thread-scroll,.messages-guest-scroll').getBoundingClientRect();
      return {top:h.top,headerHeight:h.height,bottom:bar.bottom,fieldTop:field.top,fieldBottom:field.bottom,history:history.height,viewportBottom:visualViewport.offsetTop+visualViewport.height,viewportTop:visualViewport.offsetTop,
        children:[...el.closest('.messages-thread,.messages-guest-card').children].map(x=>[x.className,x.getBoundingClientRect().height]), composerChildren:[...el.children].map(x=>[x.className,x.getBoundingClientRect().height]),controls:[...header.querySelectorAll('button,a')].filter(x=>x.getClientRects().length).map(x=>({left:x.getBoundingClientRect().left,right:x.getBoundingClientRect().right,width:x.getBoundingClientRect().width}))};
    });
    assert.ok(Math.abs(g.top-g.viewportTop)<=2&&g.headerHeight<=54,JSON.stringify({scenario,g}));
    assert.ok(Math.abs(g.bottom-g.viewportBottom)<=2&&g.fieldBottom<=g.viewportBottom+2&&g.history>45,JSON.stringify({scenario,g}));
    assert.ok(g.controls.every(x=>x.left>=-1&&x.right<=scenario.width+1),JSON.stringify({scenario,g}));
    assert.equal(await tray.isVisible(),false);
    if(scenario.guest) assert.equal(await header.locator('.msg-typing-guest-label').isVisible(),true);
    if(!scenario.row)assert.equal(await page.locator('.ox-navbar').isVisible(),false);
    assert.equal(await header.locator('.inbox-call').count(),calls,'no changed call authorization');
    assert.equal(await composer.locator('button[type=submit],input[type=file]').count(),controlsBefore);
    await exit.click();
    await restoreKeyboardViewport(page);
    await exit.waitFor({state:'hidden'});
    assert.equal(await input.inputValue(),'Keep this unsent draft');
    assert.equal(await tray.isVisible(),true);
    if(scenario.guest) assert.equal(await header.locator('.msg-typing-guest-label').isVisible(),false);
    if(!scenario.row)assert.equal(await page.locator('.ox-navbar').isVisible(),true);
    assert.equal(await page.evaluate(()=>document.activeElement?.matches?.('textarea')),false);
    // A second keyboard session and normal OS dismissal restore everything too.
    await input.focus();
    await keyboardViewport(page,scenario.height,scenario.offset);
    await exit.waitFor({state:'visible'});
    await restoreKeyboardViewport(page);
    await exit.waitFor({state:'hidden'});
    assert.equal(await input.inputValue(),'Keep this unsent draft');
    await page.close();
  }
});
test('typing focus requests native fullscreen once when permitted, and releases it on exit or keyboard dismissal',async t=>{
  const page=await open(t,'/messages/one?lead',390,850);
  const input=page.locator('.msg-mobile-sheet textarea:visible');
  const exit=page.locator('.messages-thread-head .msg-typing-focus-exit');
  await input.waitFor();
  // Stub browser capability and ownership; the app uses the real observer.
  // This exercises requested/rejected/exited API lifecycles, not physical OS behavior.
  await page.evaluate(()=>{
    const original=window.matchMedia.bind(window);
    window.matchMedia=(query)=>query==='(pointer: coarse)'?{matches:true}:original(query);
    Object.defineProperty(navigator,'userActivation',{configurable:true,value:{isActive:true}});
    let element=null;window.fullscreenRequests=0;window.fullscreenExits=0;window.rejectFullscreen=false;
    Object.defineProperty(document,'fullscreenEnabled',{configurable:true,get:()=>true});
    Object.defineProperty(document,'fullscreenElement',{configurable:true,get:()=>element});
    document.documentElement.requestFullscreen=async ()=>{
      window.fullscreenRequests++;if(window.rejectFullscreen)throw new Error('Not allowed');
      element=document.documentElement;document.dispatchEvent(new Event('fullscreenchange'));
    };
    document.exitFullscreen=async ()=>{window.fullscreenExits++;element=null;document.dispatchEvent(new Event('fullscreenchange'));};
  });
  await installTypingViewport(page);
  await input.fill('draft stays');
  await keyboardViewport(page,450);
  await exit.waitFor();
  await page.waitForFunction(()=>window.fullscreenRequests===1&&document.fullscreenElement===document.documentElement);
  await keyboardViewport(page,430);
  assert.equal(await page.evaluate(()=>window.fullscreenRequests),1);
  await exit.click();
  await restoreKeyboardViewport(page);
  await page.waitForFunction(()=>window.fullscreenExits===1&&!document.fullscreenElement);
  assert.equal(await input.inputValue(),'draft stays');
  await input.focus();
  await keyboardViewport(page,450);
  await page.waitForFunction(()=>window.fullscreenRequests===2);
  // A completed typing session, not a browser that collapses its keyboard on entry.
  await page.waitForTimeout(400);
  await restoreKeyboardViewport(page);
  await page.waitForFunction(()=>window.fullscreenExits===2&&!document.fullscreenElement);
  await input.focus();
  await keyboardViewport(page,450);
  await page.waitForFunction(()=>window.fullscreenRequests===3);
  // Browser's own Back/Escape exits fullscreen, and typing mode exits with it.
  await page.evaluate(()=>document.exitFullscreen());
  await restoreKeyboardViewport(page);
  await exit.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>document.activeElement?.matches?.('textarea')),false);
  await page.evaluate(()=>{window.rejectFullscreen=true;});
  await input.focus();
  await keyboardViewport(page,450);
  await exit.waitFor();
  await page.waitForFunction(()=>window.fullscreenRequests===4);
  assert.equal(await page.evaluate(()=>document.fullscreenElement),null);
  await keyboardViewport(page,430);
  assert.equal(await page.evaluate(()=>window.fullscreenRequests),4);
  await exit.click();
  await restoreKeyboardViewport(page);
  await exit.waitFor({state:'hidden'});
  await input.focus();
  await keyboardViewport(page,450);
  await exit.waitFor();
  assert.equal(await page.evaluate(()=>window.fullscreenRequests),4);
  await exit.click();
  await restoreKeyboardViewport(page);
  assert.equal(await input.inputValue(),'draft stays');
});
test('two participants can minimize, send and open a quote', async t => {
  const pair = {};
  const a = await open(t, '/helper/messages/one', 1160, 650, false, pair);
  const b = await open(t, '/messages/one', 375, 650, false, pair);
  await a.locator('.inbox-call').last().click();
  await b.locator('.inbox-call-controls button').first().click();
  for (const p of [a, b]) {
    await p.waitForFunction(() => window.peer?.connectionState === 'connected');
    assert.equal(await p.locator('dialog:modal').count(), 0);
    await p.locator('.inbox-call-toggle').click();
  }
  const input = a.locator('.messages-composer textarea:visible').first();
  await input.fill('Test chat');
  await a.locator('.messages-composer button[type=submit]:visible').first().click();
  await b.locator('.messages-bubble').getByText('Test chat', { exact: true }).first().waitFor();
  await selectAction(a, 'quote');
  await visible(a, send);
  await a.locator('dialog .inbox-call-controls button[aria-pressed]').first().click();
  assert.equal(await a.evaluate(() => tracks[0].enabled), false);
  await a.keyboard.press('Escape');
  await a.locator('dialog.chat-action-dialog').waitFor({ state: 'detached' });
  assert.equal(await a.evaluate(selector => document.activeElement.matches(selector), actionTrigger), true);
  await a.evaluate(() => go('/helper/messages'));
  await a.locator('.messages-row').first().waitFor();
  await a.evaluate(() => go('/helper/messages/two'));
  await a.locator('.messages-thread-name').filter({ hasText: 'Sky' }).first().waitFor();
  assert.match(await a.locator('.inbox-call-panel').innerText(), /Jamie/);
  await a.locator('.inbox-call-toggle').click();
  await a.waitForURL('**/helper/messages/one');
  assert.equal(await a.evaluate(() => tracks.length), 2);
  await b.locator('.inbox-end').click();
  for (const page of [a,b]) {
    await page.waitForFunction(() => peer.closed && tracks.every(track => track.stopped));
    assert.equal(await page.locator('.inbox-call-panel').count(), 0);
  }
});
test('closed V2 actions keep quick replies, drafts and keyboard-safe composer controls', async t => {
  const page = await open(t, '/messages/one', 430, 900);
  const tray = page.locator('.msg-mobile-quick-replies-v2');
  const field = page.locator('.msg-mobile-sheet textarea:visible');
  const disclosure = page.locator('.msg-mobile-quick-disclosure');
  await tray.waitFor();
  assert.equal(await tray.locator('button').count(), 3);
  await field.fill('Preserve this draft');
  await openActions(page);
  await closeActions(page);
  assert.equal(await field.inputValue(), 'Preserve this draft');
  await tray.waitFor();
  await disclosure.click();
  assert.equal(await tray.isVisible(), false);
  await disclosure.click();
  await tray.waitFor();
  await page.setViewportSize({width:430,height:390});
  await tray.waitFor({state:'hidden'});
  await visible(page, '.msg-mobile-sheet textarea:visible');
  await visible(page, '.msg-mobile-sheet button[type=submit]:visible');
  assert.equal(await field.inputValue(), 'Preserve this draft');
  await page.setViewportSize({width:430,height:900});
  await tray.waitFor();
  assert.equal(await field.inputValue(), 'Preserve this draft');
});
test('V2 closed regular thread keeps compact hero, accessible theme colors and authorized PDF tile', async t => {
  for (const route of ['/helper/messages/one','/messages/one']) {
    const page = await open(t, route, 430, 900);
    const hero = page.locator('.msg-thread-hero--no-job');
    await hero.waitFor();
    assert.equal(await hero.locator('.msg-thread-hero__toggle').getAttribute('aria-expanded'), 'false');
    assert.equal(await hero.locator('.msg-thread-hero__line,.msg-thread-hero__actions').count(),0);
    assert.ok((await hero.boundingBox()).height <= 60, 'default hero is one compact strip');
    await hero.locator('.msg-thread-hero__toggle').click();
    await hero.locator('.msg-thread-hero__line').waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem('oxs:msg-nojob-hero-collapsed')), '0');
    await hero.locator('.msg-thread-hero__toggle').click();
    assert.equal(await page.evaluate(()=>localStorage.getItem('oxs:msg-nojob-hero-collapsed')), '1');
    const signedPdf='https://fixture.invalid/synthetic/receipt.pdf?signature=fixture';
    await page.evaluate(url=>{
      const other=user.id==='provider'?'customer':'provider';
      for(const row of [
        {id:'color-incoming',content:'Incoming fixture',sender_id:other},
        {id:'color-own',content:'Own fixture',sender_id:user.id},
        {id:'receipt-file',content:'',sender_id:other,attachments:[{type:'application/pdf',filename:'Receipt.pdf',url,size:126976}]}
      ])receive('message:new',{conversationId:'one',message:{...row,created_at:new Date().toISOString()}});
    },signedPdf);
    const incoming=page.locator('#msg-color-incoming .messages-bubble');
    const mine=page.locator('#msg-color-own .messages-bubble');
    const tile=page.locator('#msg-receipt-file .msg-media-pdf-tile');
    await tile.waitFor();
    const colors=el=>({bg:getComputedStyle(el).backgroundColor,ink:getComputedStyle(el).color});
    assert.deepEqual(await incoming.evaluate(colors),{bg:'rgb(234, 240, 245)',ink:'rgb(23, 40, 62)'});
    assert.deepEqual(await mine.evaluate(colors),{bg:'rgb(255, 237, 226)',ink:'rgb(96, 37, 0)'});
    assert.match(await tile.innerText(),/Receipt.pdf/);
    assert.match(await tile.innerText(),/PDF · 124 KB/i);
    assert.equal(await page.locator('#msg-receipt-file embed,#msg-receipt-file iframe').count(),0);
    const openFile=tile.locator('.msg-media-pdf-open');
    const downloadFile=tile.locator('.msg-media-pdf-download');
    assert.equal(await openFile.getAttribute('href'),signedPdf);
    assert.equal(await openFile.getAttribute('target'),'_blank');
    assert.match(await openFile.getAttribute('rel'),/noopener/);
    assert.equal(await downloadFile.getAttribute('href'),signedPdf);
    assert.equal(await downloadFile.getAttribute('download'),'Receipt.pdf');
    await page.evaluate(()=>document.documentElement.classList.add('dark'));
    assert.deepEqual(await mine.evaluate(colors),{bg:'rgb(28, 38, 56)',ink:'rgb(255, 255, 255)'});
    await page.evaluate(()=>document.querySelector('.messages-page').classList.add('msg-a11y-high-contrast'));
    assert.deepEqual(await mine.evaluate(colors),{bg:'rgb(29, 78, 216)',ink:'rgb(255, 255, 255)'});
    assert.deepEqual(await incoming.evaluate(colors),{bg:'rgb(255, 255, 255)',ink:'rgb(17, 24, 39)'});
  }
});
test('French 320px closed V2 thread keeps full receipt filename and compact localized hero', async t => {
  const page=await open(t,'/messages/one?fr',320,640);
  const hero=page.locator('.msg-thread-hero--no-job.is-collapsed');
  await hero.waitFor();
  assert.match(await hero.innerText(),/Aucune tâche liée/);
  const noJob=await hero.boundingBox(),scroll=await page.locator('.messages-thread-scroll').boundingBox();
  assert.ok(noJob.height<=64,JSON.stringify(noJob));
  assert.ok(scroll.y>=noJob.y+noJob.height-2,JSON.stringify({noJob,scroll}));
  await page.evaluate(()=>receive('message:new',{conversationId:'one',message:{id:'narrow-receipt',sender_id:'provider',created_at:new Date().toISOString(),content:'Hi! I’ve finished the shelves. Here’s the receipt.',attachments:[{type:'application/pdf',filename:'Receipt.pdf',url:'https://fixture.invalid/receipt.pdf',size:126976}]}}));
  const tile=page.locator('#msg-narrow-receipt .msg-media-pdf-tile');
  await tile.waitFor();
  const metrics=await tile.evaluate(el=>{
    const title=el.querySelector('strong'),meta=el.querySelector('.msg-media-pdf-info > span'),download=el.querySelector('.msg-media-pdf-download');
    return {height:el.getBoundingClientRect().height,titleWidth:title.clientWidth,titleTextWidth:title.scrollWidth,metaWidth:meta.clientWidth,metaTextWidth:meta.scrollWidth,downloadWidth:download.getBoundingClientRect().width};
  });
  assert.ok(metrics.height<=68&&metrics.titleWidth>=metrics.titleTextWidth&&metrics.metaWidth>=metrics.metaTextWidth&&metrics.downloadWidth>=44,JSON.stringify(metrics));
  await hero.locator('.msg-thread-hero__toggle').click();
  assert.match(await page.locator('.msg-thread-hero--no-job').innerText(),/Aucune tâche liée/);
  await page.locator('.msg-thread-hero__line').waitFor();
});
test('portrait quote submit', async t => {
  const a = await open(t, '/helper/messages/one', 375, 667);
  await selectAction(a, 'quote');
  await a.locator('.quote-share-panel__tabs button').last().click();
  await visible(a, send);
});
test('quote actions remain above a simulated keyboard', async t => {
  const page = await open(t, '/helper/messages/one', 320, 568);
  await selectAction(page, 'quote');
  await page.locator('.quote-share-panel__tabs button').last().click();
  await page.locator('.quote-share-panel__line input').first().fill('test work');
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { value: 263, configurable: true });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await visible(page, send);
  await page.locator(send).click();
  assert.equal(await page.locator('.quote-share-panel__line input').last().evaluate(el => document.activeElement === el), true);
  await page.locator('.quote-share-panel__line input').last().fill('12');
  await page.evaluate(() => { window.failShare = true; });
  await page.locator(send).evaluate(el => { el.click(); el.click(); });
  await page.locator('.quote-share-panel__error').waitFor();
  assert.equal(await page.evaluate(() => shares.length), 1);
  await page.evaluate(() => { window.failShare = false; });
  await page.locator(send).click();
  await page.locator('.messenger-quote-card__title').waitFor();
  const ids = await page.evaluate(() => shares.map(s => s.clientRequestId));
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
  assert.equal(await page.locator('.messenger-quote-card').count(), 1);
});
test('Arabic dark mode, rotation, short desktop, zoom and long quote', async t => {
  const page = await open(t, '/helper/messages/one', 375, 667, true);
  await selectAction(page, 'quote');
  await page.locator('.quote-share-panel__tabs button').last().click();
  const input = page.locator('.quote-share-panel__line input').first();
  await input.fill('Synthetic draft');
  for (let i = 0; i < 7; i++) await page.locator('.quote-share-panel__add-line').click();
  for (const [width,height] of [[640,320],[1180,400],[320,568]]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => document.querySelector('dialog').offsetWidth === innerWidth);
    await visible(page, send);
    assert.equal(await input.inputValue(), 'Synthetic draft');
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await visible(page, send);
  await page.keyboard.press('Escape');
  await page.locator(actionTrigger).waitFor();
});
test('guest inquiry uses scoped quote actions and no direct call action', async t => {
  const id = '11111111-1111-4111-8111-111111111111';
  const page = await open(t, '/helper/messages/guest/' + id, 375, 640);
  await selectAction(page, 'quote', '.messages-guest-card [aria-haspopup="dialog"]');
  await page.locator('.quote-share-panel__tabs button').last().click();
  await page.locator('.quote-share-panel__line input').first().fill('Test work');
  await page.locator('.quote-share-panel__line input').last().fill('12');
  await page.locator(send).click();
  await page.locator('.messenger-quote-card').first().waitFor();
  assert.equal(await page.evaluate(() => shares[0].guestSessionId), id);
  assert.equal(await page.locator('.inbox-call').count(), 0);
});
test('decline, denial, audio retry, network recovery and lost permission', async t => {
  const pair = {};
  const a = await open(t, '/helper/messages/one', 375, 667, false, pair);
  const b = await open(t, '/messages/one', 1100, 700, false, pair);
  await openActions(b);
  assert.equal(await b.locator(quoteButton).count(), 0);
  await closeActions(b);
  const call = a.locator('.inbox-call').first();
  await call.click();
  await b.locator('.inbox-end').click();
  await call.waitFor();
  assert.equal(await a.evaluate(() => tracks.length), 0);
  await a.evaluate(() => { window.denied = true; });
  await call.click();
  await b.locator('.inbox-call-controls button').first().click();
  await call.waitFor();
  await a.evaluate(() => { window.denied = false; });
  await call.click();
  await b.locator('.inbox-call-controls button').first().click();
  await a.waitForFunction(() => window.peer?.connectionState === 'connected');
  await a.evaluate(() => {
    receive('call:signal', { id: 'fixture', type: 'accept' });
    peer.connectionState = 'disconnected';
    peer.onconnectionstatechange();
  });
  await a.getByText(/Connecting…/).first().waitFor();
  await a.evaluate(() => peer.connect());
  assert.equal(await a.evaluate(() => tracks.length), 1);
  await a.evaluate(() => tracks[0].dispatchEvent(new Event('ended')));
  await b.waitForFunction(() => peer.closed && tracks.every(track => track.stopped));
  await call.waitFor();
});
test('customer payment needs eligibility and retries with one key after a missing receipt', async t => {
  const page = await open(t, '/messages/one', 375, 667);
  await page.locator('.inbox-call').first().waitFor();
  await page.evaluate(() => receive('message:new', { conversationId: 'one', message: {
    id: 'quote', sender_id: 'provider', content: '[quote:helper|fixture|none|sent|1200|Test||v1]',
    created_at: new Date().toISOString(),
  } }));
  await page.getByText('Pay with OxSteed Credit', { exact: true }).first().click();
  const confirm = page.locator('dialog .artifact-btn.primary');
  assert.equal(await confirm.isDisabled(), true);
  await page.evaluate(() => { window.eligible = true; });
  await page.locator('dialog').getByText('Retry').click();
  await confirm.click();
  await page.locator('dialog .artifact-error').waitFor();
  await confirm.click();
  const keys = await page.evaluate(() => payments);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  assert.ok(keys[0]);
  await visible(page, 'dialog .artifact-btn.primary');
});
test('isolation: guest timeline rejects unrelated profile traffic', async t => {
  const id = '11111111-1111-4111-8111-111111111111';
  const page = await open(t, '/helper/messages/guest/' + id, 375, 640);
  await page.locator('.messages-guest-thread').waitFor();
  await page.evaluate(guestSessionId => {
    const message = { id: 'different', content: 'Other thread' };
    receive('profile_chat:new_message', { conversationId: 'two', message });
    receive('guest_chat:message', { guestSessionId: 'foreign', message });
    receive('profile_chat:new_message', { guestSessionId, message: { id: 'matching', content: 'For this guest' } });
  }, id);
  await page.getByText('For this guest', { exact: true }).first().waitFor();
  assert.doesNotMatch(await page.locator('.messages-guest-thread').innerText(), /Other thread/);
});
test('two socket channels update the unread count once and preserve the newest preview', async t => {
  const page = await open(t, '/messages/one', 1200, 720);
  const row = page.locator('.messages-row').filter({ hasText: 'Sky' }).first();
  await row.waitFor();
  const deliver = (id, content, stamp, channel) => page.evaluate(([id, content, stamp, channel]) =>
    receive(channel, { conversationId: 'two', message: { id, sender_id: 'third', content, created_at: stamp } }),
  [id, content, stamp, channel]);
  await deliver('m2', 'Newest', '2026-01-03', 'message:new');
  await row.getByText('Newest').waitFor();
  await deliver('m2', 'Newest', '2026-01-03', 'profile_chat:new_message');
  await deliver('m1', 'Earlier', '2026-01-02', 'message:new');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await row.locator('.messages-unread').innerText(), '2');
  assert.match(await row.innerText(), /Newest/);
});
test('search does not copy private text into the address bar and drafts survive switching', async t => {
  const page = await open(t, '/messages/one', 1200, 720);
  const composer = page.locator('.messages-composer textarea:visible').first();
  await composer.fill('Draft one');
  // The composer saves synchronously to the signed-in account/thread key.
  // Prove the actual persisted draft before navigation, not just the DOM.
  const key = 'oxs:msg-draft:v2:'+JSON.stringify(['customer',null,'one']);
  await page.waitForFunction(k=>localStorage.getItem(k)==='Draft one',key);
  const search = page.locator('.messages-search input').first();
  await search.fill('Sky');
  await page.locator('.messages-row').filter({ hasText: 'Sky' }).first().click();
  await page.waitForURL('**/messages/two*');
  assert.equal(new URL(page.url()).searchParams.has('q'), false);
  // The URL changes before React commits the keyed composer. Wait for the
  // mounted destination and then the restored draft; never skip the exact
  // value or account-scoped persistence assertions.
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('.messages-composer textarea')).some(e=>e.getClientRects().length&&e.value===''));
  assert.equal(await composer.inputValue(), '');
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),'Draft one');
  await page.goBack();
  await page.waitForURL('**/messages/one*');
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('.messages-composer textarea')).some(e=>e.getClientRects().length&&e.value==='Draft one'));
  assert.equal(await composer.inputValue(), 'Draft one');
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),'Draft one');
  await page.waitForFunction(()=>document.querySelector('.messages-search input')?.value==='Sky');
  assert.equal(await search.inputValue(), 'Sky');
});
test('in-thread search uses a private body, Escape closes just search', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  await page.locator('.inbox-call').first().waitFor();
  await page.evaluate(() => {
    const post = api.post.bind(api);
    api.post = async (url, data) => {
      if (url.endsWith('/search')) window.searchRequest = { url, data };
      return post(url, data);
    };
  });
  await page.keyboard.press('Control+f');
  await page.locator('.msg-thread-search input').fill('fixture phrase');
  await page.waitForFunction(() => window.searchRequest?.data.q === 'fixture phrase');
  assert.equal(await page.evaluate(() => searchRequest.url), '/messages/conversations/one/search');
  await page.keyboard.press('Escape');
  await page.locator('.msg-thread-search').waitFor({ state: 'detached' });
  assert.equal(new URL(page.url()).pathname, '/messages/one');
});
test('unrelated own echo does not replace a pending send or duplicate its acknowledgment', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  await page.locator('.inbox-call').first().waitFor();
  await page.evaluate(() => {
    const original = api.post;
    api.post = async (url, body) => {
      if (!url.endsWith('/one')) return original(url, body);
      const deliver = message => receive('message:new', { conversationId: 'one', message });
      const sent = { id: 'mine', content: body.content, sender_id: user.id,
        client_message_id: body.clientMessageId, created_at: new Date().toISOString() };
      deliver({ ...sent, id: 'other', content: 'Other device', client_message_id: 'other-device' });
      await new Promise(resolve => { window.confirmPending = resolve; });
      deliver(sent);
      deliver(sent);
      return { data: sent };
    };
  });
  await page.locator('.messages-composer textarea:visible').first().fill('Pending here');
  await page.locator('.messages-composer button[type=submit]:visible').first().click();
  await page.locator('.messages-bubble').filter({ hasText: 'Other device' }).waitFor();
  const mine = page.locator('.messages-bubble').filter({ hasText: 'Pending here' });
  assert.equal(await mine.count(), 1);
  await page.evaluate(() => confirmPending());
  await page.locator('#msg-mine').waitFor();
  assert.equal(await mine.count(), 1);
});
test('busy, duplicate invite, page hide and account change release media without redial', async t => {
  const page = await open(t, '/messages/one', 375, 667);
  const call = page.locator('.inbox-call').first();
  await page.evaluate(() => { window.busy = true; });
  await call.click();
  await call.waitFor();
  assert.equal(await page.evaluate(() => tracks.length), 0);
  for (const reason of ['pagehide', 'identity']) {
    await page.evaluate(() => { window.busy = false; });
    await call.click();
    await page.evaluate(() => {
      receive('call:signal', { id: 'fixture', type: 'accept' });
      receive('call:incoming', { id: 'fixture', name: 'Duplicate' });
    });
    await page.waitForFunction(() => window.peer && !peer.closed && peer.localDescription);
    await page.evaluate(reason => {
      if (reason === 'pagehide') dispatchEvent(new Event('pagehide'));
      else { window.user = { id: 'replacement' }; go('/messages'); }
    }, reason);
    await page.waitForFunction(() => peer.closed && tracks.every(t => t.stopped));
    await page.locator('.inbox-call-panel').waitFor({ state: 'detached' });
  }
  assert.equal(await page.evaluate(() => tracks.length), 2);
});
test('reconnect fills a history gap without dropping a newer socket message or offline send', async t => {
  const page = await open(t, '/messages/one', 375, 667);
  await page.locator('.inbox-call').first().waitFor();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    dispatchEvent(new Event('offline'));
    const get = api.get;
    api.get = async (url, options) => {
      if (url.endsWith('/one') && options?.params?.limit > 1) {
        await new Promise(resolve => { window.returnHistory = resolve; });
        return { data: [{ id: 'gap', content: 'While disconnected', sender_id: 'provider', created_at: '2026-01-02' }] };
      }
      return get(url, options);
    };
  });
  await page.locator('.msg-mobile-sheet textarea:visible').first().fill('Send when online');
  await page.locator('.msg-mobile-sheet button[type=submit]:visible').first().click();
  const queued = page.locator('.messages-bubble').filter({ hasText: 'Send when online' });
  await queued.waitFor();
  await page.evaluate(() => receive('reconnect'));
  await page.waitForFunction(() => typeof window.returnHistory === 'function');
  await page.evaluate(() => {
    receive('message:new', { conversationId: 'one', message: { id: 'live', content: 'Just arrived', sender_id: 'provider', created_at: '2026-01-03' } });
    returnHistory();
  });
  await page.locator('#msg-gap').waitFor();
  assert.equal(await page.locator('#msg-live').count(), 1);
  assert.equal(await queued.count(), 1);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    dispatchEvent(new Event('online'));
  });
  await page.locator('#msg-posted').waitFor();
  assert.equal(await queued.count(), 1);
});

async function showProof(page, verified) {
  await openActions(page);
  await page.locator(quoteButton).waitFor();
  await closeActions(page);
  await page.evaluate(verified => {
    const get = api.get;
    api.get = async (url, options) => {
      if (url === '/chat/pop/receipt') {
        if (!verified) throw new Error('Unavailable');
        return { data: { id: 'receipt', conversation_id: 'one', status: 'partially_refunded',
          amount_cents: 1200, refunded_amount_cents: 200, payment_method: 'oxsteed_credit', credit_refundable: true } };
      }
      return get(url, options);
    };
    window.refunds = [];
    const post = api.post;
    api.post = async (url, body) => {
      if (!url.endsWith('/refund')) return post(url, body);
      refunds.push({ url, ...body });
      if (window.returnReceipt) return { data: { refund: {
        id: 'posted', refundTxnId: 'posted-txn', status: 'posted', conversationId: 'one',
        popId: 'receipt', amountCents: 1000, currency: 'USD',
      } } };
      return { data: {} };
    };
    receive('message:new', { conversationId: 'one', message: {
      id: 'proof', sender_id: 'customer', content: '[pop:receipt|confirmed|1200|oxsteed_credit|none||none|none]',
      created_at: new Date().toISOString(),
    } });
  }, verified);
  await page.locator('.pop-card .artifact-card-actions').waitFor({ state: 'attached' });
}
test('a proof marker alone does not authorize a refund', async t => {
  const page = await open(t, '/helper/messages/one', 375, 667);
  await showProof(page, false);
  assert.equal(await page.locator('.pop-card button').count(), 0);
});
test('partial refund requires a posted receipt and retries only once per click with the original key', async t => {
  const page = await open(t, '/helper/messages/one', 375, 667);
  await showProof(page, true);
  await page.locator('.pop-card button').click();
  assert.equal(await page.locator('dialog input').inputValue(), '10.00');
  await page.locator('dialog textarea').fill('Fixture reason');
  const submit = page.locator('dialog button[type=submit]');
  await submit.click();
  await page.locator('dialog [role=alert]').waitFor();
  await submit.click();
  const results = await page.evaluate(() => refunds);
  assert.equal(results.length, 2);
  assert.equal(results[0].url, '/chat/payments/by-pop/refund');
  assert.ok(results[0].idempotencyKey);
  assert.equal(results[0].idempotencyKey, results[1].idempotencyKey);
  assert.equal(results[0].amountCents, 1000);
  await page.evaluate(() => { window.returnReceipt = true; });
  await submit.click();
  await page.locator('dialog.credit-refund-panel, dialog .credit-refund-panel').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => refunds[2].idempotencyKey), results[0].idempotencyKey);
});
for (const [action, actionId] of [['agreement', 'agreement'], ['proof', 'proof-of-payment']]) {
  test(action + ' rejects a missing share result, keeps the draft and reconciles a confirmed message', async t => {
    const page = await open(t, '/helper/messages/one', 320, 568);
    await selectAction(page, actionId);
    const input = page.locator('dialog input').first();
    await input.fill(action === 'agreement' ? 'Test agreement' : '10');
    await page.evaluate(() => {
      window.artifactKeys = [];
      const post = api.post;
      api.post = async (url, body, options) => {
        if (!url.endsWith('/share')) return post(url, body, options);
        artifactKeys.push(options.headers['Idempotency-Key']);
        if (artifactKeys.length === 1) return { data: {} };
        return { data: { [url.includes('agreements') ? 'agreement' : 'pop']: { id: 'artifact' },
          message: { id: 'artifact', sender_id: user.id, content: 'Shared fixture', created_at: new Date().toISOString() } } };
      };
    });
    const selector = 'dialog .artifact-btn.primary';
    await visible(page, selector);
    await page.locator(selector).click();
    await page.locator('dialog [role=alert]').waitFor();
    assert.ok(await input.inputValue());
    await page.locator(selector).click();
    await page.locator('#msg-artifact').waitFor();
    const keys = await page.evaluate(() => artifactKeys);
    assert.ok(keys[0]);
    assert.equal(keys[0], keys[1]);
  });
}

test('payment request rejects a fractional cent, focuses amount and preserves its retry key', async t => {
  const page = await open(t, '/helper/messages/one', 375, 667);
  await selectAction(page, 'request-payment');
  await page.evaluate(() => {
    window.paymentRequests = [];
    const post = api.post;
    api.post = async (url, data) => {
      if (!url.endsWith('/request')) return post(url, data);
      paymentRequests.push(data);
      return { data: {} };
    };
  });
  const amount = page.locator('dialog input[type=number]');
  const sendRequest = page.locator('dialog .artifact-btn.primary');
  await amount.fill('10.005');
  await sendRequest.click();
  assert.equal(await amount.evaluate(el => el === document.activeElement), true);
  assert.equal(await page.evaluate(() => paymentRequests.length), 0);
  await amount.fill('10.05');
  await sendRequest.click();
  await page.locator('dialog [role=alert]').waitFor();
  await sendRequest.click();
  const attempts = await page.evaluate(() => paymentRequests);
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].amountCents, 1005);
  assert.ok(attempts[0].idempotencyKey);
  assert.equal(attempts[0].idempotencyKey, attempts[1].idempotencyKey);
});

const shopRoute = '/business/41/workspace/messages';
const merchantRow = page => page.locator('.messages-row').filter({ hasText: 'Jamie' }).first();
test('merchant viewer can inspect an authorized order without reply, quote or personal mark-all controls', async t => {
  const page = await open(t, shopRoute + '?viewer', 1190, 700);
  await merchantRow(page).click();
  const rail = page.locator('.msg-order-rail');
  await rail.getByText(/Fixture plate/).waitFor();
  assert.match(await rail.innerText(), /HTG/);
  assert.equal(await page.locator('.provider-messenger-toolbar, .messages-composer textarea, .msg-mobile-sheet textarea').count(), 0);
  if (await page.locator(actionTrigger).count()) { await openActions(page); assert.equal(await page.locator(quoteButton).count(), 0); await closeActions(page); }
  assert.equal(await page.locator('.msg-list-mark-read-btn').count(), 0);
  assert.equal(await page.evaluate(() => merchant.posts.length), 0);
});
test('merchant active inbox can reach the 101st thread and send a team message on mobile', async t => {
  const page = await open(t, shopRoute + '?pages', 375, 667);
  await merchantRow(page).waitFor();
  const more = page.locator('.messages-archive-more');
  assert.equal(await more.count(), 1);
  const last = page.locator('.messages-row').filter({ hasText: 'Staff huddle' });
  assert.equal(await page.locator('.messages-row').count(), 50);
  assert.equal(await last.count(), 0);
  await more.click();
  await page.waitForFunction(() => document.querySelectorAll('.messages-row').length === 100);
  assert.equal(await last.count(), 0);
  assert.equal(await more.isEnabled(), true);
  await more.click();
  await last.waitFor();
  assert.equal(await page.locator('.messages-row').count(), 101);
  await more.waitFor({state: 'detached'});
  assert.deepEqual(await page.evaluate(() => merchant.regularRequests.map(({offset,limit})=>[offset,limit])), [[0,50],[50,50],[100,50]]);
  assert.deepEqual(await page.evaluate(() => merchant.guestRequests.map(({business_id,offset,limit})=>[String(business_id),offset,limit])), [['41',0,50]]);
  await last.click();
  const composer = page.locator('.msg-mobile-sheet textarea:visible');
  await composer.fill('Staff fixture');
  await page.locator('.msg-mobile-sheet button[type=submit]').click();
  await page.locator('#msg-shop-post').waitFor();
  assert.equal(await page.evaluate(() => merchant.posts[0].url), '/businesses/41/messages/staff');
  assert.equal(await page.locator('.msg-order-rail, .provider-messenger-toolbar').count(), 0);
  if (await page.locator(actionTrigger).count()) { await openActions(page); assert.equal(await page.locator(quoteButton).count(), 0); await closeActions(page); }
});
test('merchant scoped guest inbox keeps an independent page cursor after regular threads are exhausted', async t => {
  const page = await open(t, shopRoute + '?guestPages', 375, 667);
  const first = page.locator('.messages-row').filter({ hasText: 'Guest fixture 0' });
  const last = page.locator('.messages-row').filter({ hasText: 'Guest fixture 50' });
  const more = page.locator('.messages-archive-more');
  await first.waitFor();
  assert.equal(await page.locator('.messages-row').count(), 52);
  assert.equal(await last.count(), 0);
  await more.click();
  await last.waitFor();
  assert.equal(await page.locator('.messages-row').count(), 53);
  await more.waitFor({state: 'detached'});
  assert.deepEqual(await page.evaluate(() => merchant.regularRequests.map(({offset,limit})=>[offset,limit])), [[0,50]]);
  assert.deepEqual(await page.evaluate(() => merchant.guestRequests.map(({business_id,offset,limit})=>[String(business_id),offset,limit])), [['41',0,50],['41',50,50]]);
});
test('merchant order update clears stale details and never marks a background refresh read', async t => {
  const page = await open(t, shopRoute, 375, 667);
  await merchantRow(page).click();
  await page.locator('.msg-order-rail').waitFor();
  await page.evaluate(() => {
    merchant.rail = { state: 'multiple' };
    receive('food:order:updated', { business_id: 41, order_id: 'order1' });
  });
  await page.waitForFunction(() => merchant.reads.length > 1);
  await page.locator('.msg-order-rail').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => merchant.reads.at(-1).markRead), false);
});
test('merchant socket refresh ignores another business and removes controls after reply access changes', async t => {
  const page = await open(t, shopRoute, 1180, 640);
  await merchantRow(page).click();
  await openActions(page);
  await page.locator(quoteButton).waitFor();
  await page.evaluate(() => receive('business_inbox:message', { business_id: 55, conversation_id: 'counter' }));
  await page.waitForTimeout(200); // exceed the business event coalescing window
  assert.equal(await page.evaluate(() => merchant.reads.length), 1);
  await page.evaluate(() => {
    merchant.canReply = false;
    receive('business_inbox:message', { business_id: 41, conversation_id: 'counter' });
  });
  await page.locator(quoteButton).waitFor({ state: 'detached' });
  await openActions(page);
  assert.equal(await page.locator(quoteButton).count(), 0, 'lost reply access removes work tools even after reopening');
  await closeActions(page);
  assert.equal(await page.locator('.messages-composer textarea:visible').count(), 0);
});

test('merchant mobile sends the upload key for the selected customer and keeps signed links out of the request', async t => {
  const page = await open(t, shopRoute, 375, 667);
  await merchantRow(page).click();
  const sheet = page.locator('.msg-mobile-sheet');
  await sheet.locator('input[type=file]').first().setInputFiles({
    name: 'fixture.pdf', mimeType: 'application/pdf', buffer: Buffer.from('synthetic'),
  });
  await sheet.getByText('fixture.pdf').first().waitFor();
  await sheet.locator('button[type=submit]').click();
  await page.waitForFunction(() => merchant.posts.length > 0);
  const [post] = await page.evaluate(() => merchant.posts);
  assert.equal(post.url, '/businesses/41/messages/counter');
  assert.equal(post.body.attachments[0].file_key, 'chat-attachments/c-one/b-41/c-counter/' + 'a'.repeat(32) + '.pdf');
  assert.equal(post.body.attachments[0].file_url, undefined);
});


test('voice recording cancel stops the microphone and ignores a delayed recorder stop', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  const recorder = page.locator('.msg-voice-recorder:visible').first();
  await recorder.locator('.msg-voice-record-button').click();
  await recorder.locator('.msg-voice-dot').waitFor();
  await recorder.getByRole('button', { name: 'Cancel recording' }).click();
  await recorder.locator('.msg-voice-record-button').waitFor();
  await page.waitForFunction(() => tracks.length === 1 && tracks.every(track => track.stopped));
  assert.equal(await page.evaluate(() => voiceMedia.recorders[0].state), 'inactive');
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.msg-voice-recorder.preview').count(), 0);
});


async function recordPreview(page) {
  const recorder = page.locator('.msg-voice-recorder:visible').first();
  await recorder.locator('.msg-voice-record-button').click();
  await recorder.locator('.msg-voice-dot').waitFor();
  if (await recorder.locator('xpath=ancestor::*[contains(@class,"msg-mobile-sheet")]').count()) await page.waitForTimeout(1100);
  await recorder.getByRole('button', { name: 'Stop recording' }).click();
  const preview = page.locator('.msg-voice-recorder.preview:visible').first();
  await preview.getByRole('button', { name: 'Attach voice note' }).waitFor();
  return preview;
}

test('voice permission pending is single-flight and late permission after thread change releases mic', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  await page.evaluate(() => { voiceMedia.deferMic = true; });
  const record = page.locator('.msg-voice-record-button:visible').first();
  await record.evaluate(button => { button.click(); button.click(); });
  await page.waitForFunction(() => typeof voiceMedia.releaseMic === 'function');
  assert.equal(await page.evaluate(() => voiceMedia.permissionRequests), 1);
  await page.getByRole('button', { name: 'Cancel recording' }).first().waitFor();
  await page.evaluate(() => go('/messages/two'));
  await page.locator('.messages-thread-name').filter({ hasText: 'Sky' }).first().waitFor();
  await page.evaluate(() => voiceMedia.releaseMic());
  await page.waitForFunction(() => tracks.length === 1 && tracks.every(track => track.stopped));
  assert.equal(await page.evaluate(() => voiceMedia.recorders.length), 0);
  assert.equal(await page.locator('.msg-voice-recorder.preview').count(), 0);
});

test('voice recorder start and runtime errors release tracks and allow a clean retry', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  const recorder = page.locator('.msg-voice-recorder:visible').first();
  await page.evaluate(() => { voiceMedia.failStart = true; });
  await recorder.locator('.msg-voice-record-button').click();
  await recorder.getByRole('alert').filter({ hasText: 'Voice note: Failed' }).waitFor();
  assert.equal(await page.evaluate(() => tracks.every(track => track.stopped)), true);
  await page.evaluate(() => { voiceMedia.failStart = false; });
  await recorder.locator('.msg-voice-record-button').click();
  await recorder.locator('.msg-voice-dot').waitFor();
  await page.evaluate(() => voiceMedia.recorders.at(-1).onerror?.());
  await recorder.getByRole('alert').filter({ hasText: 'Voice note: Failed' }).waitFor();
  assert.equal(await page.evaluate(() => tracks.every(track => track.stopped)), true);
  await recorder.locator('.msg-voice-record-button').click();
  await recorder.locator('.msg-voice-dot').waitFor();
  await page.evaluate(() => tracks.at(-1).dispatchEvent(new Event('ended')));
  await recorder.getByRole('alert').filter({ hasText: 'Voice note: Failed' }).waitFor();
  assert.equal(await page.evaluate(() => tracks.every(track => track.stopped)), true);
  const preview = await recordPreview(page);
  await preview.getByRole('button', { name: 'Discard voice note' }).click();
  assert.equal(await page.evaluate(() => tracks.every(track => track.stopped)), true);
});

test('registered voice attachment failure retains preview, double press does not duplicate, retry attaches once', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  const preview = await recordPreview(page);
  await page.evaluate(() => { voiceMedia.failedUpload = true; });
  await preview.getByRole('button', { name: 'Attach voice note' }).evaluate(button => { button.click(); button.click(); });
  await preview.getByRole('alert').filter({ hasText: 'Upload failed' }).waitFor();
  assert.equal(await page.evaluate(() => voiceMedia.uploadCalls.length), 1);
  await page.evaluate(() => { voiceMedia.failedUpload = false; voiceMedia.missingUpload = true; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await page.waitForFunction(() => voiceMedia.uploadCalls.length === 2);
  await preview.getByRole('alert').filter({ hasText: 'Upload failed' }).waitFor();
  await page.evaluate(() => { voiceMedia.missingUpload = false; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await preview.waitFor({ state: 'detached' });
  await page.waitForFunction(() => voiceMedia.uploadCalls.length === 3);
  assert.equal(await page.locator('.msg-voice-recorder.preview').count(), 0);
});

test('switching threads during voice upload aborts it and discards the scoped preview', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  const preview = await recordPreview(page);
  await page.evaluate(() => { voiceMedia.deferUpload = true; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await page.waitForFunction(() => typeof voiceMedia.releaseUpload === 'function');
  await page.evaluate(() => go('/messages/two'));
  await page.locator('.messages-thread-name').filter({ hasText: 'Sky' }).first().waitFor();
  await page.evaluate(() => voiceMedia.releaseUpload());
  await page.waitForFunction(() => voiceMedia.uploadAborted === true);
  assert.equal(await page.locator('.msg-voice-recorder.preview').count(), 0);
  assert.equal(await page.getByText(/voice-note.*\.webm/).count(), 0);
});


test('mobile guest voice upload failure retains recording and confirmed retry stays in that inquiry', async t => {
  const id = '11111111-1111-4111-8111-111111111111';
  const page = await open(t, '/helper/messages/guest/' + id, 375, 640);
  const preview = await recordPreview(page);
  await page.evaluate(() => { voiceMedia.failedUpload = true; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await preview.getByRole('alert').filter({ hasText: 'Upload failed' }).waitFor();
  assert.equal(await page.evaluate(() => voiceMedia.uploadCalls.length), 1);
  await page.evaluate(() => { voiceMedia.failedUpload = false; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await preview.waitFor({ state: 'detached' });
  const calls = await page.evaluate(() => voiceMedia.uploadCalls);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.url === `/messages/guest-inquiries/${id}/attachments` && call.size > 0));
  await page.getByText(/voice-note.*\.webm/).first().waitFor();
});

test('switching guest inquiry while voice upload is pending cannot populate the next guest', async t => {
  const first = '11111111-1111-4111-8111-111111111111';
  const second = '22222222-2222-4222-8222-222222222222';
  const page = await open(t, '/helper/messages/guest/' + first, 375, 640);
  const preview = await recordPreview(page);
  await page.evaluate(() => { voiceMedia.deferUpload = true; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await page.waitForFunction(() => typeof voiceMedia.releaseUpload === 'function');
  await page.evaluate(id => go('/helper/messages/guest/' + id), second);
  await page.waitForURL('**/' + second);
  await page.locator('.msg-voice-record-button:visible').first().waitFor();
  await page.evaluate(() => voiceMedia.releaseUpload());
  await page.waitForFunction(() => voiceMedia.uploadAborted === true);
  assert.equal(await page.locator('.msg-voice-recorder.preview').count(), 0);
  assert.equal(await page.getByText(/voice-note.*\.webm/).count(), 0);
});


test('voice cancel while permission is pending stops a late granted microphone without starting recorder', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  await page.evaluate(() => { voiceMedia.deferMic = true; });
  const recorder = page.locator('.msg-voice-recorder:visible').first();
  await recorder.locator('.msg-voice-record-button').click();
  await page.waitForFunction(() => typeof voiceMedia.releaseMic === 'function');
  await recorder.getByRole('button', { name: 'Cancel recording' }).click();
  await page.evaluate(() => voiceMedia.releaseMic());
  await page.waitForFunction(() => tracks.length === 1 && tracks.every(track => track.stopped));
  assert.equal(await page.evaluate(() => voiceMedia.recorders.length), 0);
  await recorder.locator('.msg-voice-record-button').waitFor();
});

test('320 px registered composer keeps voice preview and discard controls reachable', async t => {
  const page = await open(t, '/messages/one', 320, 568);
  const preview = await recordPreview(page);
  await visible(page, '.msg-voice-recorder.preview:visible button[aria-label="Attach voice note"]');
  await visible(page, '.msg-voice-recorder.preview:visible button[aria-label="Discard voice note"]');
  assert.equal(await page.locator('.msg-mobile-sheet textarea:visible').count(), 0);
  assert.equal(await page.locator('.msg-mobile-sheet button[type=submit]:visible').count(), 0);
  await page.evaluate(() => { voiceMedia.deferUpload = true; });
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await page.waitForFunction(() => typeof voiceMedia.releaseUpload === 'function');
  await preview.getByRole('button', { name: 'Discard voice note' }).click();
  await page.evaluate(() => voiceMedia.releaseUpload());
  await page.waitForFunction(() => voiceMedia.uploadAborted === true);
  assert.equal(await page.getByText(/voice-note.*\.webm/).count(), 0);
  await page.locator('.msg-voice-record-button:visible').first().waitFor();
});


test('rotating from desktop to mobile never leaves the hidden voice recorder capturing', async t => {
  const page = await open(t, '/messages/one', 1160, 650);
  const record = page.locator('.msg-voice-record-button:visible').first();
  await record.click();
  await page.locator('.msg-voice-dot:visible').waitFor();
  await page.setViewportSize({ width: 375, height: 640 });
  await page.waitForFunction(() => tracks.length === 1 && tracks.every(track => track.stopped));
  assert.equal(await page.evaluate(() => voiceMedia.recorders[0].state), 'inactive');
  await page.locator('.msg-voice-record-button:visible').first().waitFor();
});


test('mobile voice recorder preserves the supported MP4 container on retryable attach', async t => {
  const page = await open(t, '/messages/one', 375, 640);
  await page.evaluate(() => { voiceMedia.supportedTypes = ['video/mp4']; });
  const preview = await recordPreview(page);
  await preview.getByRole('button', { name: 'Attach voice note' }).click();
  await preview.waitFor({ state: 'detached' });
  const [uploaded] = await page.evaluate(() => voiceMedia.uploadCalls);
  assert.equal(uploaded.mimeType, 'video/mp4');
  assert.match(uploaded.name, /\.mp4$/);
});


test('reaction counts and own selected state stay correct for both participants', async t => {
  const pair={};
  const a=await open(t,'/helper/messages/one',1160,650,false,pair);
  const b=await open(t,'/messages/one',760,650,false,pair);
  for(const p of [a,b]) await p.evaluate(()=>window.enableReactionFixture=true);
  const input=a.locator('.messages-composer textarea:visible').first();
  await input.fill('Reaction fixture');
  await a.locator('.messages-composer button[type=submit]:visible').first().click();
  await b.locator('.messages-bubble').getByText('Reaction fixture',{exact:true}).waitFor();
  const chip=p=>p.locator('.msg-reaction-chip').first();
  // The fixture relays the socket event to the peer before resolving the
  // initiating page's API call. Both independent renders must settle; the
  // peer's count alone is not evidence that the initiating state is ready.
  const waitChip=(p,pressed,count)=>p.waitForFunction(({pressed,count})=>{
    const chip=document.querySelector('.msg-reaction-chip');
    return chip?.getAttribute('aria-pressed')===pressed
      && !chip.disabled
      && chip.querySelector('span:nth-child(2)')?.textContent===String(count);
  },{pressed,count});
  await a.locator('.msg-reactions-add:visible').first().click();
  await a.locator('.msg-reactions-picker-btn').nth(1).click();
  await waitChip(a,'true',1); await waitChip(b,'false',1);
  assert.equal(await chip(a).getAttribute('aria-pressed'),'true');
  assert.equal(await chip(b).getAttribute('aria-pressed'),'false');
  await b.evaluate(()=>window.receive('message:reaction',{conversationId:'foreign',messageId:'posted',allReactions:[]}));
  assert.equal(await chip(b).count(),1);
  await chip(b).click();
  await waitChip(a,'true',2); await waitChip(b,'true',2);
  assert.equal(await chip(b).getAttribute('aria-pressed'),'true');
  await chip(a).click();
  await waitChip(a,'false',1); await waitChip(b,'true',1);
  assert.equal(await chip(a).getAttribute('aria-pressed'),'false');
  assert.equal(await chip(b).getAttribute('aria-pressed'),'true');
  await chip(b).click();
  await chip(a).waitFor({state:'detached'}); await chip(b).waitFor({state:'detached'});
  await b.setViewportSize({width:375,height:650});
  await b.locator('.msg-reactions-add:visible').first().click();
  await b.locator('.msg-reactions-picker-btn').first().click();
  await waitChip(a,'false',1); await waitChip(b,'true',1);
  assert.equal(await chip(b).getAttribute('aria-pressed'),'true');
  assert.equal(await chip(a).getAttribute('aria-pressed'),'false');
});


test('IME candidate selection preserves drafts on desktop and narrow composer', async t=>{
  for(const [width,height] of [[1160,650],[375,650]]){
    const p=await open(t,'/messages/one',width,height);
    const input=p.locator('textarea:visible').last();
    await input.fill('Composition fixture');
    await input.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true})));
    assert.equal(await input.inputValue(),'Composition fixture');
    await input.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true,cancelable:true})));
    assert.equal(await input.isVisible(),true);
    assert.equal(await p.locator('.messages-bubble').getByText('Composition fixture',{exact:true}).count(),0);
    await input.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,bubbles:true,cancelable:true})));
    assert.equal(await input.inputValue(),'Composition fixture');
    await input.press('Enter');
    await p.locator('.messages-bubble').getByText('Composition fixture',{exact:true}).waitFor();
  }
});

test('loaded older history survives reconnect; unrelated booking event does not refetch open thread',async t=>{
  const p=await open(t,'/messages/one',1160,650);
  await p.evaluate(()=>{
    const get=api.get;window.fixtureHistoryRequests=[];
    const all=Array.from({length:80},(_,i)=>({id:'hist-'+i,content:'History fixture '+i,sender_id:'provider',created_at:new Date(Date.UTC(2026,0,1,0,79-i)).toISOString()}));
    api.get=async(url,config)=>{
      if(url==='/messages/conversations/one' && config?.params?.limit){
        window.fixtureHistoryRequests.push(config.params);
        const current=window.fixtureOlderMutations?all.filter(m=>m.id!=='hist-79').map(m=>m.id==='hist-78'?{...m,content:'Updated older fixture'}:m):all;
        return {data:current.slice(config.params.offset,config.params.offset+config.params.limit)};
      }
      return get(url,config);
    };
    receive('reconnect');
  });
  await p.locator('#msg-hist-0').waitFor();
  await p.getByRole('button',{name:/load earlier|load more/i}).click();
  await p.locator('#msg-hist-79').waitFor();
  const before=await p.evaluate(()=>window.fixtureHistoryRequests.length);
  await p.evaluate(()=>receive('booking:chat_updated',{conversationId:'elsewhere',bookingId:'foreign'}));
  await p.waitForTimeout(150);
  assert.equal(await p.evaluate(()=>window.fixtureHistoryRequests.length),before);
  await p.evaluate(()=>{window.fixtureOlderMutations=true;receive('reconnect');});
  await p.waitForFunction(n=>window.fixtureHistoryRequests.length>n,before);
  await p.getByText('Updated older fixture',{exact:true}).waitFor();
  assert.equal(await p.locator('#msg-hist-79').count(),0);
  assert.equal(await p.locator('#msg-hist-77').count(),1);
  assert.equal(await p.locator('#msg-hist-0').count(),1);
});


test('a delayed older page cannot populate the next conversation',async t=>{
  const p=await open(t,'/messages/one',1160,650);
  await p.evaluate(()=>{
    const get=api.get;window.returnOlder=null;
    const latest=Array.from({length:50},(_,i)=>({id:'first-'+i,content:'First thread '+i,sender_id:'provider',created_at:new Date(Date.UTC(2026,0,1,0,50-i)).toISOString()}));
    api.get=async(url,opts)=>{
      if(url==='/messages/conversations/one'&&opts?.params?.limit){
        if(opts.params.offset>0){
          await new Promise(resolve=>window.returnOlder=resolve);
          return {data:[{id:'foreign-old',content:'Never show in other thread',sender_id:'provider',created_at:'2025-12-01'}]};
        }
        return {data:latest};
      }
      return get(url,opts);
    };
    receive('reconnect');
  });
  await p.locator('#msg-first-0').waitFor();
  await p.locator('.messages-archive-more').click();
  await p.waitForFunction(()=>typeof window.returnOlder==='function');
  await p.evaluate(()=>go('/messages/two'));
  await p.locator('.messages-thread-name').filter({hasText:'Sky'}).first().waitFor();
  await p.evaluate(()=>window.returnOlder());
  await p.waitForTimeout(150);
  assert.equal(await p.locator('#msg-foreign-old').count(),0);
});


test('reconnect with an entire missing page recovers the contiguous gap and respects read visibility',async t=>{
  const p=await open(t,'/messages/one',1160,650);
  await p.evaluate(()=>{
    const get=api.get;window.testReadParams=[];window.largeGap=false;
    const msg=i=>({id:'gap-row-'+i,content:'Gap fixture '+i,sender_id:'provider',created_at:new Date(Date.UTC(2026,0,1,0,i)).toISOString()});
    api.get=async(url,opts)=>{
      if(url==='/messages/conversations/one'&&opts?.params?.limit){
        window.testReadParams.push(opts.params);
        const all=Array.from({length:window.largeGap?180:40},(_,i)=>msg((window.largeGap?179:39)-i));
        return {data:all.slice(opts.params.offset,opts.params.offset+opts.params.limit)};
      }
      return get(url,opts);
    };
    receive('reconnect');
  });
  await p.locator('#msg-gap-row-39').waitFor();
  assert.equal(await p.evaluate(()=>window.testReadParams.at(-1).markRead),true);
  await p.evaluate(()=>{
    window.largeGap=true;
    Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});
    receive('reconnect');
  });
  await p.locator('#msg-gap-row-179').waitFor();
  assert.notEqual(await p.evaluate(()=>window.testReadParams.at(-1).markRead),true);
  assert.equal(await p.locator('#msg-gap-row-39').count(),0);
  await p.locator('.messages-archive-more').click();
  await p.locator('#msg-gap-row-89').waitFor();
  assert.equal(await p.evaluate(()=>window.testReadParams.at(-1).offset),90);
  await p.locator('.messages-archive-more').click();
  await p.locator('#msg-gap-row-39').waitFor();
});


test('a local delete survives an in-flight history snapshot without socket echo',async t=>{
  const p=await open(t,'/messages/one',1160,650);
  await p.evaluate(()=>{
    const get=api.get;
    const row={id:'local-delete',sender_id:'customer',content:'Delete this fixture',created_at:'2026-01-01T00:00:00Z'};
    api.get=async(url,opts)=>{
      if(url==='/messages/conversations/one'&&opts?.params?.limit){
        if(window.delayDeleteSnapshot)await new Promise(resolve=>window.releaseDeleteSnapshot=resolve);
        return {data:[row]};
      }
      return get(url,opts);
    };
    api.delete=async()=>({data:{success:true}});
    receive('reconnect');
  });
  await p.locator('#msg-local-delete').waitFor();
  await p.evaluate(()=>{window.delayDeleteSnapshot=true;receive('reconnect');});
  await p.waitForFunction(()=>typeof window.releaseDeleteSnapshot==='function');
  await p.locator('#msg-local-delete').hover();
  await p.locator('#msg-local-delete .messages-bubble-menu-btn').click();
  await p.getByRole('menuitem',{name:/delete/i}).click();
  await p.getByRole('alertdialog').getByRole('button').last().click();
  await p.locator('#msg-local-delete').waitFor({state:'detached'});
  await p.evaluate(()=>window.releaseDeleteSnapshot());
  await p.waitForTimeout(150);
  assert.equal(await p.locator('#msg-local-delete').count(),0);
});

test('GI61/GI62 guest late history merges live and confirmed replies, changed retry preserves draft',async t=>{
  const p=await open(t,'/helper/messages/one',1160,650);
  const id='00000000-0000-4000-8000-000000000621';
  await p.evaluate(id=>{
    const get=api.get,post=api.post;
    window.guestRequests=[];
    api.get=async(url,opts)=>{
      if(url===`/messages/guest-inquiries/${id}/messages`){
        await new Promise(resolve=>window.releaseGuestHistory=resolve);
        return {data:[{id:1,sender_type:'guest',message:'Original history',created_at:'2026-01-01T00:00:00Z'}]};
      }
      return get(url,opts);
    };
    api.post=async(url,body)=>{
      if(url===`/messages/guest-inquiries/${id}/messages`){
        guestRequests.push(body);
        if(guestRequests.length===1)return {data:{id:3,sender_type:'helper',message:body.message,created_at:'2026-01-01T00:00:03Z'}};
        if(guestRequests.length===2)throw Error('lost response');
        if(guestRequests.length===3)throw Object.assign(Error('conflict'),{response:{data:{code:'idempotency_conflict',error:'Original reply already saved'}}});
        return {data:{id:4,sender_type:'helper',message:body.message,created_at:'2026-01-01T00:00:04Z'}};
      }
      return post(url,body);
    };
    go('/helper/messages/guest/'+id);
  },id);
  await p.waitForFunction(()=>typeof window.releaseGuestHistory==='function');
  await p.evaluate(id=>receive('profile_chat:new_message',{guestSessionId:id,message:{id:2,sender_type:'guest',content:'Live arrival',created_at:'2026-01-01T00:00:02Z'}}),id);
  const input=p.locator('.messages-guest-composer-input');
  await input.fill('Confirmed reply');
  await p.locator('.messages-guest-composer-send').click();
  await p.getByText('Confirmed reply',{exact:true}).waitFor();
  await p.evaluate(()=>releaseGuestHistory());
  await p.getByText('Original history',{exact:true}).first().waitFor();
  assert.equal(await p.getByText('Live arrival',{exact:true}).count(),1);
  assert.equal(await p.getByText('Confirmed reply',{exact:true}).count(),1);
  await input.fill('Uncertain reply');await p.locator('.messages-guest-composer-send').click();
  await p.waitForFunction(()=>guestRequests.length===2);
  await p.locator('.messages-guest-composer-send').waitFor();
  await input.fill('Edited reply');await p.locator('.messages-guest-composer-send').click();
  await p.getByText('An earlier attempt was already saved with different details. Review it, then submit your current draft separately.',{exact:true}).waitFor();
  assert.equal(await p.getByText('Original reply already saved',{exact:true}).count(),0);
  assert.equal(await input.inputValue(),'Edited reply');
  const requests=await p.evaluate(()=>guestRequests);
  assert.equal(requests[1].clientMessageId,requests[2].clientMessageId);
});

test('DS61–DS67 mounted dispute transitions reset scope and merge old history, live and POST acknowledgments',async t=>{
  const p=await open(t,'/helper/messages/one',1160,850);
  await p.evaluate(()=>{
    const get=api.get,post=api.post;
    window.disputePosts=[];
    function snapshot(id,messages=[]){return {data:{dispute:{id,job_title:'Case '+id,reason:'other',description:'Synthetic case',status:'open',opened_by:user.id,client_id:user.id,created_at:'2026-01-01',evidence_deadline:'2030-01-01'},messages,evidence:[]}};}
    api.get=async(url,opts)=>{
      if(/^\/disputes\/[AB]$/.test(url)){
        const id=url.slice(-1);
        if(id==='B'&&!window.caseBLoaded){await new Promise(resolve=>window.releaseCaseB=resolve);window.caseBLoaded=true;}
        return snapshot(id);
      }
      return get(url,opts);
    };
    api.post=async(url,body)=>{
      if(url==='/disputes/B/evidence'){
        await new Promise(resolve=>window.releaseEvidence=resolve);return {data:{evidence:[{id:'e1'}]}};
      }
      if(url.endsWith('/messages')&&url.startsWith('/disputes/')){
        disputePosts.push({url,body});
        return {data:{disputeMessage:{id:'reply-1',sender_id:user.id,sender_role:'client',message:body.message,created_at:'2026-01-01'}}};
      }
      return post(url,body);
    };
    go('/disputes/A');
  });
  await p.getByRole('heading',{name:'Case A'}).waitFor();
  await p.locator('#dispute-message-input').fill('Draft A');
  await p.locator('textarea').first().fill('Evidence A');
  await p.locator('input[type=checkbox]').last().check();
  await p.evaluate(()=>go('/disputes/B'));
  await p.waitForFunction(()=>typeof window.releaseCaseB==='function');
  assert.equal(await p.locator('#dispute-message-input').count(),0);
  await p.evaluate(()=>{receive('dispute:message',{disputeId:'B',message:{id:'live-B',sender_id:'other',sender_role:'helper',message:'Live on B',created_at:'2026-01-01'}});releaseCaseB();});
  await p.getByRole('heading',{name:'Case B'}).waitFor();
  assert.equal(await p.locator('#dispute-message-input').inputValue(),'');
  assert.equal(await p.locator('input[type=checkbox]').last().isChecked(),false);
  await p.getByText('Live on B',{exact:true}).waitFor();
  await p.locator('#dispute-message-input').fill('Reply B');
  await p.locator('#dispute-message-input').locator('xpath=ancestor::form').locator('button[type=submit]').click();
  await p.getByText('Reply B',{exact:true}).waitFor();
  const posts=await p.evaluate(()=>disputePosts);
  assert.equal(posts.length,1);assert.equal(posts[0].url,'/disputes/B/messages');
  await p.evaluate(()=>receive('dispute:message',{disputeId:'B',message:{id:'reply-1',message:'Reply B',sender_id:user.id,sender_role:'client',created_at:'2026-01-01'}}));
  assert.equal(await p.getByText('Reply B',{exact:true}).count(),1);
  const evidence=p.locator('textarea').first();
  await evidence.fill('First evidence');
  await evidence.locator('xpath=ancestor::form').locator('button[type=submit]').click();
  await p.waitForFunction(()=>typeof window.releaseEvidence==='function');
  await evidence.fill('Next evidence');
  await p.locator('input[type=file]').setInputFiles({name:'next.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic')});
  await p.locator('input[type=checkbox]').last().check();
  await p.evaluate(()=>releaseEvidence());
  await p.waitForTimeout(200);
  assert.equal(await evidence.inputValue(),'Next evidence');
  assert.equal(await p.locator('input[type=checkbox]').last().isChecked(),true);
  await p.getByText('next.txt',{exact:true}).waitFor();
});

test('SM61–SM63 mounted schedule loses acknowledgment, keeps next draft, and ignores stale tray read',async t=>{
  const p=await open(t,'/messages/one',1160,850);
  await p.evaluate(()=>{
    const get=api.get,post=api.post;
    window.schedulePosts=[];window.scheduleRows=[];window.holdScheduleRead=true;
    api.get=async(url,opts)=>{
      if(url.endsWith('/scheduled')){
        if(window.holdScheduleRead){window.holdScheduleRead=false;await new Promise(resolve=>window.releaseScheduleRead=resolve);return {data:[]};}
        return {data:structuredClone(scheduleRows)};
      }
      return get(url,opts);
    };
    api.post=async(url,body)=>{
      if(url.endsWith('/scheduled')){
        schedulePosts.push(body);
        if(schedulePosts.length===1){
          scheduleRows=[{id:'schedule-1',content:body.content,scheduled_for:body.scheduled_for,status:'pending'}];
          throw Error('lost acknowledgement');
        }
        await new Promise(resolve=>window.releaseScheduleSave=resolve);
        return {data:scheduleRows[0]};
      }
      return post(url,body);
    };
    go('/messages/two');
  });
  await p.waitForFunction(()=>typeof window.releaseScheduleRead==='function');
  const input=p.locator('.messages-composer textarea[aria-multiline=true]:visible').first();
  await input.fill('Scheduled first');
  const button=p.locator('button[data-track="ui.ed6bf3c432.16"]');
  if(!(await button.isVisible()))await p.locator('.messages-composer button[aria-expanded]').first().click();
  await button.click();
  const save=p.locator('.msg-composer-popover .msg-composer-primary-button');
  await save.click();
  await p.waitForFunction(()=>schedulePosts.length===1);
  await save.click();
  await p.waitForFunction(()=>typeof window.releaseScheduleSave==='function');
  await input.fill('Next draft');
  await p.evaluate(()=>releaseScheduleSave());
  await p.locator('.msg-scheduled-item').filter({hasText:'Scheduled first'}).waitFor();
  assert.equal(await input.inputValue(),'Next draft');
  await p.evaluate(()=>releaseScheduleRead());
  await p.waitForTimeout(150);
  assert.equal(await p.locator('.msg-scheduled-item').filter({hasText:'Scheduled first'}).count(),1);
  const posts=await p.evaluate(()=>schedulePosts);
  assert.equal(posts.length,2);assert.equal(posts[0].clientRequestId,posts[1].clientRequestId);
});

test('RD61/RD62 mounted rental reply is single-flight and keeps newer text',async t=>{
  const p=await open(t,'/helper/messages/one',1160,850);
  await p.evaluate(()=>{
    const get=api.get,post=api.post;
    window.rentalPosts=[];window.rentalRows=[];
    api.get=async(url,opts)=>{
      if(url.includes('/tool-rentals/bookings/4/escalations'))return {data:{escalations:[{id:'esc',status:'open',category:'damage',messages:rentalRows}]}};
      if(url.includes('/tool-rentals/bookings/4/damage-claims'))return {data:{claims:[]}};
      if(url.includes('/tool-rentals/operations/bookings/4'))return {data:{reports:[]}};
      return get(url,opts);
    };
    api.post=async(url,body)=>{
      if(url==='/tool-rentals/escalations/esc/messages'){
        rentalPosts.push(body);
        await new Promise(resolve=>window.releaseRentalReply=resolve);
        const message={id:'rental-1',author_role:'owner',body:body.message,created_at:'2026-01-01'};
        rentalRows.push(message);return {data:{message}};
      }
      return post(url,body);
    };
    go('/rental-fixture');
  });
  const input=p.locator('#esc-reply-esc');
  await input.fill('First rental reply');
  const form=input.locator('xpath=ancestor::form');
  await form.evaluate(el=>{el.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));el.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
  await p.waitForFunction(()=>typeof window.releaseRentalReply==='function');
  assert.equal(await p.evaluate(()=>rentalPosts.length),1);
  await input.fill('Next rental reply');
  await p.evaluate(()=>releaseRentalReply());
  await p.getByText('First rental reply',{exact:true}).waitFor();
  assert.equal(await input.inputValue(),'Next rental reply');
  assert.ok(await p.evaluate(()=>rentalPosts[0].clientMessageId));
});


test('active Delivery assignment is separate in the real standalone inbox and never copied into chat rows', async t => {
 const page=await open(t,'/messages?delivery-chat-only',390,760);
 const label=page.getByRole('region',{name:'Delivery chats'});
 await label.getByText('DLV-FIXTURE',{exact:true}).waitFor();
 assert.equal(await page.locator('.messages-row').count(),0,'no generic conversation is invented');
 assert.equal(await label.getByRole('link').first().getAttribute('href'),'/delivery/jobs/21?chatAssignment=42#delivery-assignment-chat');
 assert.equal(await page.evaluate(()=>window.deliveryInboxReads[0]),'all');
 await page.evaluate(()=>{window.deliveryInboxData={enabled:true,hasMore:false,assignments:[]};window.dispatchEvent(new Event('focus'));});
 await label.waitFor({state:'detached'});
 const driver=await open(t,'/helper/messages?delivery-chat',1280,800);
 await driver.getByRole('region',{name:'Delivery chats'}).getByText('DLV-FIXTURE',{exact:true}).waitFor();
 assert.ok(await driver.locator('.messages-row').count()>0,'ordinary conversations remain independent');
 const embedded=await open(t,'/business/41/workspace/messages?delivery-chat',1280,800);
 assert.equal(await embedded.getByRole('region',{name:'Delivery chats'}).count(),0);
 assert.equal(await embedded.evaluate(()=>window.deliveryInboxReads.length),0,'no personal assignment query in a business inbox');
});


test('business-only team message edit, reaction, report and customer/viewer isolation',async t=>{
 const p=await open(t,'/business/41/workspace/messages?teamActions',390,760);
 await p.locator('.messages-row').filter({hasText:'Staff huddle'}).first().click();
 const own=p.locator('#msg-team-own'),other=p.locator('#msg-team-other');
 await own.waitFor();await own.locator('.messages-bubble-menu-btn').click();
 await p.getByRole('menuitem',{name:'Edit',exact:true}).click();
 const editor=own.locator('.messages-edit-box textarea');
 await editor.fill('Edited own team message');
 await own.locator('.messages-edit-box').getByRole('button',{name:'Save',exact:true}).click();
 await own.getByText('Edited own team message',{exact:true}).waitFor();
 await other.locator('.msg-reactions-add').click();
 await p.locator('.msg-reactions-picker-btn').nth(1).click();
 await other.locator('.msg-reaction-chip').waitFor();
 await other.locator('.messages-bubble-menu-btn').click();
 assert.equal(await p.getByRole('menuitem',{name:/^Block/}).count(),0);
 await p.getByRole('menuitem',{name:'Report',exact:true}).click();
 await p.locator('.msg-trust-modal').getByRole('button',{name:/submit|report/i}).last().click();
 await p.waitForFunction(()=>teamActionsFixture.writes.length===3);
 assert.deepEqual(await p.evaluate(()=>teamActionsFixture.writes.map(x=>x.url)),['/businesses/41/messages/staff/messages/team-own','/businesses/41/messages/staff/messages/team-other/reactions','/businesses/41/messages/staff/messages/team-other/report']);
 await p.locator('.messages-back').click();
 await p.locator('.messages-row').filter({hasText:'Jamie'}).first().click();
 assert.equal(await p.locator('#msg-team-own').count(),0);
 const viewer=await open(t,'/business/41/workspace/messages?teamActions&viewer',390,760);
 await viewer.locator('.messages-row').filter({hasText:'Staff huddle'}).first().click();
 await viewer.locator('#msg-team-own').waitFor();
 assert.equal(await viewer.locator('.msg-reactions-add').count(),0);
 await viewer.locator('#msg-team-own .messages-bubble-menu-btn').click();
 assert.equal(await viewer.getByRole('menuitem',{name:'Edit',exact:true}).count(),0);
});

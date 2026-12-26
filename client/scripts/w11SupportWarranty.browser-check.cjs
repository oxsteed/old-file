// Production components with synthetic API/auth boundaries. No live requests.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

test('W11 case reopen and warranty review work by keyboard across responsive locales', { timeout: 120000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const catalogs = Object.fromEntries(['en', 'fr', 'ar'].map(lang => [lang, JSON.parse(fs.readFileSync(path.join(root, 'src/locales', `${lang}.json`), 'utf8'))]));
  const mocks = {
    'react-i18next': `const t = (key, options = {}) => key.split('.').reduce((v,k) => v?.[k], window.catalogs[window.fixture.lang]) ?? options.defaultValue ?? key;
      export const useTranslation = () => ({t,i18n:{language:window.fixture.lang}});
      export const Trans = ({children}) => children ?? null;
      export const initReactI18next = {type: '3rdParty', init: () => {}};`,
    '../hooks/useAuth': `const useAuth = () => ({user: window.fixture.user}); export { useAuth }; export default useAuth;`,
    '../context/AuthContext': `const useAuth = () => ({user: window.fixture.user, loading: false, logout: () => {}, refreshUser: () => {}}); export { useAuth }; export const AuthProvider = ({children}) => children; export const AuthContext = {Provider: ({children}) => children};`,
    '../components/PageMeta': 'export default () => null;',
    '../components/Navbar': 'export default () => null;',
    '../components/Footer': 'export default () => null;',
    '../components/PageShell': 'export default ({children}) => children;',
    '../components/SignaturePad': 'export default () => null;',
    '../components/PaymentReauthorizationBanner': 'export default () => null;',
    'react-hot-toast': 'export default {success: () => {}, error: () => {}};',
    '../api/axios': `export default {
      get: async url => {
        if (url.startsWith('/support/my-cases')) return {data: {case: window.fixture.ticket, messages: []}};
        return {data: {agreement: {id:'agreement-1', status:'active', warranty_months:6}, myRole:window.fixture.myRole,
          warrantyClaims: window.fixture.claims, versions:[], signatures:[], changeOrders:[], evidence:[], documents:[]}};
      },
      post: async (url, body) => {
        window.fixture.posts.push({url,body});
        if (window.fixture.fail) throw new Error('synthetic unavailable');
        if (url.endsWith('/reopen')) { window.fixture.ticket.status = 'open'; return {data:{case: window.fixture.ticket}}; }
        if (url.endsWith('/resolve')) window.fixture.claims[0].status = body.decision;
        return {data:{success:true}};
      }
    };`,
  };
  // The extracted case body imports the same client at a different depth.
  mocks['../../api/axios'] = mocks['../api/axios'];
  const built = await build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import {BrowserRouter, Routes, Route} from 'react-router-dom';
      import Ticket from './src/pages/SupportCaseDetailPage.jsx';
      import Agreement from './src/pages/WorkAgreementPage.jsx';
      const query = new URLSearchParams(location.search);
      window.catalogs = ${JSON.stringify(catalogs)};
      window.fixture = {lang:query.get('lang') || 'en', posts:[], fail:false, user:{id:'helper-1'}, myRole:'helper',
        ticket:{id:'case-1',case_number:1201,ticket_number:1201,status:'closed',subject:'Synthetic support case',area:'technical',priority:'normal',reopened:false,linked_id:null,created_at:'2026-10-13T00:00:00Z',updated_at:'2026-10-13T00:00:00Z'},
        claims:[{id:'claim-1',filed_by:'customer-1',status:'filed',description:'Synthetic warranty claim'}]};
      document.documentElement.dir = window.fixture.lang === 'ar' ? 'rtl' : 'ltr';
      document.documentElement.dataset.theme = query.get('theme') || 'dark';
      document.documentElement.classList.toggle('dark', query.get('theme') !== 'light');
      createRoot(document.getElementById('root')).render(<BrowserRouter><Routes>
        <Route path='/support/cases/:caseId' element={<Ticket/>}/>
        <Route path='/agreements/:id' element={<Agreement/>}/>
      </Routes></BrowserRouter>);`, resolveDir: root, loader: 'jsx' },
    jsx: 'automatic', bundle: true, write: false, outdir: '/synthetic',
    plugins: [{ name: 'w11-synthetic-boundaries', setup(plugin) {
      plugin.onResolve({filter:/.*/}, args => Object.hasOwn(mocks,args.path) ? {path:args.path,namespace:'w11-fixture'} : undefined);
      plugin.onLoad({filter:/.*/,namespace:'w11-fixture'}, args => ({contents:mocks[args.path],loader:'js'}));
    }}],
  });
  const assets = path.join(root, 'dist/assets');
  const productionCss = fs.readdirSync(assets).filter(name => name.endsWith('.css')).map(name => fs.readFileSync(path.join(assets, name), 'utf8')).join('\n');
  const js = built.outputFiles.find(f => f.path.endsWith('.js')).contents;
  const css = `${productionCss}\n${built.outputFiles.find(f => f.path.endsWith('.css'))?.text || ''}`;
  const server = http.createServer((req,res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type','text/javascript'); res.end(js); }
    else if (req.url === '/fixture.css') { res.setHeader('Content-Type','text/css'); res.end(css); }
    else res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({headless:true,channel:'chrome'});
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const origin = `http://127.0.0.1:${server.address().port}`;
    await page.route('**/*', r => r.request().url().startsWith(origin+'/') || r.request().url().startsWith('data:') ? r.continue() : r.abort());
    for (const width of [320,390,768,1360,1600]) for (const lang of ['en','fr','ar']) for (const theme of ['light','dark']) {
      await page.setViewportSize({width,height:900});
      await page.goto(`${origin}/support/cases/case-1?lang=${lang}&theme=${theme}`);
      // One Case: the status pill holds the actions. Open the pill,
      // then the Reopen menu item flips the same case back to open.
      const pill = page.getByRole('button',{name:catalogs[lang].support.hub.statusClosed,exact:true});
      await pill.waitFor();
      assert.ok((await pill.boundingBox()).height >= 44);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `support overflow ${width}/${lang}/${theme}`);
      await pill.focus();
      assert.equal(await pill.evaluate(el => getComputedStyle(el).outlineStyle !== 'none'),true);
      await page.keyboard.press('Enter');
      const reopen = page.getByRole('menuitem',{name:catalogs[lang].support.hub.reopenCase,exact:true});
      await reopen.waitFor();
      await reopen.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => window.fixture.posts.length === 1);
      await page.getByRole('textbox').waitFor();
      assert.equal(await page.evaluate(() => window.fixture.posts[0].url),'/support/my-cases/case-1/reopen');

      await page.goto(`${origin}/agreements/agreement-1?lang=${lang}&theme=${theme}`);
      const review = page.getByRole('button',{name:catalogs[lang].reviewW11.reviewClaim,exact:true});
      await review.waitFor();
      assert.ok((await review.boundingBox()).height >= 44);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `agreement overflow ${width}/${lang}/${theme}`);
      await review.focus();
      assert.equal(await review.evaluate(el => getComputedStyle(el).outlineStyle !== 'none'),true);
      await page.keyboard.press('Space');
      await page.waitForFunction(() => window.fixture.claims[0].status === 'under_review');
      await review.waitFor({state:'hidden'});
      const resolve = page.locator('#wa-warranty button').filter({hasText: catalogs[lang].workAgreement.claimResolve});
      await resolve.click();
      await page.waitForFunction(() => window.fixture.claims[0].status === 'resolved');
      assert.deepEqual(await page.evaluate(() => window.fixture.posts.map(p => p.body.decision)),['under_review','resolved']);
      if (width === 320 && lang === 'ar' && theme === 'dark') await page.screenshot({path:'/tmp/oxsteed-w11-warranty-ar-320.png',fullPage:true});
    }
    await page.goto(`${origin}/support/cases/case-1?lang=fr`);
    await page.getByRole('button',{name:catalogs.fr.support.hub.statusClosed,exact:true}).waitFor();
    await page.evaluate(() => { window.fixture.fail = true; });
    await page.getByRole('button',{name:catalogs.fr.support.hub.statusClosed,exact:true}).click();
    await page.getByRole('menuitem',{name:catalogs.fr.support.hub.reopenCase,exact:true}).click();
    assert.equal(await page.getByRole('alert').innerText(),catalogs.fr.support.hub.actionFailed);
    assert.equal(await page.evaluate(() => window.fixture.ticket.status),'closed');
    await page.evaluate(() => { window.fixture.fail = false; });
    await page.getByRole('button',{name:catalogs.fr.support.hub.statusClosed,exact:true}).click();
    await page.getByRole('menuitem',{name:catalogs.fr.support.hub.reopenCase,exact:true}).click();
    await page.getByRole('textbox').waitFor();
    assert.deepEqual(errors,[]);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const languages = ['en','es','fr','ht','ar'];
const content = {}, base = {}, next = {};
for (const lang of languages) {
  const all = JSON.parse(fs.readFileSync(path.join(root, 'src/locales', lang+'.json')));
  const translation = Object.fromEntries(['termsPage','privacyPage','common','growthInsights','suggestDropdown','creditTermsPage'].map(k => [k, all[k]]));
  content[lang] = Object.fromEntries(['terms','privacy'].map(kind => [kind+'Content',JSON.parse(fs.readFileSync(path.join(root,'src/locales',kind,lang+'.content.json')))]));
  base[lang] = {translation: lang === 'en' ? {...translation,...content.en} : translation};
  next[lang] = JSON.parse(fs.readFileSync(path.join(root,'src/locales/privacy/next',lang+'.content.json')));
}
test('actual legal policy reader: full-page, embedded, language, search/hash, policy load and responsive keyboard',{timeout:120000},async()=>{
  const mocks={
    '../components/PageShell':'export default({children,hideNav,hideFooter})=><div>{!hideNav&&<header data-test-shell>Header</header>}<main>{children}</main>{!hideFooter&&<footer data-test-shell>Footer</footer>}</div>',
    '../components/PageMeta':'export default()=>null',
    '../components/JsonLd':'export default()=>null; export const buildBreadcrumbList=()=>({});',
    '../i18n':`export async function ensureLanguageLoaded(lang){(window.languageLoads ||= []).push(lang);if(window.holdLanguage)await new Promise(resolve=>{window.releaseLanguage=resolve});if(window.failLanguage||!window.fixtureI18n.hasResourceBundle(lang,'translation'))throw Error('language unavailable');} export async function ensureLegalContentLoaded(lang){if(window.failLocale)throw Error('load failed'); for(const[k,v]of Object.entries(window.legalContent[lang]))window.fixtureI18n.addResource(lang,'translation',k,v);}`,
  };
  const bundle=await build({stdin:{contents:`import React from'react';import{createRoot}from'react-dom/client';import{BrowserRouter}from'react-router-dom';import{createInstance}from'i18next';import{I18nextProvider}from'react-i18next';import Terms from'./src/pages/terms';import Privacy from'./src/pages/privacy';
 const fixture=await fetch('/fixture.json').then(r=>r.json());window.legalContent=fixture.content;window.next=fixture.next;
 const i18n=createInstance();await i18n.init({lng:'en',fallbackLng:'en',resources:fixture.base});window.fixtureI18n=i18n;
 function App(){ const [config,setConfig]=React.useState({kind:location.pathname.includes('privacy')?'privacy':'terms',upcoming:location.pathname.includes('upcoming'),embedded:false});window.configure=async(config)=>{if(config.language){await i18n.changeLanguage(config.language);document.documentElement.dir=i18n.dir();}setConfig(config);};return config.kind==='privacy'?<Privacy upcoming={config.upcoming} embedded={config.embedded}/>:<Terms embedded={config.embedded}/>; }
 createRoot(document.getElementById('root')).render(<BrowserRouter><I18nextProvider i18n={i18n}><App/></I18nextProvider></BrowserRouter>);`, resolveDir:root,loader:'jsx'},bundle:true,write:false,outdir:'out',format:'esm',jsx:'automatic',loader:{'.css':'css'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(p){
    p.onResolve({filter:/.*/},args=>mocks[args.path]?{path:args.path,namespace:'mock'}:undefined);
    p.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:mocks[args.path],loader:'jsx',resolveDir:root}));
    p.onLoad({filter:/\/pages\/privacy\.tsx$/},args=>({contents:fs.readFileSync(args.path,'utf8').replace("import.meta.glob('../locales/privacy/next/*.content.json')",`Object.fromEntries(['en','es','fr','ht','ar'].map(lang=>[\`../locales/privacy/next/\${lang}.content.json\`,async()=>{if(window.failNext)throw Error('next failed');return {default:window.next[lang]};}]))`),loader:'tsx'}));
  }}]});
  const js=bundle.outputFiles.find(x=>x.path.endsWith('.js')).contents;
  const css=Buffer.from(bundle.outputFiles.find(x=>x.path.endsWith('.css')).contents).toString('utf8');
  let policy={state:'draft'}; let fail=false; let calls=0;
  const fixture=JSON.stringify({base,content,next});
  const tokens=':root{--color-bg:#f4f6f8;--color-surface:#fff;--color-surface-2:#f1f5f9;--color-text:#111827;--color-text-muted:#334155;--color-border:#cbd5e1;--color-border-strong:#94a3b8;--color-primary:#9a3412;--color-primary-bg:#fff2e9;--color-action:#c2410c;--color-action-hover:#9a3412;--color-on-action:#fff;--card-bg:#fff;--app-text:#111827}*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui}button,input{font:inherit}[data-test-shell]{padding:16px;background:#e2e8f0} [data-theme=dark]{--color-bg:#111827;--color-surface:#192235;--color-surface-2:#283448;--color-text:#f8fafc;--color-text-muted:#cbd5e1;--color-border:#475569;--color-border-strong:#64748b;--color-primary:#fb923c;--color-primary-bg:#4b2a18;--card-bg:#192235;--app-text:#fff;background:#111827;color:#fff}';
  const server=http.createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname;if(pathname==='/app.js'){res.setHeader('Content-Type','application/javascript');res.end(js);}else if(pathname==='/fixture.json'){res.setHeader('Content-Type','application/json');res.end(fixture);}else if(pathname==='/api/activity/policy'){calls++;res.statusCode=fail?503:200;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(fail?{error:'synthetic'}:policy));}else res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}${css}</style></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
  try {
    browser=await chromium.launch({channel:'chrome',headless:true});
    const page=await browser.newPage({viewport:{width:1360,height:900}});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://**/*',r=>r.abort());
    const url='http://127.0.0.1:'+server.address().port;
    await page.goto(url+'/terms#terms-section-6');
    const section=page.locator('#terms-section-6');await section.waitFor();await page.waitForFunction(()=>Math.abs(document.querySelector('#terms-section-6').getBoundingClientRect().top)<160);
    assert.equal(await page.locator('.legal-policy-sidebar').isVisible(),true);
    const search=page.getByRole('combobox');await search.fill('xxxxxxxxxx');await page.getByText('No results found',{exact:true}).waitFor();
    await page.locator('.legal-policy-sidebar a[href="#terms-section-2"]').click();await page.locator('#terms-section-2').waitFor();assert.equal(await search.inputValue(),'');assert.equal(new URL(page.url()).hash,'#terms-section-2');
    await search.fill('Eligibility');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await page.waitForFunction(()=>document.activeElement.id==='terms-section-2');
    for(const theme of ['light','dark'])for(const lang of ['en','fr','ar'])for(const width of [320,390,1360]){
      await page.setViewportSize({width,height:900});await page.evaluate(async ({theme,lang})=>{document.documentElement.dataset.theme=theme;document.documentElement.style.fontSize='20px';await window.configure({kind:'terms',language:lang});},{theme,lang});
      await page.locator('#terms-section-1').waitFor();await page.waitForFunction(({lang,text})=>document.querySelector('.legal-policy-experience').lang===lang&&document.querySelector('#terms-section-1 h2')?.textContent===text,{lang,text:content[lang].termsContent.sections['1'].blocks[0].text});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${lang} ${theme} ${width} overflow`);
      if(width<1024){assert.equal(await page.locator('.legal-toc-collapsed').isVisible(),true);await page.locator('.legal-toc-collapsed summary').click();const a=page.locator('.legal-toc-collapsed a').nth(1);assert.ok((await a.boundingBox()).height>=44);await a.click();assert.equal(await page.locator('.legal-toc-collapsed').getAttribute('open'),null);}
    }
    await page.evaluate(()=>window.configure({kind:'terms',language:'en',embedded:true}));await page.locator('.legal-policy-embedded').waitFor();
    await page.locator('.legal-toc-collapsed summary').click();const before=new URL(page.url()).hash;await page.locator('.legal-toc-collapsed a[href="/terms#terms-section-3"]').click();assert.equal(new URL(page.url()).hash,before);assert.equal(await page.locator('[data-test-shell]').count(),0);
    await page.evaluate(async()=>{window.failLocale=true;await window.configure({kind:'terms',language:'ht'});});await page.getByRole('alert').waitFor();assert.equal(await page.locator('.legal-policy-section').count(),0);await page.evaluate(()=>{window.failLocale=false;});await page.getByRole('button').click();await page.locator('#terms-section-1').waitFor();assert.equal(await page.locator('#terms-section-1 h2').textContent(),content.ht.termsContent.sections['1'].blocks[0].text);
    fail=true;await page.goto(url+'/privacy/upcoming');await page.getByRole('alert').waitFor();assert.equal(await page.locator('.legal-policy-section').count(),0);fail=false;await page.getByRole('button',{name:'Retry'}).click();await page.getByText('No policy update is scheduled.').waitFor();
    policy={state:'notice_scheduled',planned_effective_at:'2099-01-01T12:00:00Z'};await page.goto(url+'/privacy');await page.locator('#privacy-section-13').waitFor();assert.equal(await page.locator('#privacy-section-14').count(),0);
    await page.addInitScript(()=>{window.failNext=sessionStorage.getItem('fail-next')==='true';});await page.evaluate(()=>sessionStorage.setItem('fail-next','true'));await page.goto(url+'/privacy/upcoming');await page.getByRole('alert').waitFor();assert.equal(await page.locator('.legal-policy-section').count(),0);await page.evaluate(()=>{window.failNext=false;sessionStorage.removeItem('fail-next');});await page.getByRole('button',{name:'Retry'}).click();await page.locator('#privacy-section-14').waitFor();assert.equal(await page.getByRole('heading',{level:1}).textContent(),'Upcoming Privacy Policy');
    // Render the exact reviewed policy bytes containing the legacy null placeholder.
    for(const lang of ['es','fr','ht'])for(const upcoming of [false,true]) {
      await page.evaluate(({lang,upcoming})=>window.configure({kind:'privacy',language:lang,upcoming,embedded:false}),{lang,upcoming});
      await page.waitForFunction(({lang,upcoming})=>document.querySelector('.legal-policy-experience')?.lang===lang&&!!document.querySelector('#privacy-section-14')===upcoming&&!!document.querySelector('#privacy-section-11 a[href="mailto:legal@oxsteed.com"]'),{lang,upcoming});
      const contact=page.locator('#privacy-section-11 a[href="mailto:legal@oxsteed.com"]');
      assert.equal(await contact.textContent(),'legal@oxsteed.com');
      assert.ok(await contact.evaluate(e=>e.previousSibling?.textContent===' '),'email separated from preceding text');
    }
    // Explicit privacy URL language must wait for the verified locale
    // loader; a rejected choice cannot switch the policy underneath it.
    await page.addInitScript(()=>{window.holdLanguage=sessionStorage.getItem('hold-language')==='true';window.failLanguage=sessionStorage.getItem('fail-language')==='true';});
    await page.evaluate(()=>sessionStorage.setItem('hold-language','true'));await page.goto(url+'/privacy?lang=ht');
    await page.waitForFunction(()=>window.languageLoads?.includes('ht')&&typeof window.releaseLanguage==='function');
    assert.equal(await page.evaluate(()=>window.fixtureI18n.language),'en');
    await page.evaluate(()=>{sessionStorage.removeItem('hold-language');window.releaseLanguage();});
    await page.waitForFunction(()=>window.fixtureI18n.language==='ht'&&document.querySelector('.legal-policy-experience')?.lang==='ht');
    await page.evaluate(()=>sessionStorage.setItem('fail-language','true'));await page.goto(url+'/privacy?lang=ht');
    await page.waitForFunction(()=>window.languageLoads?.includes('ht'));
    await page.locator('#privacy-section-1').waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureI18n.language),'en');
    await page.evaluate(()=>sessionStorage.removeItem('fail-language'));
    policy={state:'effective',effective_at:'2026-01-01T12:00:00Z'};await page.goto(url+'/privacy#privacy-section-14');await page.locator('#privacy-section-14').waitFor();await page.waitForFunction(()=>(()=>{const rect=document.querySelector('#privacy-section-14').getBoundingClientRect();return rect.top < innerHeight && rect.bottom > 0 && scrollY > 0;})());
    assert.ok(calls>=5);assert.deepEqual(errors,[]);
    if(process.env.LEGAL_SCREENSHOT_DIR){fs.mkdirSync(process.env.LEGAL_SCREENSHOT_DIR,{recursive:true});for(const [width,lang,theme]of [[1360,'en','light'],[390,'en','light'],[320,'ar','dark']]){await page.setViewportSize({width,height:900});await page.evaluate(async({lang,theme})=>{document.documentElement.dataset.theme=theme;await window.configure({kind:'terms',language:lang});},{lang,theme});await page.locator('#terms-section-1').waitFor();await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(process.env.LEGAL_SCREENSHOT_DIR,`legal-${width}-${lang}-${theme}.png`)});}}
  } finally {await browser?.close();await new Promise(r=>server.close(r));}
});

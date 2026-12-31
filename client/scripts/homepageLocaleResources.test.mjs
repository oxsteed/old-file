import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gzipSync } from 'node:zlib';
import vm from 'node:vm';
import { pickHomepageTranslations, pickAuthTranslations } from './homepageLocaleResources.mjs';
import { isHomepageBootCandidate } from '../src/i18n/homepageBoot.mjs';
import { englishLocalePreloadScript } from './englishLocalePreload.mjs';

const languages = ['en', 'es', 'fr', 'ht', 'ar', 'zh', 'ko', 'sw', 'pt', 'hi', 'vi', 'ru', 'ja', 'de', 'id', 'ur', 'bn', 'it', 'tr', 'th'];
const read = (filename) => JSON.parse(fs.readFileSync(new URL(filename, import.meta.url), 'utf8'));
function equalRetained(actual, original, context) {
  if (actual && typeof actual === 'object' && !Array.isArray(actual)) {
    for (const [key, value] of Object.entries(actual)) equalRetained(value, original[key], `${context}.${key}`);
  } else assert.deepEqual(actual, original, context);
}
test('all twenty homepage catalogs preserve exact original translations and bound locale bytes', () => {
  for (const language of languages) {
    const translation = read(`../src/locales/${language}.json`);
    const common = read(`../src/i18n/locales/${language}/common.json`);
    const partial = pickHomepageTranslations(translation, common);
    equalRetained(partial.translation, translation, language);
    equalRetained(partial.common, common, language + ':common');
    for (const root of ['hero', 'homePage', 'nav', 'footer', 'cookieConsent', 'liveHelpers']) {
      assert.deepEqual(partial.translation[root], translation[root], `${language}:${root}`);
    }
    for (const root of ['navigation', 'actions', 'languageSelector', 'pageMeta']) {
      assert.deepEqual(partial.common[root], common[root], `${language}:common:${root}`);
    }
    assert.ok(!Object.hasOwn(partial.translation, 'credit'), language);
    assert.ok(gzipSync(JSON.stringify(partial)).length < 85 * 1024, `${language} compact locale exceeds 85 KiB gzip`);
  }
});
test('homepage optimization never selects status, protected/deep routes, hinted sessions, installed displays or preview', () => {
  const home = { pathname: '/', hostname: 'oxsteed.com', search: '', sessionHint: false, standalone: false };
  assert.ok(isHomepageBootCandidate(home));
  for (const patch of [{ pathname: '/messages' }, { hostname: 'status.oxsteed.com' }, { search: '?previewAs=guest' }, { sessionHint: true }, { standalone: true }]) {
    assert.equal(isHomepageBootCandidate({ ...home, ...patch }), false);
  }
});
test('homepage preloads only selected locale plus English fallback and route, while other routes retain ordinary hints', () => {
  const script = englishLocalePreloadScript(['/assets/en-0.js'], { en: '/assets/home-en.js', fr: '/assets/home-fr.js' }, ['/assets/HomePage.js', '/assets/HomepageLocaleGate.js'], { en: '/assets/auth-en.js', fr: '/assets/auth-fr.js' }, { '/login': ['/assets/Login.js'], '/join': ['/assets/JoinPage.js'] });
  function run({ path = '/', language = 'en', hint = false, saveData = false, realEntry = true } = {}) {
    const links = [];
    vm.runInNewContext(script, {
      URLSearchParams, window: { navigator: { standalone: false }, location: { pathname: path, hostname: 'oxsteed.com', search: `?lang=${language}` } },
      navigator: { languages: [language], connection: { saveData } },
      localStorage: { getItem: key => key === 'oxs:session-hint' && hint ? 'account' : null },
      document: { documentElement: { hasAttribute: () => realEntry }, createElement: () => ({}), head: { append: node => links.push(node.href) } },
    });
    return links;
  }
  assert.deepEqual(run(), ['/assets/home-en.js', '/assets/HomePage.js', '/assets/HomepageLocaleGate.js']);
  assert.deepEqual(run({ language: 'fr' }), ['/assets/home-en.js','/assets/home-fr.js','/assets/HomePage.js','/assets/HomepageLocaleGate.js']);
  assert.deepEqual(run({ hint: true }), ['/assets/en-0.js']);
  assert.deepEqual(run({ path: '/jobs' }), ['/assets/en-0.js']);
  assert.deepEqual(run({ saveData: true }), []);
  assert.deepEqual(run({ path: '/login' }), ['/assets/auth-en.js', '/assets/Login.js']);
  assert.deepEqual(run({ path: '/join', language: 'fr' }), ['/assets/auth-en.js','/assets/auth-fr.js','/assets/JoinPage.js']);
  assert.deepEqual(run({ path: '/login', hint: true }), ['/assets/en-0.js']);
  assert.deepEqual(run({ realEntry: false }), ['/assets/en-0.js']);

});

test('all twenty auth catalogs preserve exact guest and form translations within a small budget', () => {
  for (const language of languages) {
    const translation = read(`../src/locales/${language}.json`);
    const common = read(`../src/i18n/locales/${language}/common.json`);
    const partial = pickAuthTranslations(translation, common);
    equalRetained(partial.translation, translation, language);
    equalRetained(partial.common, common, language + ':common');
    for (const root of ['login','join','register','signupUpgrade','auth','errors','postalCode']) {
      assert.deepEqual(partial.translation[root], translation[root], `${language}:${root}`);
    }
    assert.ok(!Object.hasOwn(partial.translation, 'homePage'));
    assert.ok(!Object.hasOwn(partial.translation, 'credit'));
    assert.ok(gzipSync(JSON.stringify(partial)).length < 65 * 1024, language);
  }
});
test('only eligible guest login and join select the shared auth locale group', () => {
  for (const pathname of ['/login','/join']) {
    const settings = { pathname, hostname: 'oxsteed.com', search: '?returnTo=%2Fdashboard', sessionHint: false, standalone: false };
    assert.equal(isHomepageBootCandidate(settings), 'auth');
    for (const patch of [{ sessionHint:true },{ standalone:true },{ search:'?previewAs=guest' },{ hostname:'status.oxsteed.com' }]) {
      assert.equal(isHomepageBootCandidate({...settings,...patch}), false);
    }
  }
});

test('critical style hints match the eligible route and never introduce eager font requests',()=>{
  const script=englishLocalePreloadScript([], {en:'/home-en.js',ar:'/home-ar.js'},[],{en:'/auth-en.js',ar:'/auth-ar.js'}, {}, {'/':['/home.css'],'/login':['/login.css'],'/join':['/join.css']});
  function run(pathname,language,saveData=false) {
    const links=[];
    vm.runInNewContext(script,{URLSearchParams,window:{navigator:{},location:{pathname,hostname:'oxsteed.com',search:'?lang='+language}},navigator:{languages:[language],connection:{saveData}},localStorage:{getItem:()=>null},document:{documentElement:{hasAttribute:()=>true},createElement:()=>({}),head:{append:node=>links.push(node)}}});
    return links.filter(link=>link.rel==='preload').map(link=>[link.as,link.href]);
  }
  assert.deepEqual(run('/','en'),[['style','/home.css']]);
  assert.deepEqual(run('/','ar'),[['style','/home.css']]);
  assert.deepEqual(run('/login','en'),[['style','/login.css']]);
  assert.deepEqual(run('/join','ar'),[['style','/join.css']]);
  assert.deepEqual(run('/jobs','en'),[]);
  assert.deepEqual(run('/','en',true),[]);
});

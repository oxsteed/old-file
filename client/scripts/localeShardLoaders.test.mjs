// The legacy catalogs are split into N shards at build time, and
// src/i18n/index.js imports a fixed list of shards per language and slices
// the first localeLegacyShardCounts[lang] (default 3) modules as legacy
// shards. If a catalog grows into another shard and the loader is not
// updated, that shard's keys silently disappear and the namespaced bundles
// shift position. This test runs the real splitter and checks the two agree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const languages = ['en', 'es', 'fr', 'ht', 'ar', 'zh', 'ko', 'sw', 'pt', 'hi', 'vi', 'ru', 'ja', 'de', 'id', 'ur', 'bn', 'it', 'tr', 'th'];

test('every generated legacy shard is imported and counted by the locale loader', () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/splitLocaleCatalogs.mjs')]);
  const generated = fs.readdirSync(path.join(root, 'src/locales/generated'));
  const index = fs.readFileSync(path.join(root, 'src/i18n/index.js'), 'utf8');
  const countsMatch = index.match(/const localeLegacyShardCounts = (\{[^}]*\});/);
  assert.ok(countsMatch, 'localeLegacyShardCounts must exist');
  const counts = Function(`return ${countsMatch[1]}`)();
  for (const language of languages) {
    const shardCount = generated.filter((name) => new RegExp(`^${language}-\\d+\\.json$`).test(name)).length;
    const loader = index.match(new RegExp(`\\n  ${language}: \\(\\) => Promise\\.all\\(\\[([\\s\\S]*?)\\n  \\]\\),`));
    assert.ok(loader, `${language}: loader block`);
    const imported = [...loader[1].matchAll(new RegExp(`generated/${language}-(\\d+)\\.json`, 'g'))].map((m) => Number(m[1]));
    assert.deepEqual(imported, Array.from({ length: shardCount }, (_, i) => i), `${language}: imports every shard in order`);
    assert.equal(counts[language] || 3, shardCount, `${language}: localeLegacyShardCounts`);
  }
});

// The compact fallback is a build-only reduction of an already complete
// selected language. This is an actual i18next resolver equivalence test,
// not a comparison of static JSON key counts.
test('compact English fallback is resolver-equivalent for every omitted path in all 19 languages', { timeout: 180000 }, async () => {
  const { default: i18next } = await import('i18next');
  const { branchCovered, eligibleFallbackRoots, constrainFallbackRoots, containsNestedLookup } = await import('./compactEnglishFallback.mjs');
  const { gzipSync } = await import('node:zlib');
  const generatedPath = path.join(root, 'src/locales/generated');
  const generated = fs.readdirSync(generatedPath);
  const readGenerated = name => JSON.parse(fs.readFileSync(path.join(generatedPath, name), 'utf8'));
  const legacy = lang => Object.assign({}, ...generated.filter(name => new RegExp(`^${lang}-\\d+\\.json$`).test(name)).map(readGenerated));
  const full = legacy('en');
  const compactNames = generated.filter(name => /^en-fallback-\d+\.json$/.test(name));
  assert.equal(compactNames.length, generated.filter(name => /^en-\d+\.json$/.test(name)).length);
  const compact = Object.assign({}, ...compactNames.map(readGenerated));
  const omitted = Object.keys(full).filter(key => !Object.hasOwn(compact, key));
  assert.ok(omitted.length > 0);
  for (const [key, value] of Object.entries(compact)) assert.deepEqual(value, full[key], `retained English root ${key}`);
  for (const key of omitted) assert.ok(!/legal|terms|privacy|clinic|admin|support|credit|payment|invoice|wallet|refund|quote|dispute|security|consent|verification|auth|kyc/i.test(key));
  const paths = [];
  function walk(key, value) {
    paths.push({ key, object: typeof value === 'object' });
    if (value && typeof value === 'object') for (const [child, nested] of Object.entries(value)) walk(`${key}.${child}`, nested);
  }
  for (const key of omitted) walk(key, full[key]);
  const createResources = (language, translation) => {
    const entries = Object.fromEntries(['common','translator','credit','attention','statements'].map(ns => [
      ns, JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/locales', language, `${ns}.json`), 'utf8')),
    ]));
    return { translation, ...entries, support: translation.support || {}, adminQuoteRequests: translation.adminQuoteRequests || {} };
  };
  const namespaces = ['translation','common','translator','credit','support','adminQuoteRequests','attention','statements'];
  const make = async (language, en, selected) => {
    const i = i18next.createInstance();
    await i.init({ resources:{ en:createResources('en',en), [language]:createResources(language,selected) },
      lng:language, fallbackLng:'en', supportedLngs:languages, ns:namespaces, defaultNS:'translation',
      fallbackNS:['common'], interpolation:{escapeValue:false}, react:{useSuspense:false} });
    return i;
  };
  let comparisons = 0;
  for (const language of languages.filter(code => code !== 'en')) {
    const selected = legacy(language);
    for (const key of omitted) assert.ok(branchCovered(full[key], selected[key]), `${language} lacks ${key}`);
    const [original, reduced] = await Promise.all([make(language, full, selected),make(language, compact, selected)]);
    for (const { key, object } of paths) {
      const opts = object ? [{returnObjects:true}] : [{}, {count:0}, {count:1}, {count:2}, {count:5,context:'female'}, {context:'male'}, {defaultValue:'__unexpected__'}];
      for (const option of opts) {
        assert.deepEqual(reduced.t(key,option), original.t(key,option), `${language} fallback parity ${key}`);
        comparisons += 1;
      }
    }
    // Synthetic ambiguity must survive the eligibility helper.
    const roots = eligibleFallbackRoots({ safe:{label:'English'}, plural:{item_one:'One',item_other:'Other'}, blank:'Text', fallback:'English', privacyPage:{title:'Privacy'} });
    constrainFallbackRoots(roots,{safe:{label:'English'},blank:'Text',fallback:'English'}, {safe:{label:'Localized'},blank:'',fallback:null});
    assert.deepEqual([...roots], ['safe']);
    assert.ok(containsNestedLookup({ safe: { label: '$t(other)' } }));
  }
  const bytes = names => names.reduce((sum,name)=>sum+gzipSync(fs.readFileSync(path.join(generatedPath,name))).length,0);
  const before = bytes(generated.filter(name => /^en-\d+\.json$/.test(name)));
  const after = bytes(compactNames);
  assert.ok(before-after > 100*1024, 'bounded first wave should avoid at least 100 KiB gzip on current source');
  console.log(JSON.stringify({ omittedRoots:omitted.length, paths:paths.length, resolverComparisons:comparisons, rawJsonGzipBefore:before, rawJsonGzipAfter:after }));
});

test('real bootstrap requests only compact English until switch; full English and recovery paths still work', { timeout: 120000 }, () => {
  for (const [language,mode] of [['ht','public'],['fr','public'],['ar','public'],['en','public'],['ht','admin'],['ht','missing-compact']]) {
    const output = execFileSync(process.execPath,[path.join(root,'scripts/compactEnglishRuntime.fixture.mjs'),language,mode],{encoding:'utf8'});
    assert.match(output,/omittedRoots/);
  }
  const source = read('src/i18n/index.js');
  const privacy = read('src/pages/privacy.tsx');
  assert.match(privacy,/ensureLanguageLoaded\(locale\)\.then/);
  assert.match(privacy,/active && new URLSearchParams/);
  const languageContext = read('src/context/LanguageContext.jsx');
  assert.match(languageContext,/createVerifiedLanguageSelection/);
  assert.match(languageContext,/selection.current.choose\(normalizeLanguage\(code\)\)/);
  assert.match(source,/normalizedCode === initialLanguage \? Promise\.resolve\(\) : installFullEnglish\(\)/);
});

test('conditional English preload follows URL, saved language, browser preference and save-data', async () => {
  const { shouldPreloadEnglish, englishLocalePreloadScript } = await import('./englishLocalePreload.mjs');
  const vm = await import('node:vm');
  assert.equal(shouldPreloadEnglish({search:'?lang=ht',stored:'en',preferred:['en']}), false);
  assert.equal(shouldPreloadEnglish({search:'?lng=en-US',stored:'ht',preferred:['fr']}), true);
  assert.equal(shouldPreloadEnglish({stored:'fr-HT',preferred:['en']}), false);
  assert.equal(shouldPreloadEnglish({preferred:['xx','ar']}), false);
  assert.equal(shouldPreloadEnglish({preferred:['en-US']}), true);
  assert.equal(shouldPreloadEnglish({preferred:['en'],connection:{saveData:true}}), false);
  assert.equal(shouldPreloadEnglish({preferred:['en'],connection:{effectiveType:'3g'}}), false);
  for (const [language, expect] of [['en',1],['ht',0],['fr',0]]) {
    const appended = [];
    vm.runInNewContext(englishLocalePreloadScript(['/assets/en-0-fixture.js']), {
      URLSearchParams, window:{location:{search:`?lang=${language}`}}, localStorage:{getItem:()=>null},
      navigator:{languages:[language]}, document:{createElement:()=>({}),head:{append:node=>appended.push(node)}},
    });
    assert.equal(appended.length,expect);
  }
});

test('failed language switch preserves the verified preference, blocks reload while pending, and ignores stale intents', async () => {
  const {createVerifiedLanguageSelection}=await import('../src/i18n/verifiedLanguageSelection.mjs');
  let verified='ht',saved='ht',guards=0;
  const pending=new Map(),failures=[];
  const selection=createVerifiedLanguageSelection({
    getVerified:()=>verified,readPreference:()=>saved,persist:code=>{saved=code},
    load:code=>new Promise((resolve,reject)=>pending.set(code,{resolve,reject})),
    commit:code=>{verified=code},onFailure:(code,source)=>failures.push([code,source]),
    deferUpdates:()=>{guards++;return ()=>{guards--}},
  });
  const failed=selection.choose('en');
  await Promise.resolve();
  assert.equal(guards,1);
  assert.equal(saved,'ht');assert.equal(verified,'ht');
  pending.get('en').reject(new Error('offline missing full English shard'));
  assert.equal(await failed,false);
  assert.deepEqual([verified,saved,guards],['ht','ht',0]);
  assert.deepEqual(failures,[['en','local']]);

  const stale=selection.choose('en');await Promise.resolve();
  assert.equal(await selection.choose('ht'),true);
  pending.get('en').resolve();assert.equal(await stale,false);
  assert.deepEqual([verified,saved,guards],['ht','ht',0]);

  const retry=selection.choose('en');await Promise.resolve();
  pending.get('en').resolve();assert.equal(await retry,true);
  assert.deepEqual([verified,saved,guards],['en','en',0]);

  // A newer cross-tab verified preference supersedes earlier intent.
  const old=selection.choose('fr');await Promise.resolve();
  assert.equal(selection.hasLocalPending(),true);
  saved='ar';const external=selection.choose('ar','storage');await Promise.resolve();
  pending.get('fr').resolve();assert.equal(await old,false);
  pending.get('ar').resolve();assert.equal(await external,true);
  assert.deepEqual([verified,saved,guards],['ar','ar',0]);
});

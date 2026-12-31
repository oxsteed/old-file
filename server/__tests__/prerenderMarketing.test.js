'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const prerenderPublicPages = require('../middleware/prerenderHelperProfile');

function buildApp() {
  const app = express();
  app.use(require('../middleware/securityHeaders'));
  app.use(prerenderPublicPages);
  return app;
}

describe('localized marketing SEO shell', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    resetMocks();
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  test('ordinary public startup previews preserve SEO and never serve a guest snapshot to uncertain sessions', async () => {
    await require('../services/access/featureRegistry').getRegistry();
    for (const route of ['/', '/login', '/join']) {
      const result=await request(buildApp()).get(route+'?lang=fr');
      expect(result.status).toBe(200);
      expect(result.text).toContain('id="ox-public-preview" lang="fr"');
      expect(result.text).toContain('aria-hidden="true" inert');
      expect(result.text).toContain('id="ox-preview-css"');
      const csp=result.headers['content-security-policy'];
      const crypto=require('node:crypto');
      const scripts=[...result.text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(match=>/id="oxs-startup-/.test(match[1]));
      expect(scripts).toHaveLength(4);
      for(const [,attrs,source] of scripts){
        const hash="'sha256-"+crypto.createHash('sha256').update(source.replace(/\r\n?/g,'\n')).digest('base64')+"'";
        for(const directive of ['script-src','script-src-elem'])expect(csp.split(';').find(part=>part.startsWith(directive+' '))).toContain(hash);
      }
      expect(csp.split(';').find(part=>part.startsWith('script-src '))).not.toContain("'unsafe-inline'");
      expect(result.headers['cache-control']).toBe('private, no-store');
      expect(result.headers.vary).toContain('Cookie');
      expect(result.headers.vary).toContain('Accept-Language');
      if(route==='/login')expect(result.headers['x-robots-tag']).toContain('noindex');
      else expect(result.text).toContain('id="ssr-shell"');
      for(const cookie of ['oxsteed_access=synthetic-expired','oxsteed_rt=synthetic-expired']){
        const pending=await request(buildApp()).get(route).set('Cookie',cookie);
        expect(pending.text).not.toContain('id="ox-public-preview"');
        expect(pending.headers['cache-control']).toContain('no-store');
      }
    }
    const invite=await request(buildApp()).get('/join?invite=synthetic');
    expect(invite.text).not.toContain('id="ox-public-preview"');
    const arabic=await request(buildApp()).get('/?lang=ar');
    expect(arabic.text).toContain('id="ox-public-preview" lang="ar" dir="rtl"');
  });

  test('custom launch policies retain ordinary homepage SEO rather than flash a feature', async () => {
    const registry=require('../services/access/featureRegistry');
    await registry.getRegistry();
    const original=registry.effectiveLevelSync;
    const discover=require('../services/access/featureCatalog').featureKeyForLaunchKey('discoverEverything');
    const spy=jest.spyOn(registry,'effectiveLevelSync').mockImplementation(key=>key===discover?'invite_only':original(key));
    try {
      const response=await request(buildApp()).get('/');
      expect(response.status).toBe(200);
      expect(response.text).toContain('id="ssr-shell"');
      expect(response.text).not.toContain('id="ox-public-preview"');
    } finally{spy.mockRestore()}
  });

  test('guest preview navbar respects actual starter-sector projection without hiding public content CTA', async () => {
    const registry=require('../services/access/featureRegistry');
    await registry.getRegistry();
    const {sectors}=await registry.resolveSectors(null);
    expect(sectors.learn.visible).toBe(false);
    expect(sectors.direct_booking.allowed).toBe(true);
    const result=await request(buildApp()).get('/?lang=en');
    const preview=result.text.split('id="ox-public-preview"')[1]?.split('id="ox-preview-status"')[0];
    expect(preview).toBeTruthy();
    const nav=[...preview.matchAll(/<nav\b[^>]*>[\s\S]*?<\/nav>/g)].map(match=>match[0]).join('');
    const locale=require('../../client/src/locales/en.json');
    expect(nav).not.toContain(locale.nav.learnToDiy);
    expect(nav).toContain(locale.nav.signIn);
    expect(preview).toContain(locale.homePage.lanes.directCta);
    expect(preview).not.toContain('data-ox-preview-nav=');
  });

  test('uncertain registry and failed page-visibility snapshots decline the optional preview', async () => {
    const registry=require('../services/access/featureRegistry');
    const visibility=require('../services/pageVisibility');
    registry._resetForTests();
    const uncertain=await request(buildApp()).get('/');
    expect(uncertain.status).toBe(200);
    expect(uncertain.text).not.toContain('id="ox-public-preview"');
    expect(uncertain.text).toContain('id="ssr-shell"');
    mockQuery.mockRejectedValueOnce(new Error('synthetic registry sector outage'));
    await registry.getRegistry();
    expect(registry.isPublicPreviewPolicySnapshotKnown()).toBe(false);
    registry._resetForTests();
    await registry.getRegistry();
    visibility.invalidateCache();
    mockQuery.mockRejectedValueOnce(new Error('synthetic visibility outage'));
    try {
      const login=await request(buildApp().use((_req,res)=>res.send('ordinary login'))).get('/login');
      expect(login.status).toBe(200);
      expect(login.text).not.toContain('id="ox-public-preview"');
    } finally{visibility.invalidateCache()}
  });

  test('custom policy for a visible homepage content CTA suppresses snapshot as well as navbar policy', async () => {
    const registry=require('../services/access/featureRegistry');
    await registry.getRegistry();
    const original=registry.sectorLevelOf;
    const spy=jest.spyOn(registry,'sectorLevelOf').mockImplementation(key=>key==='direct_booking'?'off':original(key));
    try {
      const response=await request(buildApp()).get('/');
      expect(response.status).toBe(200);
      expect(response.text).toContain('id="ssr-shell"');
      expect(response.text).not.toContain('id="ox-public-preview"');
    } finally{spy.mockRestore()}
  });

  test('the support hub is served at /support, never redirected to the retired escalation door', async () => {
    // This harness mounts only the prerender middleware, so a passed-
    // through request ends as a 404 here; in the full app the SPA
    // shell serves the hub. What must never happen is the old 301.
    const res = await request(buildApp()).get('/support');

    expect(res.status).not.toBe(301);
    expect(res.headers.location || '').not.toContain('/support/escalation');
  });

  test('localizes crawlable navigation links and labels', async () => {
    const res = await request(buildApp()).get('/direct/services?lang=es');

    expect(res.status).toBe(200);
    expect(res.headers['content-language']).toBe('es');
    expect(res.text).toMatch(/<html\b[^>]*\slang="es"(?=\s|>)[^>]*>/);
    expect(res.text).toContain('Explora OxSteed');
    expect(res.text).toContain('Consulta el \u00e1rea de servicio');
    expect(res.text).toContain('href="https://oxsteed.com/direct/service-area?lang=es"');
    expect(res.text).toContain('href="https://oxsteed.com/direct/request-quote?lang=es"');
    expect(res.text).not.toContain('>Explore OxSteed<');
  });

  test('links the organization schema to the verified app listing', async () => {
    const res = await request(buildApp()).get('/');

    expect(res.status).toBe(200);
    expect(res.text).toContain('"sameAs":["https://apps.apple.com/us/app/oxsteed-marketplace/id6784977367"]');
    expect(res.text).toContain('"alternateName":"OxSteed Marketplace"');
  });

  test('localizes homepage navigation schema and search action', async () => {
    const res = await request(buildApp()).get('/?lang=es');

    expect(res.status).toBe(200);
    expect(res.text).toContain('"inLanguage":"es"');
    expect(res.text).toContain('"name":"Encuentra ayudantes locales"');
    expect(res.text).toContain('"name":"Únete a OxSteed"');
    expect(res.text).toContain('"url":"https://oxsteed.com/helpers?lang=es"');
    expect(res.text).toContain('https://oxsteed.com/helpers?lang=es&q={search_term_string}');
  });

  test('initial homepage HTML exposes the real localized hero without waiting for React', async () => {
    const en = await request(buildApp()).get('/');
    const es = await request(buildApp()).get('/?lang=es');
    expect(en.status).toBe(200);
    expect(es.status).toBe(200);
    expect(en.text).toContain('<h1>Local Help, When You Need It</h1>');
    expect(es.text).toContain('<h1>Ayuda Local, Cuando la Necesitas</h1>');
    expect(en.text).toContain('OxSteed - Hire Local Help Today');
    expect(en.text).toContain('href="https://oxsteed.com/helpers"');
  });

  test('localizes the Direct geographic schema label', async () => {
    const res = await request(buildApp()).get('/direct?lang=fr');

    expect(res.status).toBe(200);
    expect(res.text).toContain('"name":"Dans un rayon de 60 miles autour de Springfield, Ohio"');
  });

  test('keeps localized Direct metadata explicit about coverage', async () => {
    const landing = await request(buildApp()).get('/direct?lang=es');
    const quote = await request(buildApp()).get('/direct/request-quote?lang=es');

    expect(landing.status).toBe(200);
    expect(landing.text).toContain('dentro de 60 millas de Springfield, Ohio');
    expect(quote.status).toBe(200);
    expect(quote.text).toContain('servicio dentro de 60 millas');
  });

  test('keeps the operational status page out of search with one canonical shell', async () => {
    const mainStatus = await request(buildApp()).get('/status');
    const statusHost = await request(buildApp()).get('/').set('Host', 'status.oxsteed.com');

    for (const res of [mainStatus, statusHost]) {
      expect(res.status).toBe(200);
      expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
      expect(res.text).toContain('<title data-rh="true">OxSteed Status</title>');
      expect(res.text).toContain('rel="canonical" href="https://status.oxsteed.com/"');
      expect(res.text).toContain('<h1>OxSteed Status</h1>');
      expect(res.text).not.toContain('OxSteed - Hire Local Help Today');
    }
  });

  test('renders a complete Media landing metadata contract', async () => {
    const res = await request(buildApp()).get('/media');

    expect(res.status).toBe(200);
    expect(res.text).toContain('<title data-rh="true">OxSteed Media | Local updates</title>');
    expect(res.text).toContain('property="og:image"');
    expect(res.text).toContain('name="twitter:image"');
    expect(res.text).toContain('"@type":"CollectionPage"');
  });

  test('exposes the upcoming privacy policy as a crawlable canonical page', async () => {
    const res = await request(buildApp()).get('/privacy/upcoming?lang=fr');

    expect(res.status).toBe(200);
    expect(res.headers['content-language']).toBe('fr');
    expect(res.text).toContain('<title data-rh="true">Prochaine Politique de confidentialité | OxSteed</title>');
    expect(res.text).toContain('rel="canonical" href="https://oxsteed.com/privacy/upcoming?lang=fr"');
    expect(res.text).toContain('hreflang="x-default"');
  });

  test('localizes Media landing metadata for share previews', async () => {
    const res = await request(buildApp()).get('/media?lang=es');

    expect(res.status).toBe(200);
    expect(res.headers['content-language']).toBe('es');
    expect(res.text).toMatch(/<html\b[^>]*\slang="es"(?=\s|>)[^>]*>/);
    expect(res.text).toContain('<title data-rh="true">OxSteed Media | OxSteed</title>');
    expect(res.text).toContain('Actualizaciones locales de ayudantes, negocios y restaurantes verificados en OxSteed.');
    expect(res.text).toContain('property="og:locale" content="es_ES"');
    expect(res.text).toContain('"inLanguage":"es"');
  });

  test('serves the careers directory as a crawlable localized page', async () => {
    const res = await request(buildApp()).get('/careers?lang=es');

    expect(res.status).toBe(200);
    expect(res.headers['content-language']).toBe('es');
    expect(res.headers['x-robots-tag']).toBeUndefined();
    expect(res.text).toMatch(/<html\b[^>]*\slang="es"(?=\s|>)[^>]*>/);
    expect(res.text).toContain('<title data-rh="true">Empleos en OxSteed | OxSteed</title>');
    expect(res.text).toContain('rel="canonical" href="https://oxsteed.com/careers?lang=es"');
    expect(res.text).toContain('hreflang="fr" href="https://oxsteed.com/careers?lang=fr"');
    expect(res.text).toContain('"@type":"CollectionPage"');
  });

  test('serves public career openings with JobPosting structured data', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{
      id: 77,
      title: 'Line Cook',
      description: 'Cook meals for a busy local kitchen.',
      published_at: '2026-10-01T00:00:00.000Z',
      created_at: '2026-10-01T00:00:00.000Z',
      applications_close_at: null,
      closes_at: null,
      employer_name: 'OxSteed',
    }] });

    const res = await request(buildApp()).get('/careers/77');

    expect(res.status).toBe(200);
    expect(res.headers['x-robots-tag']).toBeUndefined();
    expect(res.text).toContain('<title data-rh="true">Line Cook | OxSteed</title>');
    expect(res.text).toContain('rel="canonical" href="https://oxsteed.com/careers/77"');
    expect(res.text).toContain('hreflang="es" href="https://oxsteed.com/careers/77?lang=es"');
    expect(res.text).toContain('"@type":"JobPosting"');
    expect(res.text).toContain('<h1>Line Cook</h1>');
    expect(mockQuery.mock.calls[0][0]).toMatch(/FROM career_openings/);
    expect(mockQuery.mock.calls[0][0]).toMatch(/o\.status = 'open'/);
    expect(mockQuery.mock.calls[0][0]).toMatch(/o\.moderation_status = 'ok'/);
    expect(mockQuery.mock.calls[0][0]).toMatch(/o\.is_internal = FALSE/);
  });

  test('keeps non-public career openings out of search with a 404 shell', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp()).get('/careers/77');

    expect(res.status).toBe(404);
    expect(res.text).toContain('Career Opening Not Found | OxSteed');
    expect(res.text).toContain('name="robots" content="noindex, nofollow"');
  });

  test('keeps the career application confirm step out of search', async () => {
    const res = await request(buildApp()).get('/careers/77/confirm');

    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(res.text).not.toContain('"@type":"JobPosting"');
  });

  test('localizes eligible public profile metadata and structured data', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{
        id: '123e4567-e89b-12d3-a456-426614174000',
        first_name: 'Alex',
        last_name: 'Helper',
        display_name_preference: null,
        primary_business_name: '</script><img src=x onerror=alert(1)>',
        profile_headline: 'Home repair specialist',
        bio_short: '</script><img src=x onerror=alert(1)>',
        bio_long: null,
        profile_photo_url: null,
        cover_photo_url: null,
        service_city: 'Springfield',
        service_state: 'OH',
        service_zip: '45503',
        service_radius_miles: 60,
        hourly_rate_min: 50,
        avg_rating: 5,
        total_reviews: 2,
        is_identity_verified: true,
        is_background_checked: true,
      }] })
      .mockResolvedValueOnce({ rows: [{ skill_name: 'Carpentry', category_name: 'Home repair' }] });

    const legacy = await request(buildApp()).get('/helpers/public/123e4567-e89b-12d3-a456-426614174000?lang=es');

    expect(legacy.status).toBe(301);
    expect(legacy.headers.location).toContain('/helpers/123e4567-e89b-12d3-a456-426614174000');

    const res = await request(buildApp()).get('/helpers/123e4567-e89b-12d3-a456-426614174000?lang=es');

    expect(res.status).toBe(200);
    expect(res.headers['content-language']).toBe('es');
    expect(res.text).toMatch(/<html\b[^>]*\slang="es"(?=\s|>)[^>]*>/);
    expect(res.text).toContain('rel="canonical" href="https://oxsteed.com/helpers/123e4567-e89b-12d3-a456-426614174000?lang=es"');
    expect(res.text).toContain('hreflang="fr" href="https://oxsteed.com/helpers/123e4567-e89b-12d3-a456-426614174000?lang=fr"');
    expect(res.text).toContain('"inLanguage":"es"');
    expect(res.text).toContain('"url":"https://oxsteed.com/helpers/123e4567-e89b-12d3-a456-426614174000?lang=es"');
    expect(res.text).not.toContain('</script><img src=x onerror=alert(1)>');
    expect(res.text).toContain('\\u003c/script>\\u003cimg src=x onerror=alert(1)>');
  });
});

// Opt-in local benchmark capture: uses the same disposable database mocks,
// real production prerender and CSP middleware, never a live service.
if(process.env.STARTUP_CAPTURE_DIR) {
  test('capture exact public startup documents for local measurement',async()=>{
    const fs=require('node:fs'),path=require('node:path');
    const previous=process.env.NODE_ENV;
    process.env.NODE_ENV='production';resetMocks();
    await require('../services/access/featureRegistry').getRegistry();
    try{
      const app=buildApp();
      app.use((_req,res)=>res.type('html').send(fs.readFileSync(path.join(__dirname,'../../client/dist/index.html'),'utf8')));
      const out=process.env.STARTUP_CAPTURE_DIR;
      fs.mkdirSync(out,{recursive:true});
      for(const [route,file] of [['/','home'],['/login','login'],['/join','join']]){
        const response=await request(app).get(route+'?lang=en').set('Accept-Language','en-US,en;q=0.9');
        expect(response.status).toBe(200);
        fs.writeFileSync(path.join(out,file+'.html'),response.text);
      }
    } finally {process.env.NODE_ENV=previous;}
  });
}

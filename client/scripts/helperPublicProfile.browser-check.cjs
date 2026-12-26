const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

test('public helper profile redesign: collapsed accordion, honest empty states, orange mobile bar', { timeout: 120000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en.json'), 'utf8'));
  const arabic = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/ar.json'), 'utf8'));
  // CI runs browser tests before the production build. A local built stylesheet
  // is optional visual-QA evidence, never a prerequisite for these regressions.
  const assets = path.join(root, 'dist/assets');
  const entryCss = fs.existsSync(assets) && fs.readdirSync(assets).find(name => /^src-.*\.css$/.test(name));
  const baseStyles = entryCss ? fs.readFileSync(path.join(assets, entryCss), 'utf8') : '';
  const mocks = {
    i18n: `import engine from 'i18next'; export const LANGUAGES = [{code:'en',name:'English',native:'English',flag:'🇺🇸'},{code:'ar',name:'Arabic',native:'العربية',flag:'🇸🇦'}];
      export const detectInitialLanguage=()=> 'en'; export const ensureLanguageLoaded=async()=>{};
      const instance=engine.createInstance(); instance.init({initImmediate:false,lng:'en',fallbackLng:'en',resources:{en:{translation:window.catalog},ar:{translation:window.arabic}},interpolation:{escapeValue:false}});
      export default instance;`,
  };
  const bundle = await build({
    stdin: {
      resolveDir: root, loader: 'jsx', contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client'; import {I18nextProvider, useTranslation} from 'react-i18next';
      import i18n from './src/i18n';
      import ProfileAccordion from './src/components/helperProfile/ProfileAccordion';
      import ProfileEmptyState from './src/components/helperProfile/ProfileEmptyState';
      import ProfileSectionNav from './src/components/helperProfile/ProfileSectionNav';
      import HelperProfileHero from './src/components/helperProfile/HelperProfileHero';
      import BookingRail from './src/components/helperProfile/BookingRail';
      import MobileProfileBar from './src/components/helperProfile/MobileProfileBar';
      import TrustSection from './src/components/helperProfile/TrustSection';
      import { computeAboutSummary, computeServicesSummary, computeAvailabilitySummary, computeLocationSummary, computeGallerySummary, computeTrustSummary, computeSkillsSummary, computeReviewsSummary, computeReliabilitySummary, computeFaqSummary, computePoliciesSummary, priceLineForServices } from './src/utils/helperPublicProfile';
      var EMPTY_HELPER = { id: '426f2c12-99d8-4d1b-83bd-25731e0be0e9', businessName: 'scoliare', ownerName: '', tagline: '', bio: '', avatar: '', coverImage: '', rating: 0, reviewCount: 0, jobsCompleted: 0, memberSince: '2026-09-01T00:00:00.000Z', verified: true, responseTime: 'Varies', responseRate: 0, badges: [{ id: 'v', label: 'ID Verified', icon: 'badge-check', variant: 'verified' }], categories: [], city: '', state: '', availabilityStatus: 'online', isAvailableNow: false };
      var EMPTY_LOCATION = { city: '', state: '', zip: '', serviceRadius: 10, radiusUnit: 'miles', servesRemotely: false };
      var EMPTY_AVAILABILITY = { hasTemplate: false, days: [], summary: { state: 'none' }, bookingBufferMinutes: 0, isOnline: true, isAvailableNow: false, responseTime: 'Varies' };
      var FILLED_HELPER = { id: '426f2c12-99d8-4d1b-83bd-25731e0be0e9', businessName: 'FixIt Pro', ownerName: 'Ana Ruiz', tagline: 'Ten years fixing sinks across Springfield.', bio: 'Ten years fixing sinks across Springfield. Licensed and insured.', avatar: '', coverImage: '', rating: 4.9, reviewCount: 42, jobsCompleted: 38, memberSince: '2021-03-01T00:00:00.000Z', verified: true, responseTime: '~1 hr', responseRate: 96, completionRate: 97, badges: [{ id: 'v', label: 'ID Verified', icon: 'badge-check', variant: 'verified' }, { id: 't', label: 'Top rated', icon: 'star', variant: 'top_rated' }], categories: ['Plumbing'], city: 'Austin', state: 'TX', availabilityStatus: 'online', isAvailableNow: true, licenses: [{ name: 'Master Plumber', number: 'MP-123', issuer: 'State Board', state: 'TX' }], insurance: [{ name: 'General liability', number: 'GL-456' }], skills: ['Plumbing', 'Tiling'], skillBadges: [{ id: '1', label: 'Drain Care', category: 'Plumbing' }], skillEndorsements: { Plumbing: 12 } };
      var FILLED_SERVICES = [{ id: 'a', name: 'Drain unclog', description: 'Clears slow drains.', price: 85, priceUnit: 'flat', category: 'Plumbing' }, { id: 'b', name: 'Leak repair', description: 'Finds and fixes leaks.', price: 65, priceUnit: 'hour', category: 'Plumbing' }, { id: 'c', name: 'Consult', description: 'Advice visit.', price: 0, priceUnit: 'quote', category: 'Plumbing' }];
      var FILLED_LOCATION = { city: 'Austin', state: 'TX', zip: '78701', serviceRadius: 10, radiusUnit: 'miles', servesRemotely: false };
      var FILLED_AVAILABILITY = { hasTemplate: true, days: [], summary: { state: 'open-now', openUntilMin: 1080 }, bookingBufferMinutes: 0, isOnline: true, isAvailableNow: true, responseTime: '~1 hr' };
      var FILLED_GALLERY = [{ id: '1', url: 'https://example.com/1.jpg', alt: 'Fixed sink', type: 'photo' }, { id: '2', url: 'https://example.com/2.jpg', alt: 'New faucet', type: 'photo' }];
      var FILLED_FAQS = [{ id: '1', question: 'Do you bring parts?', answer: 'Yes, common parts are on the truck.' }, { id: '2', question: 'How fast can you come?', answer: 'Usually same day.' }];
      var FILLED_POLICIES = [{ id: '1', title: 'Cancellation', content: 'Free cancellation 24 hrs before service.', icon: 'calendar-x' }];
      function App() {
        var t = useTranslation().t;
        var locale = 'en';
        var profileState = React.useState('empty');
        var profile = profileState[0]; var setProfile = profileState[1];
        var openState = React.useState(null);
        var openSection = openState[0]; var setOpenSection = openState[1];
        var onlineState = React.useState(true);
        var online = onlineState[0]; var setOnline = onlineState[1];
        var savedState = React.useState(false);
        var saved = savedState[0]; var setSaved = savedState[1];
        var helper = profile === 'empty' ? EMPTY_HELPER : FILLED_HELPER;
        var services = profile === 'empty' ? [] : FILLED_SERVICES;
        var location = profile === 'empty' ? EMPTY_LOCATION : FILLED_LOCATION;
        var availability = profile === 'empty' ? EMPTY_AVAILABILITY : FILLED_AVAILABILITY;
        var gallery = profile === 'empty' ? [] : FILLED_GALLERY;
        var faqs = profile === 'empty' ? [] : FILLED_FAQS;
        var policies = profile === 'empty' ? [] : FILLED_POLICIES;
        var shownHelper = online ? helper : Object.assign({}, helper, { availabilityStatus: 'offline' });
        window.switchProfile = function(p) { setProfile(p); setOpenSection(null); };
        window.setOnline = function(v) { setOnline(v); };
        window.clicks = window.clicks || { message: 0, book: 0, save: 0, postJob: 0, openChat: 0 };
        var displayName = helper.businessName || helper.ownerName;
        var summaries = {
          about: computeAboutSummary(helper, t),
          services: computeServicesSummary(services, t, locale),
          availability: computeAvailabilitySummary(availability, t, locale),
          location: computeLocationSummary(location, t),
          gallery: computeGallerySummary(gallery, t),
          trust: computeTrustSummary(helper, t),
          skills: computeSkillsSummary(helper, t),
          reviews: computeReviewsSummary(helper, t),
          reliability: computeReliabilitySummary(helper, t),
          faqs: computeFaqSummary(faqs, t),
          policies: computePoliciesSummary(policies, t),
        };
        var toggle = function(id) { setOpenSection(function(c) { return c === id ? null : id; }); };
        var navSelect = function(id) { setOpenSection(id); var el = document.getElementById(id); if (el) el.scrollIntoView(); };
        var navItems = [
          { id: 'about', label: t('helperProfile.redesign.sections.about') },
          { id: 'services', label: t('helperProfile.redesign.sections.services'), count: services.length },
          { id: 'availability', label: t('helperProfile.redesign.sections.availability') },
          { id: 'location', label: t('helperProfile.redesign.sections.location') },
          { id: 'trust', label: t('helperProfile.redesign.sections.trust') },
          { id: 'reviews', label: t('helperProfile.redesign.sections.reviews'), count: helper.reviewCount },
        ];
        var priceLine = priceLineForServices(services, t, locale);
        var ratingText = (helper.reviewCount || 0) > 0 ? helper.rating.toFixed(1) + ' · ' + t('helperProfile.reviews.reviewCount', { count: helper.reviewCount }) : t('helperProfile.cta.noReviews');
        var onMessage = function() { window.clicks.message++; };
        var onBook = function() { window.clicks.book++; };
        var onSave = function() { window.clicks.save++; setSaved(function(s) { return !s; }); };
        var onPostJob = function() { window.clicks.postJob++; };
        var onOpenChat = function() { window.clicks.openChat++; };
        return (<div>
          <div data-testid="hero"><HelperProfileHero helper={shownHelper} location={location} isSaved={saved} savingHelper={false} showBook={services.length > 0} primaryCtaLabel="Book service" onMessageHelper={onMessage} onBookNow={onBook} onToggleSaved={onSave} /></div>
          <ProfileSectionNav items={navItems} openId={openSection} onSelect={navSelect} />
          <div data-testid="accordion">
            <ProfileAccordion id="about" title={t('helperProfile.redesign.sections.about')} summary={summaries.about} open={openSection === 'about'} onToggle={toggle}>
              {helper.bio ? <p>{helper.bio}</p> : <ProfileEmptyState title={t('helperProfile.redesign.about.emptySummary')} body={t('helperProfile.redesign.about.emptyBody', { name: displayName })} actionLabel={t('helperProfile.redesign.about.askExperience')} onAction={onMessage} />}
            </ProfileAccordion>
            <ProfileAccordion id="services" title={t('helperProfile.redesign.sections.services')} summary={summaries.services} open={openSection === 'services'} onToggle={toggle}>
              {services.length > 0 ? <ul>{services.map(function(s) { return <li key={s.id}>{s.name}</li>; })}</ul> : <ProfileEmptyState title={t('helperProfile.redesign.services.emptyTitle')} body={t('helperProfile.redesign.services.emptyBody', { name: displayName })} actionLabel={t('helperProfile.header.message')} onAction={onMessage} />}
            </ProfileAccordion>
            <ProfileAccordion id="availability" title={t('helperProfile.redesign.sections.availability')} summary={summaries.availability} open={openSection === 'availability'} onToggle={toggle}>
              <p>{summaries.availability}</p>
            </ProfileAccordion>
            <ProfileAccordion id="location" title={t('helperProfile.redesign.sections.location')} summary={summaries.location} open={openSection === 'location'} onToggle={toggle}>
              <p>{summaries.location}</p>
            </ProfileAccordion>
            <ProfileAccordion id="gallery" title={t('helperProfile.redesign.sections.gallery')} summary={summaries.gallery} open={openSection === 'gallery'} onToggle={toggle}>
              {gallery.length > 0 ? <p>{gallery.length} photos</p> : <ProfileEmptyState title={t('helperProfile.redesign.gallery.emptyTitle')} body={t('helperProfile.redesign.gallery.emptyBody', { name: displayName })} actionLabel={t('helperProfile.header.message')} onAction={onMessage} />}
            </ProfileAccordion>
            <ProfileAccordion id="trust" title={t('helperProfile.redesign.sections.trust')} summary={summaries.trust} open={openSection === 'trust'} onToggle={toggle}>
              <TrustSection helper={helper} />
            </ProfileAccordion>
            <ProfileAccordion id="skills" title={t('helperProfile.redesign.sections.skills')} summary={summaries.skills} open={openSection === 'skills'} onToggle={toggle}>
              {(helper.skills || []).length > 0 ? <ul>{(helper.skills || []).map(function(s) { return <li key={s}>{s}</li>; })}</ul> : <ProfileEmptyState title={t('helperProfile.redesign.skills.emptyTitle')} body={t('helperProfile.redesign.skills.emptyBody', { name: displayName })} actionLabel={t('helperProfile.header.message')} onAction={onMessage} />}
            </ProfileAccordion>
            <ProfileAccordion id="reviews" title={t('helperProfile.redesign.sections.reviews')} summary={summaries.reviews} open={openSection === 'reviews'} onToggle={toggle}>
              {(helper.reviewCount || 0) > 0 ? <p>{summaries.reviews}</p> : <ProfileEmptyState title={t('helperProfile.redesign.reviews.emptyTitle')} body={t('helperProfile.redesign.reviews.emptyBody')} />}
            </ProfileAccordion>
            <ProfileAccordion id="reliability" title={t('helperProfile.redesign.sections.reliability')} summary={summaries.reliability} open={openSection === 'reliability'} onToggle={toggle}>
              {(helper.jobsCompleted || 0) > 0 ? <p>{summaries.reliability}</p> : <ProfileEmptyState title={t('helperProfile.redesign.reliability.emptyTitle')} body={t('helperProfile.redesign.reliability.emptyBody')} />}
            </ProfileAccordion>
            <ProfileAccordion id="faqs" title={t('helperProfile.redesign.sections.faqs')} summary={summaries.faqs} open={openSection === 'faqs'} onToggle={toggle}>
              {faqs.length > 0 ? <p>{summaries.faqs}</p> : <ProfileEmptyState title={t('helperProfile.redesign.faqs.emptyTitle')} body={t('helperProfile.redesign.faqs.emptyBody', { name: displayName })} actionLabel={t('helperProfile.header.message')} onAction={onMessage} />}
            </ProfileAccordion>
            {policies.length > 0 && (<ProfileAccordion id="policies" title={t('helperProfile.redesign.sections.policies')} summary={summaries.policies} open={openSection === 'policies'} onToggle={toggle}>
              <p>{summaries.policies}</p>
            </ProfileAccordion>)}
          </div>
          <div data-testid="rail"><BookingRail helper={shownHelper} services={services} location={location} shareUrl="https://oxsteed.test/helpers/scoliare" shareTitle={displayName} payUrl={null} isSaved={saved} savingHelper={false} showBook={services.length > 0} primaryCtaLabel="Book service" onMessageHelper={onMessage} onBookNow={onBook} onToggleSaved={onSave} onPostJobPublic={onPostJob} /></div>
          {window.innerWidth < 1024 && (<div data-testid="bar"><MobileProfileBar showBook={services.length > 0} primaryCtaLabel="Book service" priceMain={priceLine.main} ratingText={ratingText} onBookNow={onBook} onMessageHelper={onMessage} onOpenChat={onOpenChat} /></div>)}
        </div>);
      }
      createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><App /></I18nextProvider>);
      window.arabic = async function() { await i18n.changeLanguage('ar'); document.documentElement.dir = 'rtl'; };
    ` },
    bundle: true, write: false, outdir: 'fixture', jsx: 'automatic',
    loader: { '.css': 'css', '.woff2': 'dataurl', '.woff': 'dataurl', '.svg': 'dataurl', '.png': 'dataurl' },
    define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'profile-redesign-fixtures', setup(plugin) {
      plugin.onResolve({ filter: /(?:^|\/)i18n$/ }, () => ({ path: 'i18n', namespace: 'fixture' }));
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'js', resolveDir: root }));
    } }],
  });
  const js = bundle.outputFiles.find(file => file.path.endsWith('.js'));
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css'));
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(js.contents); return; }
    if (req.url === '/app.css') { res.setHeader('Content-Type', 'text/css'); res.end(css?.contents || ''); return; }
    if (req.url === '/base.css') { res.setHeader('Content-Type', 'text/css'); res.end(baseStyles); return; }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g, '\\u003c')};window.arabic=${JSON.stringify(arabic).replace(/</g, '\\u003c')};window.hasBaseStyles=${baseStyles.length > 0};</script><script src="/app.js"></script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByText('scoliare', { exact: true }).waitFor();

    // ── Hero: real stats, real presence pill, nothing fabricated ──────────
    assert.equal(await page.getByText('Online now', { exact: true }).count(), 1, 'online pill renders from availabilityStatus');
    // 'No reviews yet' also appears in the rail checklist and the mobile bar,
    // so it is asserted scoped below; the hero stat alone holds one copy.
    assert.equal(await page.getByTestId('hero').getByText('No reviews yet', { exact: true }).count(), 1, 'hero stat says no reviews yet');
    await page.getByText('10 mi', { exact: true }).waitFor();
    await page.getByText('Varies', { exact: true }).waitFor();

    // ── All ten sections collapsed by default, summaries in the headers ───
    for (const summary of ['No bio yet', '0 listed', 'Not available right now', 'Not listed', 'No photos yet', 'ID verified', 'No skills listed', 'No booking history yet', 'No questions answered']) {
      assert.equal(await page.getByText(summary, { exact: true }).count(), 1, `header summary visible: ${summary}`);
    }
    assert.equal(await page.getByTestId('accordion').getByText('No reviews yet', { exact: true }).count(), 1, 'reviews header summary says no reviews yet');
    assert.equal(await page.locator('#services-panel').count(), 0, 'services body not in the DOM while collapsed');
    assert.equal(await page.getByText('No services listed yet', { exact: true }).count(), 0, 'services empty state hidden while collapsed');

    // ── Single-open accordion: open, switch, close ────────────────────────
    await page.locator('button[aria-controls="services-panel"]').click();
    await page.getByText('No services listed yet', { exact: true }).waitFor();
    assert.equal(await page.locator('#services-panel').count(), 1);
    await page.locator('button[aria-controls="about-panel"]').click();
    assert.equal(await page.getByText('No services listed yet', { exact: true }).count(), 0, 'opening About closes Services');
    assert.equal(await page.getByText('No bio yet', { exact: true }).count(), 2, 'About body adds a second No bio yet');
    await page.locator('button[aria-controls="about-panel"]').click();
    assert.equal(await page.getByText('No bio yet', { exact: true }).count(), 1, 'tapping About again closes it');

    // ── Nav chip opens its section ─────────────────────────────────────────
    await page.getByRole('button', { name: 'Reviews (0)', exact: true }).click();
    await page.locator('#reviews-panel').waitFor();
    assert.equal(await page.getByTestId('accordion').getByText('No reviews yet', { exact: true }).count(), 2, 'reviews empty state appears once opened');

    // ── Trust panel: verified identity, honest gaps ───────────────────────
    await page.locator('button[aria-controls="trust-panel"]').click();
    await page.getByText('Government ID checked by OxSteed.', { exact: true }).waitFor();
    await page.getByText('No licenses listed on this profile.', { exact: true }).waitFor();

    // ── Rail: price honesty, actions wire up ─────────────────────────────
    await page.getByTestId('rail').getByText('Contact for pricing', { exact: true }).waitFor();
    await page.getByTestId('rail').getByText('Ask for a quote', { exact: true }).waitFor();
    await page.getByTestId('rail').getByText('Identity verified by OxSteed', { exact: true }).waitFor();
    await page.getByText('Need it done another way?', { exact: true }).waitFor();
    await page.getByTestId('rail').getByRole('button', { name: 'Post job publicly', exact: true }).click();
    assert.equal(await page.evaluate(() => window.clicks.postJob), 1);
    await page.getByTestId('hero').getByRole('button', { name: 'Message', exact: true }).click();
    assert.equal(await page.evaluate(() => window.clicks.message), 1);
    await page.getByTestId('hero').getByRole('button', { name: 'Save', exact: true }).click();
    assert.equal(await page.evaluate(() => window.clicks.save), 1);
    await page.getByTestId('hero').getByRole('button', { name: 'Saved', exact: true }).waitFor();

    // ── Presence pill follows the real signal, not a static label ────────
    await page.evaluate(() => window.setOnline(false));
    // React's state setter schedules a render; the evaluate promise alone
    // does not guarantee the updated DOM has committed under CI load.
    await page.getByText('Online now', { exact: true }).waitFor({ state: 'detached' });
    assert.equal(await page.getByText('Online now', { exact: true }).count(), 0, 'pill disappears when the helper is offline');
    await page.evaluate(() => window.setOnline(true));
    await page.getByText('Online now', { exact: true }).waitFor();

    // ── Filled-in profile: real numbers everywhere ────────────────────────
    await page.evaluate(() => window.switchProfile('filled'));
    await page.getByText('FixIt Pro', { exact: true }).waitFor();
    await page.getByText('4.9', { exact: true }).first().waitFor();
    await page.getByText('3 services, from $65', { exact: true }).waitFor();
    await page.getByText('4.9 from 42 reviews', { exact: true }).waitFor();
    await page.getByText('Austin, TX · 10 mi', { exact: true }).waitFor();
    await page.getByTestId('rail').getByText('From $65/hr', { exact: true }).waitFor();
    await page.locator('button[aria-controls="services-panel"]').click();
    await page.getByText('Drain unclog', { exact: true }).waitFor();
    await page.getByText('Leak repair', { exact: true }).waitFor();
    await page.locator('button[aria-controls="trust-panel"]').click();
    await page.getByText('Master Plumber', { exact: true }).waitFor();
    await page.getByText('ID verified · Licensed · Insured · 38 jobs done', { exact: true }).waitFor();

    // ── Arabic renders the same sections RTL ─────────────────────────────
    await page.evaluate(() => window.arabic());
    assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl');
    await page.getByTestId('accordion').getByText('نبذة', { exact: true }).waitFor();

    // ── Mobile bar: orange primary, Message only when booking is off ─────
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
    mobile.setDefaultTimeout(10000);
    mobile.on('pageerror', error => errors.push(error.message));
    await mobile.goto(`http://127.0.0.1:${server.address().port}`);
    await mobile.getByText('scoliare', { exact: true }).waitFor();
    const bar = mobile.getByTestId('bar');
    assert.equal(await bar.getByRole('button', { name: 'Book this business', exact: true }).count(), 0, 'no Book button when nothing is listed');
    const mobileMessage = bar.getByRole('button', { name: 'Send a message to this helper', exact: true });
    assert.equal(await mobileMessage.count(), 1, 'Message only when booking is not allowed');
    const messageClass = await mobileMessage.evaluate(el => el.className);
    assert.match(messageClass, /bg-solid-brand/, 'mobile primary is brand orange');
    assert.doesNotMatch(messageClass, /bg-(?:solid-)?green/, 'mobile primary is never green');
    await mobile.evaluate(() => window.switchProfile('filled'));
    await bar.getByText('From $65/hr', { exact: true }).waitFor();
    await bar.getByText('4.9 · 42 reviews', { exact: true }).waitFor();
    const mobileBook = bar.getByRole('button', { name: 'Book this business', exact: true });
    await mobileBook.waitFor();
    const bookClass = await mobileBook.evaluate(el => el.className);
    assert.match(bookClass, /bg-solid-brand/, 'mobile Book is brand orange');
    assert.doesNotMatch(bookClass, /bg-(?:solid-)?green/, 'mobile Book is never green');
    await mobileBook.click();
    assert.equal(await mobile.evaluate(() => window.clicks.book), 1);
    await bar.getByRole('button', { name: 'Send a message to this helper', exact: true }).click();
    assert.equal(await mobile.evaluate(() => window.clicks.openChat), 1);
    const hasStyles = await mobile.evaluate(() => window.hasBaseStyles);
    if (hasStyles) {
      assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'no horizontal overflow at 390px');
    }
    await mobile.close();

    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});

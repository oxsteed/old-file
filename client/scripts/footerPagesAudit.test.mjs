import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { footerNavigation } from '../src/utils/footerNavigation.js';

// D-2960: every footer destination is registered here exactly once, mapping
// the route to its primary page component. Adding a footer link without
// registering (and auditing) its page fails this gate; removing a link
// without removing its registry row fails too. The 2026-12-22 footer-pages
// audit (docs/footer-pages-audit-2026-12-22.md) reviewed each page in two
// passes; this gate keeps the class of defects it fixed from returning:
// dead controls, duplicate destinations/controls, false-empty error states,
// raw untranslated status text, and contrast-unsafe solid buttons.
const REGISTRY = {
  '/discover': 'src/pages/DiscoverPage.jsx',
  '/helpers': 'src/pages/HelpersDirectoryPage.tsx',
  '/restaurants': 'src/pages/food/FoodHomePage.jsx',
  '/products': 'src/pages/ProductMarketplacePage.jsx',
  '/jobs': 'src/pages/JobListPage.jsx',
  '/food-trucks': 'src/pages/FoodTrucksPage.jsx',
  '/direct': 'src/pages/DirectCatalogLanding.jsx',
  '/delivery': 'src/pages/DeliveryLandingPage.jsx',
  '/media': 'src/pages/media/MediaFeedPage.jsx',
  '/logistics': 'src/pages/logistics/LogisticsHomePage.jsx',
  '/tool-rentals': 'src/pages/ToolRentalsBrowse.jsx',
  '/pricing': 'src/pages/PricingPage.jsx',
  '/how-it-works': 'src/pages/FeatureGuidePage.jsx',
  '/learn': 'src/pages/LearnModePage.jsx',
  '/community': 'src/pages/CommunityPage.jsx',
  '/careers/interview-tips': 'src/pages/CareerInterviewTipsPage.jsx',
  '/careers/salaries': 'src/pages/CareerSalariesPage.jsx',
  '/trust': 'src/pages/TrustPage.jsx',
  '/about': 'src/pages/about.tsx',
  '/careers': 'src/pages/CareersPage.jsx',
  '/careers/employers': 'src/pages/CareerEmployersPage.jsx',
  '/press': 'src/pages/PressPage.jsx',
  '/referrals': 'src/pages/ReferralsPage.jsx',
  '/blog': 'src/pages/BlogPage.jsx',
  '/login': 'src/pages/Login.jsx',
  '/join': 'src/pages/JoinPage.jsx',
  '/post-job': 'src/pages/PostJobPage.jsx',
  '/dashboard': 'src/pages/SmartDashboard.jsx',
  '/business-hub': 'src/pages/BusinessHubPage.jsx',
  '/oxsteed-credit': 'src/pages/food/OxsteedCreditPage.jsx',
  '/careers/me': 'src/pages/MyCareerApplicationsPage.jsx',
  '/support': 'src/pages/SupportHubPage.jsx',
  '/support/cases': 'src/pages/SupportMyCasesPage.jsx',
  '/safety': 'src/pages/SafetyPage.jsx',
  '/verify': 'src/pages/OxsteedVerifyPage.jsx',
  '/faqs': 'src/pages/FaqsPage.jsx',
  '/status': 'src/pages/StatusPage.jsx',
};
// Signed-in delivery renders a different primary page; audited too.
const EXTRA_AUDITED = ['src/pages/DeliveryPage.jsx', 'src/components/Footer.jsx', 'src/components/FmAccordion.jsx'];

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const footerDestinations = () => {
  const all = new Set();
  for (const user of [null, { id: 1 }]) {
    for (const group of footerNavigation(user)) {
      for (const item of group.links) if (item.to) all.add(item.to);
    }
  }
  return all;
};

test('registry covers every footer destination exactly once, no extras', async () => {
  assert.deepEqual([...footerDestinations()].sort(), Object.keys(REGISTRY).sort());
  for (const file of [...Object.values(REGISTRY), ...EXTRA_AUDITED]) {
    await access(new URL(`../${file}`, import.meta.url));
  }
});

test('every footer destination route exists in App.jsx', async () => {
  const app = await read('src/App.jsx');
  for (const route of Object.keys(REGISTRY)) {
    assert.ok(app.includes(`path="${route}"`), `route ${route} missing from App.jsx`);
  }
});

test('every footer label key exists in all five locales', async () => {
  const catalogs = {};
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    catalogs[lang] = JSON.parse(await read(`src/locales/${lang}.json`));
  }
  const get = (obj, key) => key.split('.').reduce((node, part) => node?.[part], obj);
  for (const user of [null, { id: 1 }]) {
    for (const group of footerNavigation(user)) {
      for (const item of group.links) {
        for (const lang of Object.keys(catalogs)) {
          const value = get(catalogs[lang], item.labelKey)
            ?? get(catalogs[lang], `${item.labelKey}_other`);
          assert.equal(typeof value, 'string', `${item.labelKey} missing in ${lang}`);
          assert.ok(value.trim(), `${item.labelKey} empty in ${lang}`);
        }
      }
    }
  }
});

// Extract opening JSX tags for a tag name, respecting braces and quotes so
// `=>` inside handlers does not end the tag early.
function openingTags(source, name) {
  const tags = [];
  const re = new RegExp(`<${name}(?=[\\s/>])`, 'g');
  let match;
  while ((match = re.exec(source))) {
    let depth = 0; let quote = null; let i = match.index;
    for (; i < source.length; i += 1) {
      const ch = source[i];
      if (quote) { if (ch === quote) quote = null; continue; }
      if (ch === '"' || ch === "'" || ch === '`') quote = ch;
      else if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      else if (ch === '>' && depth === 0) break;
    }
    tags.push(source.slice(match.index, i + 1));
  }
  return tags;
}

test('no dead controls, dead links, nested links, or duplicate tracking ids on footer pages', async () => {
  const files = [...new Set([...Object.values(REGISTRY), ...EXTRA_AUDITED])];
  for (const file of files) {
    const source = await read(file);
    assert.ok(!/(?:href|to)="#"/.test(source), `${file}: dead # link`);
    assert.ok(!/onClick=\{\(\) => \{\}\}/.test(source), `${file}: noop onClick`);
    for (const tag of openingTags(source, 'input')) {
      const handled = /onChange|onInput|readOnly|disabled|type="(?:hidden|file)"/.test(tag);
      assert.ok(handled, `${file}: input without handler: ${tag.slice(0, 120)}`);
    }
    for (const tag of openingTags(source, 'select')) {
      assert.ok(/onChange|readOnly|disabled/.test(tag), `${file}: select without handler`);
    }
    for (const tag of openingTags(source, 'button')) {
      const handled = /onClick|type="(?:submit|reset)"/.test(tag);
      assert.ok(handled, `${file}: button without handler: ${tag.slice(0, 120)}`);
    }
    // No <Link> nested inside another <Link> (invalid interactive nesting).
    let depth = 0;
    for (const token of source.matchAll(/<Link(?=[\s>])|<\/Link>/g)) {
      if (token[0] === '</Link>') depth = Math.max(0, depth - 1);
      else { depth += 1; assert.ok(depth <= 1, `${file}: nested Link`); }
    }
    const tracks = [...source.matchAll(/data-track="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(tracks).size, tracks.length, `${file}: duplicate data-track`);
  }
});

test('audited regressions stay fixed', async () => {
  const products = await read(REGISTRY['/products']);
  assert.ok(!products.includes('quickFilters'), 'products: dead quick filters returned');
  assert.ok(!products.includes('popularCategories'), 'products: duplicate category pills returned');
  assert.ok(products.includes('marketplace.loadError'), 'products: load error must not read as empty');

  const community = await read(REGISTRY['/community']);
  assert.equal((community.match(/to="\/post-job"/g) || []).length, 1, 'community: duplicate CTA set');

  const support = await read(REGISTRY['/support']);
  const supportForm = await read('src/components/support/SupportTicketForm.jsx');
  assert.ok(supportForm.includes('support.hub.areasUnavailable'), 'support: areas error must not read as unstaffed');
  assert.ok(support.includes('SUPPORT_DESTINATIONS.myCases'), 'support: my cases is its own destination');

  const status = await read(REGISTRY['/status']);
  assert.ok(status.includes('t(meta.stateKey)'), 'status: badge must render the translated state');
  assert.ok(!status.includes('detail: component.error'), 'status: raw server error must not render');

  const dashboard = await read(REGISTRY['/dashboard']);
  assert.ok(!dashboard.includes("navigate('/dashboard')"), 'dashboard: investor mode must not self-navigate');

  const discover = await read(REGISTRY['/discover']);
  assert.ok(discover.includes('discover.popularError'), 'discover: popular error must not read as empty');

  const pricing = await read(REGISTRY['/pricing']);
  assert.ok(pricing.includes('pricingPage.quoteLoading'), 'pricing: quote loading is not unavailable');
  assert.ok(pricing.includes('pricingPage.countryUS'), 'pricing: country options are translated');

  const postJob = await read(REGISTRY['/post-job']);
  assert.equal((postJob.match(/inert=\{!form\.requirements\./g) || []).length, 5,
    'post-job: collapsed requirement details stay out of the tab order');

  const accordion = await read('src/components/FmAccordion.jsx');
  assert.ok(accordion.includes('aria-controls'), 'accordion: button controls its panel');

  const footerCss = await read('src/styles/FooterPages.css');
  assert.ok(footerCss.includes('--info-solid: var(--color-action'), 'footer pages: solid buttons use the action token');
  assert.ok(!/\.ox-info-btn\.primary \{[^}]*--info-accent/.test(footerCss), 'footer pages: primary button contrast');
  const verify = await read(REGISTRY['/verify']);
  assert.ok(verify.includes('<PageShell>') && verify.includes('<PageMeta'), 'verify: navigation and title');
  assert.ok(!verify.includes("countryCode: 'HT'"), 'verify: no false country default');
  assert.ok(verify.includes('disabled={!enrollReady}'), 'verify: enroll disabled until completable');
  assert.ok(verify.includes('dobAge < 18'), 'verify: client age validation matches server gate');
  assert.ok(!verify.includes('<option value="face_pin">'), 'verify: web recovery only offers completable method');
  assert.ok(verify.includes('identityDegradedWarning'), 'verify: degraded identity warns');
  const verifyCss = await read('src/pages/OxsteedVerifyPage.css');
  assert.ok(verifyCss.includes('min-height: 44px'), 'verify: button affordance and targets');

  const pricingQuote = pricing;
  assert.ok(pricingQuote.includes('quote.rateBps'), 'pricing: calculator shows its rate');
  const en = JSON.parse(await read('src/locales/en.json'));
  assert.equal(en.pricingPage.channels.retail, 'Retail products', 'pricing: retail is a label, not a sentence');

  const { overallStatus } = await import('../src/pages/statusPageState.js');
  assert.equal(overallStatus([{ critical: true, status: 'outage' }, { critical: false, status: 'checking' }]), 'outage', 'status: known outage outranks checking');
  assert.equal(overallStatus([{ critical: false, status: 'degraded' }, { critical: true, status: 'checking' }]), 'degraded', 'status: known degradation outranks checking');

  const dashboardTiles = await read('src/pages/Dashboard.jsx');
  assert.ok(dashboardTiles.includes('lifeAmount(s?.finances?.net)'), 'dashboard: no false zero money tile');
  assert.ok(dashboardTiles.includes('formatMajorExact(value,moneyCurrency,moneyLocale)'), 'dashboard: exact, native-denominated tile');
  const moneyFormatter = await read('src/lib/creditCustomerRead.js');
  assert.ok(moneyFormatter.includes("const d=exactDecimal(value);if(!d)return '—'"), 'dashboard: missing money stays unknown');

  const footer = await read('src/components/Footer.jsx');
  assert.ok(footer.includes('brandHomePill'), 'footer: fallback location is brand home, not visitor');

  const aboutCss = await read('src/pages/about.css');
  assert.ok(aboutCss.includes('--about-solid: var(--color-action'), 'about: solid buttons use the action token');
});

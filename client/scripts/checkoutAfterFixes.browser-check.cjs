const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const translation = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en.json'), 'utf8'));

// D-2468..D-2470 browser fixture: blank address, 503, and empty cart keep
// Pay disabled; a complete address enables an amount-bearing button; the
// intent clears on edit; manual proof stays collapsed and secondary; the
// summary states fees, promo, Credit, and cashback truth in light, dark,
// and mobile. Stripe and the API are mocked; no real payment is taken.
test('checkout after-fixes: gating, invalidation, truth rows, mobile and dark', { timeout: 120000 }, async () => {
  const mocks = {
    '../api/axios': `
      const scenario = () => new URLSearchParams(window.location.search).get('scenario') || 'normal';
      const session = {
        cartId: 'cart-1', currency: 'USD',
        items: [
          { id: 1, name: 'Item 1', quantity: 1, totalPrice: 12999 },
          { id: 2, name: 'Item 2', quantity: 1, totalPrice: 1999 },
        ],
        subtotal: 14998, tax: 1200, shipping: 0, discount: 0, fees: 0,
        promoApplied: false, shippingIsEstimate: true, taxIsEstimate: true,
        total: 16198, cashback_preview: null, bonus_tender: null,
        pickupAvailable: true,
        pickupLocations: [{ sellerBusinessId: 7, known: true, name: 'All Car', address: { street: '1525 E Home Rd', city: 'Springfield', state: 'OH', zip: '45503', country: 'US' }, phone: '555-0100', hours: [{ dayOfWeek: 1, startTime: '09:00:00', endTime: '17:00:00', isClosed: false }], itemNames: ['Item 1', 'Item 2'] }],
      };
      export default {
        get: async () => {
          if (scenario() === 'error') {
            const err = new Error('Service unavailable');
            err.response = { status: 503, data: { error: 'Service unavailable' } };
            throw err;
          }
          if (scenario() === 'empty') {
            const err = new Error('Cart is empty');
            err.response = { status: 400, data: { error: 'Cart is empty', code: 'cart_empty' } };
            throw err;
          }
          return { data: { data: session } };
        },
        post: async (url,body) => {
          if(url.endsWith('/courier-estimate')){
            window.courierCalls=(window.courierCalls||0)+1;
            if(body.shippingAddress.street!=='1200 Main Street'||body.packageType!=='small'||body.weightLbs!==5||body.serviceLevel!=='standard')throw Error('Unexpected estimate body');
            return {data:{success:true,data:{mode:'estimate_only',currency:'USD',amountCents:1799,bookable:false,charged:false,separateSellerBooking:true,packageType:'small',weightLbs:5,serviceLevel:'standard'}}};
          }
          if(scenario()==='shipping-conflict'){
            if(url.endsWith('/payment-intent/cancel')){
              if(String(body?.orderId)!=='98')throw Error('Wrong pending order');
              window.shippingCancelled=(window.shippingCancelled||0)+1;
              return {data:{success:true,data:{orderId:98,status:'cancelled'}}};
            }
            if(url.endsWith('/payment-intent')&&!window.shippingCancelled){
              const err=new Error('Shipping terms changed');err.response={status:409,data:{code:'checkout_shipping_terms_changed',error:'Shipping terms changed; cancel the existing checkout before starting another',pendingOrderId:98}};throw err;
            }
          }
          if (scenario() === 'unsupported' && url.includes('payment-intent')) {
            const err = new Error('Synthetic unsupported currency');
            err.response = { status: 409, data: { code:'checkout_currency_unsupported', error:'Unsupported checkout currency' } };
            throw err;
          }
          if (url.includes('payment-intent')) {
            return { data: { data: {
              orderId: 42, paymentIntentId: 'pi_test', clientSecret: 'cs_test',
              publishableKey: 'pk_test', currency: 'USD', subtotal: 14998,
              tax: 862, shipping: 550, discount: 0, fees: 0, promoApplied: false,
              taxIsEstimate: false, shippingIsEstimate: false, total: 16410,
              charge_total: 16410, bonus_paid_minor: 0, cashback_preview: null,
              fulfillmentMethod: 'shipping',
            } } };
          }
          return { data: { success:true,data: { orderId: 42, status: 'paid' } } };
        },
      };`,
    '../components/PageMeta': 'export default () => null;',
    '../context/AuthContext': "export const useAuth = () => ({ user: { id: 'u1', email: 'buyer@example.com' } });",
    '../components/OrderErrorBoundary': 'export default ({ children }) => children;',
    '../components/DirectPaymentRecordModal': 'export default () => null;',
    '../components/BonusTenderToggle.jsx': 'export default () => null;',
    '@stripe/stripe-js': 'export const loadStripe = async () => ({});',
    '@stripe/react-stripe-js': `
      import React from 'react';
      export const CardElement = ({onChange}) => {React.useEffect(()=>{onChange?.({complete:true});},[]);return <div data-testid="card-element">Card</div>;};
      export const ExpressCheckoutElement = ({ onReady }) => {
        React.useEffect(() => { onReady?.({ availablePaymentMethods: {} }); }, []);
        return null;
      };
      export const Elements = ({ children }) => <div>{children}</div>;
      export const useStripe = () => ({
        confirmCardPayment: async () => ({ paymentIntent: { status: 'succeeded' } }),
        confirmPayment: async () => ({ paymentIntent: { status: 'succeeded' } }),
      });
      export const useElements = () => ({ getElement: () => ({}) });`,
  };
  const bundle = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { BrowserRouter, Routes, Route } from 'react-router-dom';
        import { createInstance } from 'i18next';
        import { I18nextProvider } from 'react-i18next';
        import CheckoutPage from './src/pages/CheckoutPage';
        import OxSteedIcon from './src/components/OxSteedIcon';
        const i18n = createInstance();
        await i18n.init({ lng: 'en', fallbackLng: 'en', resources: ${JSON.stringify({ en: { translation } })} });
        createRoot(document.getElementById('root')).render(
          <BrowserRouter>
            <I18nextProvider i18n={i18n}>
              <header className="fixture-header">
                <a href="/" aria-label="OxSteed home"><OxSteedIcon size={30} /><span>OxSteed</span></a>
                <nav><a href="/products">Shop</a><a href="/orders">Orders</a><a href="/support/escalation">Help</a></nav>
              </header>
              <Routes><Route path="/checkout/:cartId" element={<CheckoutPage />} /></Routes>
            </I18nextProvider>
          </BrowserRouter>,
        );`,
      resolveDir: root,
      loader: 'jsx',
    },
    bundle: true,
    write: false,
    format: 'esm',
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    define: { 'import.meta.env': JSON.stringify({VITE_MARKETPLACE_COURIER_ESTIMATE_ENABLED:'true',VITE_DELIVERY_SOURCE_BINDINGS_ENABLED:'true'}) },
    plugins: [{
      name: 'checkout-fixture',
      setup(p) {
        p.onResolve({ filter: /.*/ }, (args) => (mocks[args.path] ? { path: args.path, namespace: 'mock' } : undefined));
        p.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({ contents: mocks[args.path], loader: 'jsx', resolveDir: root }));
      },
    }],
  });
  const css = ['src/pages/CheckoutPage.css','src/styles/CreditCustomerExperience.css','src/styles/CreditPaymentPages.css'].map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n');
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') {
      res.setHeader('Content-Type', 'application/javascript');
      res.end(bundle.outputFiles[0].contents);
    } else {
      res.end(`<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
        :root { --color-bg:#f4f5f7; --color-surface:#ffffff; --color-surface-2:#f8f9fb; --color-border:#d9dee7; --color-border-strong:#b9c2d0; --color-text:#161a22; --color-text-muted:#525b6b; --color-primary:#c2410c; --color-primary-hover:#9a3412; --color-primary-bg:#fff3ea; --color-success:#14713c; --color-success-bg:#e8f6ee; --color-error:#b42318; --color-error-bg:#fdf0ef; --color-warning:#92580a; --color-warning-bg:#fdf4e0; }
        [data-theme="dark"] { --color-bg:#0d1117; --color-surface:#161c26; --color-surface-2:#1c2431; --color-border:#2b3546; --color-border-strong:#44536b; --color-text:#f2f5f9; --color-text-muted:#a9b4c4; --color-primary:#f0732a; --color-primary-hover:#ff8438; --color-primary-bg:#2c1d12; --color-success:#4cc38a; --color-success-bg:#12291d; --color-error:#ff8a7a; --color-error-bg:#331714; --color-warning:#f2c14e; --color-warning-bg:#2e2410; }
        * { box-sizing: border-box; } body { margin: 0; background: var(--color-bg); color: var(--color-text); font-family: sans-serif; }
        .fixture-header { display:flex; align-items:center; gap:1.5rem; padding:.75rem 1.25rem; background:var(--color-surface); border-bottom:1px solid var(--color-border); }
        .fixture-header a { color: var(--color-text); font-weight:700; text-decoration:none; display:inline-flex; align-items:center; gap:.5rem; }
        .fixture-header nav { display:flex; gap:1rem; margin-left:auto; }
        ${css}
      </style></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, headless: true, args:['--no-sandbox','--disable-dev-shm-usage'] } : { channel: 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
    const base = `http://127.0.0.1:${server.address().port}`;

    await page.goto(`${base}/checkout/cart-1`);
    await page.waitForTimeout(2000);
    assert.match(await page.locator('body').textContent(), /Checkout/, `page did not render: ${errors.join(' | ')}`);
    await page.getByRole('heading', { name: 'Checkout', exact: true }).waitFor();
    assert.ok(await page.locator('.fixture-header svg').count(), 'real logo asset renders in header');
    const prepare = page.locator('.ox-checkout__pay-btn');
    assert.equal(await prepare.isDisabled(), true, 'blank address disables Pay preparation');
    assert.match(await prepare.textContent(), /Subtotal \$/, 'button carries subtotal before tax final');
    assert.match(await page.locator('body').textContent(), /Tax \(estimated\)/);
    assert.match(await page.locator('body').textContent(), /Fees/);
    assert.match(await page.locator('body').textContent(), /None applied/);
    assert.match(await page.locator('body').textContent(), /No Bonus Credit is applied/);
    assert.match(await page.locator('body').textContent(), /No cashback preview/);
    assert.match(await page.locator('body').textContent(), /powered by Stripe/);
    assert.equal(await page.locator('.ox-checkout__manual').evaluate((el) => el.open), false, 'manual proof starts collapsed');
    await page.locator('.ox-checkout__manual summary').click();
    assert.equal(await page.locator('.ox-checkout__manual button').isDisabled(), true, 'manual proof disabled until fulfillment complete');
    assert.match(await page.locator('#ox-checkout-manual-why').textContent(), /address/i, 'manual proof disabled reason visible');
    assert.match(await page.locator('body').textContent(), /Subtotal before tax and shipping/);
    assert.equal(await page.locator('.site-footer').count(), 0, 'marketing footer absent');
    assert.ok(await page.locator('.ox-checkout__footer a[href="/legal/credit-terms"]').count(), 'minimal footer links Credit terms');

    await page.getByLabel(/Street address/).fill('1200 Main Street');
    await page.getByLabel(/^City/).fill('Springfield');
    await page.getByLabel(/State or region/).fill('OH');
    await page.getByLabel(/ZIP or postal code/).fill('45501');
    await page.getByLabel(/^Country/).selectOption('US');
    assert.doesNotMatch(await page.locator('body').textContent(), /APPLE PAY|GOOGLE PAY/, 'wallets not advertised when not offered');
    await page.waitForFunction(() => !document.querySelector('.ox-checkout__pay-btn')?.disabled);
    const courier=page.getByRole('region',{name:translation.delivery.estimate.title});
    await courier.waitFor();
    assert.equal(await page.evaluate(()=>window.courierCalls||0),0,'no automatic estimate request');
    const payableBefore=await prepare.textContent();
    await courier.getByLabel(translation.delivery.customer.weight).fill('5');
    await courier.getByRole('button',{name:translation.delivery.estimate.get}).click();
    await courier.getByText('$17.99',{exact:true}).waitFor();
    assert.equal(await prepare.textContent(),payableBefore,'courier estimate never changes checkout total');
    assert.match(await courier.textContent(),/No delivery is booked or guaranteed here/);
    await page.getByLabel(/ZIP or postal code/).fill('45502');
    assert.equal(await courier.getByText('$17.99',{exact:true}).count(),0,'destination edit clears estimate');
    await page.getByLabel(/ZIP or postal code/).fill('45501');
    await prepare.click();
    await page.waitForTimeout(1500);
    assert.match(await page.locator('body').textContent(), /Pay \$164\.10/, `intent did not attach: ${errors.join(' | ')} :: ${await page.locator('body').textContent()}`);
    await page.getByRole('button', { name: /Pay \$164\.10/ }).first().waitFor();
    assert.match(await page.locator('body').textContent(), /Final shipping/);
    const manualButton = page.locator('.ox-checkout__manual button');
    assert.equal(await manualButton.isDisabled(), true, 'manual proof disabled during card payment');

    // Editing the address invalidates the intent by snapshot hash.
    await page.getByLabel(/^City/).fill('Dayton');
    await page.getByText(/previous payment total was cleared/).waitFor();
    assert.equal(await page.getByRole('button', { name: /Pay \$164\.10/ }).count(), 0, 'stale intent is not offered');

    // Dark theme and mobile sticky bar.
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileBar = page.locator('.ox-checkout__mobile-bar');
    assert.equal(await mobileBar.isVisible(), true, 'mobile pay bar visible');
    assert.match(await mobileBar.textContent(), /\$/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 1) console.log('OVERFLOWERS', await page.evaluate(() => [...document.querySelectorAll('*')].map((el) => { const r = el.getBoundingClientRect(); return [el.className?.toString().slice(0,60), Math.round(r.left), Math.round(r.right)]; }).filter(([, l, r]) => r > document.documentElement.clientWidth + 1 || l < -1).slice(0, 15)));
    assert.ok(overflow <= 1, `no horizontal overflow at mobile width (${overflow})`);

    // D-3163 layout: summary never overlaps main column at any width,
    // theme, or direction; prices never wrap.
    await page.goto(`${base}/checkout/cart-1`);
    await page.getByRole('heading', { name: 'Checkout', exact: true }).waitFor();
    await page.getByRole('radio', { name: /Pick up/ }).click();
    assert.match(await page.locator('body').textContent(), /Pickup at All Car/);
    assert.match(await page.locator('body').textContent(), /1525 E Home Rd/);
    for (const [w, h] of [[320, 700], [390, 844], [1360, 900], [1594, 1080]]) {
      for (const theme of ['light', 'dark']) {
        for (const dir of ['ltr', 'rtl']) {
          await page.setViewportSize({ width: w, height: h });
          await page.evaluate(([t, d]) => { document.documentElement.setAttribute('data-theme', t); document.documentElement.setAttribute('dir', d); }, [theme, dir]);
          await page.waitForTimeout(150);
          const m = await page.evaluate(() => {
            const col = document.querySelector('.ox-checkout__col').getBoundingClientRect();
            const sum = document.querySelector('.ox-checkout__summary').getBoundingClientRect();
            const overlapX = Math.min(col.right, sum.right) - Math.max(col.left, sum.left);
            const overlapY = Math.min(col.bottom, sum.bottom) - Math.max(col.top, sum.top);
            return { overlapX, overlapY, bad: [...document.querySelectorAll('*')].map((el) => { const r = el.getBoundingClientRect(); return [el.className?.toString().slice(0,50), Math.round(r.left), Math.round(r.right)]; }).filter(([, l, r]) => r > document.documentElement.clientWidth + 1 || l < -1).slice(0, 8), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              priceWrap: getComputedStyle(document.querySelector('.ox-checkout__item-price')).whiteSpace };
          });
          assert.ok(!(m.overlapX > 1 && m.overlapY > 1), `summary overlaps main at ${w} ${theme} ${dir}: ${JSON.stringify(m)}`);
          assert.ok(m.overflow <= 1, `horizontal overflow at ${w} ${theme} ${dir}: ${m.overflow} ${JSON.stringify(m.bad)}`);
          assert.equal(m.priceWrap, 'nowrap');
        }
      }
    }
    await page.evaluate(() => { document.documentElement.removeAttribute('dir'); document.documentElement.removeAttribute('data-theme'); });

    // 503 keeps Pay disabled behind the error banner.
    await page.goto(`${base}/checkout/cart-1?scenario=error`);
    await page.getByText(/could not refresh your checkout/i).waitFor();
    assert.equal(await page.locator('.ox-checkout__pay-btn').isDisabled(), true, 'error disables Pay');
    assert.equal(await page.locator('.ox-checkout__mobile-bar button').isDisabled(), true, 'error disables mobile Pay');

    // New checkout intent refused by the currency guard; never attach card or show raw API error.
    await page.goto(`${base}/checkout/cart-1?scenario=unsupported`);
    await page.getByRole('radio', { name: /Ship to my address/ }).click();
    await page.getByLabel(/Street address/).fill('1200 Main Street');
    await page.getByLabel(/^City/).fill('Springfield');
    await page.getByLabel(/State or region/).fill('OH');
    await page.getByLabel(/ZIP or postal code/).fill('45501');
    await page.getByLabel(/^Country/).selectOption('US');
    await page.waitForFunction(() => !document.querySelector('.ox-checkout__pay-btn')?.disabled);
    await page.locator('.ox-checkout__pay-btn').click();
    await page.getByText(translation.checkout.currencyUnsupported,{exact:true}).first().waitFor();
    assert.equal(await page.getByTestId('card-element').count(),0);
    assert.equal(await page.locator('.ox-checkout__pay-btn').isDisabled(),false,'definite refusal leaves existing retry behavior');

    // The shipping-rate conflict preserves the old tender until the buyer
    // explicitly chooses the scoped verified cancellation route.
    await page.goto(`${base}/checkout/cart-1?scenario=shipping-conflict`);
    await page.getByRole('radio', { name: /Ship to my address/ }).click();
    await page.getByLabel(/Street address/).fill('1200 Main Street');
    await page.getByLabel(/^City/).fill('Springfield');
    await page.getByLabel(/State or region/).fill('OH');
    await page.getByLabel(/ZIP or postal code/).fill('45501');
    await page.getByLabel(/^Country/).selectOption('US');
    await page.waitForFunction(() => !document.querySelector('.ox-checkout__pay-btn')?.disabled);
    await page.locator('.ox-checkout__pay-btn').click();
    await page.getByText(/Shipping terms changed; cancel/).waitFor();
    assert.equal(await page.evaluate(()=>window.shippingCancelled||0),0);
    assert.equal(await page.getByTestId('card-element').count(),0);
    await page.getByRole('button',{name:translation.checkout.cardPayCancel,exact:true}).click();
    await page.waitForFunction(()=>window.shippingCancelled===1);
    await page.waitForFunction(() => !document.querySelector('.ox-checkout__pay-btn')?.disabled);
    await page.locator('.ox-checkout__pay-btn').click();
    await page.getByTestId('card-element').waitFor();
    assert.equal(await page.evaluate(()=>window.shippingCancelled),1);

    // Empty cart is its own state, never a payable checkout.
    await page.goto(`${base}/checkout/cart-1?scenario=empty`);
    await page.getByText(/Your cart is empty/).first().waitFor();
    assert.equal(await page.locator('.ox-checkout__pay-btn').isDisabled(), true, 'empty cart disables Pay');

    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.close();
  }
});

// D-3162: outside-payment modal actions stay reachable in a short viewport.
test('outside-payment modal: sticky footer, X, Esc, focus trap, state preserved', { timeout: 120000 }, async () => {
  const mocks = {
    '../api/axios': `export default { post: async () => {const err = new Error('synthetic');err.response={status:409,data:{error:{code:'checkout_currency_unsupported',message:'Unsupported checkout currency'}}};throw err;} };`,
    '../api/uploads': 'export const uploadAppAsset = async () => ({ url: "https://example.com/p" });',
    'react-hot-toast': 'export default { success: () => {}, error: () => {} };',
  };
  const bundle = await build({
    stdin: {
      contents: `
        import React, { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { createInstance } from 'i18next';
        import { I18nextProvider } from 'react-i18next';
        import DirectPaymentRecordModal from './src/components/DirectPaymentRecordModal';
        import { checkoutErrorMessage } from './src/utils/checkoutErrors.js';
        const i18n = createInstance();
        await i18n.init({ lng: 'en', fallbackLng: 'en', resources: ${JSON.stringify({ en: { translation } })} });
        function App() {
          const [open, setOpen] = useState(false);
          const [street, setStreet] = useState('1525 E Home Rd');
          return <I18nextProvider i18n={i18n}>
            <label>Street address<input value={street} onChange={(e) => setStreet(e.target.value)} /></label>
            <button onClick={() => setOpen(true)}>Record outside payment</button>
            <DirectPaymentRecordModal isOpen={open} onClose={() => setOpen(false)} title="Record outside payment" sourceType="checkout" sourceId="c1" amountCents={1000} checkoutCart formatRecordError={err=>checkoutErrorMessage(err,i18n.t.bind(i18n),i18n.t('payment.directRecordFailed'))} />
          </I18nextProvider>;
        }
        createRoot(document.getElementById('root')).render(<App />);`,
      resolveDir: root, loader: 'jsx',
    },
    bundle: true, write: false, format: 'esm', jsx: 'automatic',
    loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'modal-fixture', setup(p) {
      p.onResolve({ filter: /.*/ }, (args) => (mocks[args.path] ? { path: args.path, namespace: 'mock' } : undefined));
      p.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({ contents: mocks[args.path], loader: 'jsx', resolveDir: root }));
    } }],
  });
  const modalCss = fs.readFileSync(path.join(root, 'src/components/AccessibleModal.css'), 'utf8');
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(bundle.outputFiles[0].contents); }
    else res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--color-bg:#f4f5f7;--color-surface:#fff;--color-border:#d9dee7;--color-text:#161a22;--color-text-muted:#525b6b;--color-primary:#c2410c;--color-error:#b42318}[data-theme="dark"]{--color-bg:#0d1117;--color-surface:#161c26;--color-border:#2b3546;--color-text:#f2f5f9;--color-text-muted:#a9b4c4;--color-primary:#f0732a;--color-error:#ff8a7a}*{box-sizing:border-box}body{margin:0;background:var(--color-bg);color:var(--color-text);font-family:sans-serif}${modalCss}</style></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE, headless: true, args:['--no-sandbox','--disable-dev-shm-usage'] } : { channel: 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 390, height: 500 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.getByRole('button', { name: 'Record outside payment' }).click();
    await page.getByRole('dialog').waitFor();
    for (const name of [/^Close$/, /^Cancel$/, /Save payment record/]) {
      const box = await page.getByRole('button', { name }).boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= 500, `${name} reachable in short viewport: ${JSON.stringify(box)}`);
    }
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Close', 'focus lands in dialog');
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0, 'Esc closes');
    assert.equal(await page.getByLabel(/Street address/).inputValue(), '1525 E Home Rd', 'checkout state preserved');
    // Reopen, dark, desktop; Cancel closes and preserves state.
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.getByRole('button', { name: 'Record outside payment' }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('button', { name: /Save payment record/ }).click();
    await page.getByText(translation.checkout.currencyUnsupported,{exact:true}).waitFor();
    assert.equal(await page.getByRole('dialog').count(),1,'nested error does not close as successful');
    const save = await page.getByRole('button', { name: /Save payment record/ }).boundingBox();
    assert.ok(save.y + save.height <= 600, 'footer reachable desktop dark');
    await page.getByRole('button', { name: /^Cancel$/ }).click();
    assert.equal(await page.getByRole('dialog').count(), 0, 'Cancel closes');
    assert.equal(await page.getByLabel(/Street address/).inputValue(), '1525 E Home Rd');
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); server.close(); }
});

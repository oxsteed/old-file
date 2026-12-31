// Built-entry ordering UX regression. Everything is synthetic and confined to
// loopback. Never place an order, send real payment data or query production.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');

const catalog = (lang) => require(`../src/locales/${lang}.json`);
const text = (lang, key) => key.split('.').reduce((v, k) => v?.[k], catalog(lang));
const screens = process.env.FOOD_EXPERIENCE_SCREENSHOT_DIR;
if (screens) fs.mkdirSync(screens, { recursive: true });
const samplePhoto = (name) => {
  const dir = process.env.FOOD_EXPERIENCE_FIXTURE_MEDIA;
  if (dir) {
    const file = path.join(dir, name + '.webp');
    if (fs.existsSync(file)) return `data:image/webp;base64,${fs.readFileSync(file).toString('base64')}`;
  }
  return null;
};
const tenantLogo = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect fill="#21422b" width="200" height="200" rx="22"/><path d="M45 91h110a55 55 0 01-110 0" fill="#fff"/><text x="100" y="163" font-size="24" text-anchor="middle" fill="#fff" font-family="Arial">Demo Kitchen</text><path d="M82 75c-18-20 20-27 0-46M110 75c-18-20 20-27 0-46" stroke="white" stroke-width="6" fill="none" stroke-linecap="round"/></svg>');
const restaurant = {
  id: 42, name: 'Demo Kitchen', display_name: 'Demo Kitchen', status: 'active',
  currency_code: 'USD', currency: 'USD', cuisine_tags: ['Caribbean'],
  fulfillment_modes: ['pickup'], accepts_online_orders: true, accepting_orders: true, is_open: true,
  address_city: 'Fixture City', address_state: 'OH', address_country: 'US',
  timezone: 'America/New_York', logo_url: tenantLogo, cover_photo_url: samplePhoto('cover'), avg_rating: 4.5, review_count: 8,
  settings: { requireGuestNameForPickup: true },
};
const sampleItems = [
  { id: 12, name: 'Roasted chicken', description: 'Roasted with herbs and spices', price_cents: 1200, is_available: true, image_url: samplePhoto('chicken') },
  { id: 13, name: 'Plantains', description: 'Golden fried ripe plantains', price_cents: 500, is_available: true, image_url: samplePhoto('plantains') },
  { id: 14, name: 'Ginger drink', description: 'Refreshing house-made ginger drink', price_cents: 400, is_available: true, image_url: samplePhoto('ginger') },
  { id: 15, name: 'Plantain bowl', description: 'Roasted chicken and plantains', price_cents: 1000, is_available: true, image_url: samplePhoto('bowl') },
  { id: 16, name: 'Unavailable dish', price_cents: 900, is_available: false },
  { id: 17, name: 'Custom bowl', description: 'Choose a side', price_cents: 900, is_available: true, modifierGroups: [{id:31,name:'Required side',isRequired:true,minSelect:2,maxSelect:2,options:[{id:311,name:'Rice',priceDeltaCents:100,isAvailable:true},{id:312,name:'Beans',priceDeltaCents:200,isAvailable:true},{id:313,name:'Salad',priceDeltaCents:150,isAvailable:true}]}] },
];
const sampleOrder = {
  id: 104, queue_number: 104, restaurant_id: 42, restaurant_name: 'Demo Kitchen', restaurant_logo_url: tenantLogo,
  status: 'preparing', fulfillment_type: 'pickup', payment_status: 'unpaid', payment_mode: 'pay_at_restaurant',
  currency_code: 'JPY', subtotal_cents: 2200, tax_cents: 268, total_cents: 2468,
  created_at: '2026-12-25T14:30:00Z', accepted_at: '2026-12-25T14:31:00Z',
  items: [{ name: 'Roasted chicken', quantity: 1, price_cents: 2200, line_total_cents: 2200 }],
};
async function dismissCookies(page, lang) {
  const reject = page.getByRole('button', { name: text(lang, 'cookieConsent.rejectAll'), exact: true });
  if (await reject.isVisible()) await reject.click();
}
async function screenshot(page, name) {
  if (screens) {
    // The app naturally dismisses transient toast feedback; inspect the
    // unobstructed loaded screen instead of modifying any rendered UI.
    await page.waitForFunction(()=>!document.querySelector('[data-rht-toaster] > div'),{},{timeout:5000}).catch(()=>{});
    await page.screenshot({ path: path.join(screens, name + '.png'), animations: 'disabled' });
  }
}
async function checkWidth(page, label) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `horizontal overflow: ${label}`);
}
async function checkTargets(locator, label) {
  const small = await locator.evaluateAll(elements => elements.flatMap(el => {
    const { width, height } = el.getBoundingClientRect();
    return width && height && (width < 43.5 || height < 43.5) ? [{ text: el.textContent.trim(), width, height }] : [];
  }));
  assert.deepEqual(small, [], `small touch target: ${label}`);
}

async function chooseRequiredBowlSides(page, dish, dishAdd) {
  await dish.waitFor({ state: 'visible' });
  // Opening a fresh dish also replaces the deep-link URL and moves focus
  // into the modal on the next frame. Don't click a stale/transitioning
  // sheet or mistake a still-visible older selection for this open.
  await page.waitForFunction(() => {
    const dialog = document.querySelector('[role="dialog"][aria-label="Custom bowl"]');
    return dialog && dialog.contains(document.activeElement)
      && new URL(location.href).searchParams.get('dish') === '17';
  });
  const beans = dish.getByRole('button', {name:/Beans/});
  const rice = dish.getByRole('button', {name:/Rice/});
  const salad = dish.getByRole('button', {name:/Salad/});
  for (const option of [beans, rice, salad]) {
    assert.equal(await option.getAttribute('aria-pressed'), 'false');
    assert.ok(await option.isEnabled());
  }
  assert.ok(await dishAdd.isDisabled());
  await beans.click();
  await dish.getByRole('button', {name:/Beans/,pressed:true}).waitFor();
  assert.equal(await rice.getAttribute('aria-pressed'), 'false');
  assert.ok(await dishAdd.isDisabled());
  await rice.click();
  await dish.getByRole('button', {name:/Rice/,pressed:true}).waitFor();
  assert.equal(await beans.getAttribute('aria-pressed'), 'true');
  assert.equal(await salad.getAttribute('aria-pressed'), 'false');
  assert.ok(await dishAdd.isEnabled());
  assert.ok(await salad.isDisabled());
}

test('built public food experience keeps restaurant-first identity, responsive order flow and authoritative totals', { timeout: 240000 }, async () => {
  const fixture = await startPwaFixture();
  fixture.state.user = null;
  fixture.state.readResponses['/api/food/restaurants'] = { restaurants: [restaurant], pagination: { hasMore: false, total: 1 } };
  fixture.state.readResponses['/api/food/restaurants/42'] = {
    restaurant, menu: [{ id: 1, name: 'Menu', items: sampleItems }], uncategorizedItems: [], locations: [],
  };
  fixture.state.readResponses['/api/food/orders/track/synthetic'] = { order: sampleOrder };
  const browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 20000 });
  try {
    for (const [lang, theme, width] of [['en','light',1280],['en','dark',390],['ar','dark',320],['ar','light',390]]) {
      const context = await browser.newContext({ viewport: { width, height: width >= 1000 ? 1040 : 880 }, serviceWorkers: 'block' });
      await context.addInitScript(({ lang, theme }) => {
        localStorage.setItem('oxs:language', lang);
        localStorage.setItem('theme', theme);
      }, { lang, theme });
      const quoteRequests = [], reservationRequests=[];
      let quoteMode='normal',quoteSeq=0;
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== fixture.origin) return route.abort();
        if (url.pathname === '/api/food/restaurants/42/orders/quote') {
          const payload = route.request().postDataJSON();
          quoteRequests.push(payload);
          const seq=++quoteSeq;
          if(payload.discountCode==='BAD')return route.fulfill({status:400,json:{code:'promo_invalid',error:'Synthetic promo rejected'}});
          if(quoteMode==='unknown')return route.fulfill({status:503,json:{}});
          if(quoteMode==='race'&&payload.discountCode==='SLOW')await new Promise(r=>setTimeout(r,1000));
          const subtotalCents = (payload.items || []).reduce((sum, line) => sum + (sampleItems.find(it => it.id === Number(line.menuItemId))?.price_cents+(line.modifierIds||[]).reduce((n,id)=>n+(Number(id)===311?100:Number(id)===312?200:0),0)) * Number(line.quantity), 0);
          const taxCents = Math.round(subtotalCents * 0.08);
          return route.fulfill({ status: 200, json: { quote: { quoteId: 'fixture-quote-'+seq, restaurantId:42, currencyCode:quoteMode==='wrongCurrency'?'JPY':'USD', expiresAt:new Date(Date.now()+600000).toISOString(), subtotalCents, taxCents, serviceFeeCents: 75, deliveryFeeCents: 0, discountCents: payload.discountCode==='FAST'?100:0, tipCents: payload.tipCents||0, totalCents: subtotalCents + taxCents +75+(payload.tipCents||0)-(payload.discountCode==='FAST'?100:0) } } });
        }
        if(url.pathname==='/api/restaurants/42/reservations/request'&&route.request().method()==='POST'){reservationRequests.push({key:route.request().headers()['idempotency-key'],body:route.request().postDataJSON()});return route.fulfill({status:reservationRequests.length===1?503:201,json:reservationRequests.length===1?{error:'Unknown response'}:{reservation:{id:77,status:'pending'}}});}
        // Prevent the test from placing an order even if an unexpected control fires.
        if (url.pathname === '/api/food/restaurants/42/orders' && route.request().method() !== 'GET') return route.abort();
        return route.continue();
      });
      try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(fixture.origin + '/restaurants');
        await page.locator('.food-experience').getByRole('heading', { name: 'Demo Kitchen', exact: true }).waitFor({ timeout: 25000 });
        await dismissCookies(page, lang);
        assert.equal(await page.locator('.ox-navbar').count(), 1);
        assert.equal(await page.locator('.site-footer').count(), 1);
        await checkWidth(page, 'discovery ' + width);
        await screenshot(page, '01-discovery-' +lang+'-'+theme+'-'+width);
        await page.locator('.food-experience a[href="/restaurants/r/42"]').click();
        await page.locator('.rp-tenant .ti-name').getByText('Demo Kitchen', { exact: true }).waitFor();
        assert.equal(await page.locator('.rp-tenant .ti-mark--logo').getAttribute('src'), tenantLogo);
        assert.equal(await page.locator('.ox-navbar').count(), 1);
        if(width===320)await page.evaluate(()=>document.documentElement.style.fontSize='20px');
        await checkWidth(page, 'menu ' + width);
        assert.ok(await page.locator('.rp-powered, .rp-sheet-powered').count());
        const add = page.locator('.rp-menu-card').filter({ has: page.getByRole('heading', { name: 'Roasted chicken', exact: true }) }).locator('.rp-add-btn');
        await add.waitFor();
        assert.equal(await page.locator('.rp-menu-card').filter({ hasText: 'Unavailable dish' }).locator('.rp-add-btn').count(), 0);
        await checkTargets(page.locator('.rp-menu-card-actions button, .rp-tab-sticky button'), 'menu ' + width);
        // Required multi-select modifier opens a dialog; there is no silent add.
        const custom=page.locator('.rp-menu-card').filter({has:page.getByRole('heading',{name:'Custom bowl',exact:true})}).locator('.rp-add-btn');
        await custom.click();
        const dish=page.getByRole('dialog',{name:'Custom bowl',exact:true});await dish.waitFor();
        const dishAdd=dish.locator('button[data-track="ui.a612ceb6f0.60"]');
        await chooseRequiredBowlSides(page,dish,dishAdd);
        await dish.getByRole('textbox').fill('Synthetic note only');
        await checkTargets(dish.locator('button'), 'dish modal '+width);
        await screenshot(page,'02a-modifier-'+lang+'-'+theme+'-'+width);
        await page.keyboard.press('Escape');await dish.waitFor({state:'hidden'});assert.ok(await custom.evaluate(el=>document.activeElement===el));
        await add.click();
        if (width >= 1000) {
          const cart = page.locator('.rp-desktop-cart');
          await cart.getByText('Roasted chicken', { exact: true }).waitFor();
          assert.ok(await cart.getByText('$12.00', { exact: true }).first().isVisible());
          await checkTargets(cart.locator('.rp-cart-quantity button, .rp-checkout-btn'), 'desktop cart');
          await page.evaluate(() => window.scrollTo(0,0));
          await screenshot(page, '02-menu-cart-' +lang+'-'+theme+'-'+width);
          await cart.locator('.rp-checkout-btn').click();
        } else {
          await page.locator('.rp-float-cart button').waitFor({ state: 'visible' });
          await screenshot(page, '02-menu-cart-' +lang+'-'+theme+'-'+width);
          await page.locator('.rp-float-cart button').click();
          await page.locator('.rp-order-sheet .rp-checkout-btn').click();
        }
        await page.locator('.rp-order-sheet').waitFor({ state: 'visible' });
        assert.equal(await page.locator('.rp-order-sheet .rp-sheet-tenant .ti-mark--logo').getAttribute('src'), tenantLogo);
        const guest = page.locator('.rp-order-sheet input.rp-field-input[autocomplete="name"]');
        await guest.waitFor();
        await page.locator('.rp-checkout-footer .rp-checkout-btn').click();
        // Guest checkout must not advance without a required guest name.
        assert.ok(await guest.isVisible());
        await guest.fill('Synthetic Buyer');
        await page.waitForFunction(() => document.querySelector('.rp-order-sheet .rp-total-row'));
        await checkWidth(page, 'details ' + width);
        await screenshot(page, '03-details-' +lang+'-'+theme+'-'+width);
        await page.locator('.rp-checkout-footer .rp-checkout-btn').click();
        await page.locator('.rp-order-sheet').getByRole('heading', { name: text(lang, 'food.restaurant.payment'), exact: true }).waitFor();
        await page.locator('.rp-order-sheet .rp-place-btn').waitFor();
        // The payment heading can commit before its quote effect has reached
        // the fixture. Readiness is the actual server-quote-gated button.
        await page.waitForFunction(() => {
          const button = document.querySelector('.rp-place-btn');
          return button && !button.disabled;
        });
        assert.ok(quoteRequests.length > 0, 'authoritative quote requested before order placement enabled');
        assert.ok(quoteRequests.at(-1).items.some(item => Number(item.menuItemId) === Number(sampleItems[0].id)), 'quote includes selected menu item');
        if (lang === 'en') {
          await page.getByText('$13.71', { exact: true }).first().waitFor();
        }
        await checkWidth(page, 'payment ' + width);
        await checkTargets(page.locator('.rp-order-sheet button'), 'payment '+width);
        await screenshot(page,'04-payment-'+lang+'-'+theme+'-'+width);
        const place=page.locator('.rp-place-btn'), promo=page.locator('#food-promo-code');
        await promo.fill('BAD');await page.getByTestId('food-promo-error').waitFor();assert.ok(await place.isDisabled());
        await screenshot(page,'04a-promo-error-'+lang+'-'+theme+'-'+width);
        if(lang==='en'&&width===1280){
          quoteMode='unknown';await promo.fill('');await page.locator('.rp-quote-retry').waitFor();assert.ok(await place.isDisabled());
          quoteMode='wrongCurrency';await page.locator('.rp-quote-retry button').click();await page.locator('.rp-quote-retry').waitFor();assert.ok(await place.isDisabled());
          quoteMode='race';await promo.fill('SLOW');await page.waitForFunction(()=>document.querySelector('#food-promo-code')?.value==='SLOW');await new Promise(r=>setTimeout(r,550));await promo.fill('FAST');
          await page.waitForFunction(()=>!document.querySelector('.rp-place-btn')?.disabled);await page.locator('.rp-order-sheet').getByText('$12.71',{exact:true}).first().waitFor();
          await new Promise(r=>setTimeout(r,800));await page.locator('.rp-order-sheet').getByText('$12.71',{exact:true}).first().waitFor();
          assert.equal(quoteRequests.at(-1).discountCode,'FAST');
          await page.locator('.rp-order-sheet').getByRole('button',{name:text(lang,'food.common.close'),exact:true}).click();
          await page.locator('.rp-order-sheet').waitFor({state:'hidden'});
          await page.waitForURL(url=>!url.searchParams.has('dish'));
          await custom.click();
          await chooseRequiredBowlSides(page,dish,dishAdd);
          assert.ok((await dishAdd.textContent()).includes('$12.00'));
          const note=dish.getByRole('textbox');
          await note.fill('Synthetic modifier note');
          assert.equal(await note.inputValue(),'Synthetic modifier note');
          const [modifierQuote]=await Promise.all([
            page.waitForResponse(r=>new URL(r.url()).pathname==='/api/food/restaurants/42/orders/quote'
              &&r.request().method()==='POST'
              &&r.request().postDataJSON()?.items?.some(x=>Number(x.menuItemId)===17)),
            (async()=>{
              await dishAdd.click();await dish.waitFor({state:'hidden'});
              const cart=page.locator('.rp-desktop-cart');
              await cart.getByText('Custom bowl',{exact:true}).waitFor();
              await cart.locator('.rp-checkout-btn').click();
              await page.locator('.rp-order-sheet .rp-total-row').waitFor();
            })(),
          ]);
          assert.ok(modifierQuote.ok());
          const mod=modifierQuote.request().postDataJSON().items.find(x=>Number(x.menuItemId)===17);
          assert.ok(mod);assert.deepEqual(mod.modifierIds.map(Number).sort(),[311,312]);assert.equal(mod.specialInstructions,'Synthetic modifier note');
        }else{await promo.fill('');await page.waitForFunction(()=>!document.querySelector('.rp-place-btn')?.disabled);}
        assert.equal(await page.locator('.rp-order-sheet .rp-sheet-tenant .ti-mark--logo').getAttribute('src'),tenantLogo);
        assert.ok(await page.locator('.rp-order-sheet .rp-sheet-tenant').count());
        await page.goto(fixture.origin + '/food/track/synthetic');
        await page.locator('.food-track-timeline [aria-current="step"]').waitFor();
        if(width===320)await page.evaluate(()=>document.documentElement.style.fontSize='20px');
        assert.equal(await page.locator('.food-track-tenant .ti-mark--logo').getAttribute('src'), tenantLogo);
        assert.equal(await page.locator('.food-track-timeline [aria-current="step"]').textContent().then(s=>s.trim()), text(lang, 'food.status.preparing'));
        // Zero-decimal JPY must be 2468, never 24.68.
        assert.equal(await page.locator('.food-track-total dd').textContent(), new Intl.NumberFormat(lang, { style:'currency', currency:'JPY', minimumFractionDigits:0, maximumFractionDigits:0 }).format(2468));
        assert.ok((await page.locator('.food-track-page').textContent()).includes(new Intl.NumberFormat(lang, { style:'currency', currency:'JPY', minimumFractionDigits:0, maximumFractionDigits:0 }).format(2200)));
        await checkWidth(page, 'tracking ' + width);
        await page.evaluate(() => window.scrollTo(0,0));
        await screenshot(page, '05-track-' +lang+'-'+theme+'-'+width);
        if(lang==='en'&&width===390){
          await page.goto(fixture.origin+'/restaurants/r/42?tab=info');await page.locator('#rp-reservation-info .reservation-request').waitFor();await dismissCookies(page,lang);
          if(await page.locator('.rp-order-sheet').isVisible())await page.locator('.rp-order-sheet').getByRole('button',{name:text(lang,'food.common.close'),exact:true}).click();
          const res=page.locator('#rp-reservation-info .reservation-request');await res.locator('button[type=submit]').click();
          await res.locator('input[autocomplete=name]').fill('Synthetic Guest');await res.locator('input[type=email]').fill('synthetic@example.invalid');
          await screenshot(page,'06-reservation-contact-mobile');await res.locator('button[type=submit]').click();await res.getByRole('alert').waitFor();await res.locator('button[type=submit]').click();await res.locator('.reservation-request__success').waitFor();
          assert.equal(reservationRequests.length,2);assert.ok(reservationRequests[0].key);assert.deepEqual(reservationRequests[0],reservationRequests[1]);await screenshot(page,'07-reservation-pending-mobile');
        }
        assert.deepEqual(errors, [], `runtime errors for ${lang}/${width}`);
      } finally { await context.close(); }
    }
    assert.ok(!fixture.state.writes.includes('/api/food/restaurants/42/orders'), 'no order was placed');
  } finally { await browser.close(); await fixture.close(); }
});

test('built order history renders actual merchant, exact denomination and honest current filter state',{timeout:180000},async()=>{
 const fixture=await startPwaFixture();
 const browser=await chromium.launch({channel:'chrome',headless:true,timeout:20000});
 const historyOrder={...sampleOrder,items:[{itemName:'Synthetic dish',quantity:2,lineTotalCents:2468}]};
 try{
  for(const [lang,theme,width] of [['en','light',1280],['en','dark',390],['ar','dark',320]]){
   const context=await browser.newContext({viewport:{width,height:880},serviceWorkers:'block'});
   await context.addInitScript(({lang,theme})=>{localStorage.setItem('oxs:language',lang);localStorage.setItem('theme',theme);},{lang,theme});
   let fail=false,slow=false;
   await context.route('**/*',async route=>{
    const url=new URL(route.request().url());if(url.origin!==fixture.origin)return route.abort();
    if(url.pathname==='/api/food/my/orders'){
      const status=url.searchParams.get('status');
      if(slow&&status==='completed')await new Promise(r=>setTimeout(r,650));
      if(fail)return route.fulfill({status:503,json:{error:'Synthetic history unavailable'}});
      const orders=status==='completed'||status==='cancelled'?[]:[historyOrder];
      return route.fulfill({status:200,json:{orders,total:orders.length,stats:{total:1,completed:0,active:1}}});
    }
    if(url.pathname.includes('/orders')&&route.request().method()!=='GET')return route.abort();
    return route.continue();
   });
   const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   try{
    await page.goto(fixture.origin+'/orders');const body=page.locator('.orders-page');await body.getByText('Demo Kitchen',{exact:true}).waitFor({timeout:25000});await dismissCookies(page,lang);
    if(width===320)await page.evaluate(()=>document.documentElement.style.fontSize='20px');
    assert.equal(await body.locator('.ti-mark--logo').getAttribute('src'),tenantLogo);
    assert.ok((await body.locator('.orders-total').textContent()).includes(new Intl.NumberFormat(lang,{style:'currency',currency:'JPY',minimumFractionDigits:0,maximumFractionDigits:0}).format(2468)));
    await checkWidth(page,'order history '+width);await checkTargets(body.locator('button,a'),'history '+width);await screenshot(page,'08-history-'+lang+'-'+theme+'-'+width);
    slow=true;await body.locator('.orders-filters button').nth(2).click();await body.locator('.orders-filters button').nth(1).click();await body.getByText('Demo Kitchen',{exact:true}).waitFor();await new Promise(r=>setTimeout(r,750));assert.ok(await body.getByText('Demo Kitchen',{exact:true}).isVisible());
    fail=true;await body.locator('.orders-hero-actions button').click();await body.getByText('Synthetic history unavailable',{exact:true}).waitFor();assert.equal(await body.getByText('Demo Kitchen',{exact:true}).count(),0);assert.deepEqual(await body.locator('.orders-stats strong').allTextContents(),['—','—','—']);await screenshot(page,'09-history-error-'+lang+'-'+theme+'-'+width);
    assert.deepEqual(errors,[]);
   }finally{await context.close();}
  }
 }finally{await browser.close();await fixture.close();}
});

test('built food-order details and cancellation preview use exact scope, consent and stable same-action retries',{timeout:180000},async()=>{
 const fixture=await startPwaFixture(),browser=await chromium.launch({channel:'chrome',headless:true,timeout:20000});
 try{
  for(const [lang,theme,width] of [['en','light',1280],['en','dark',390],['ar','dark',320]]){
   const context=await browser.newContext({viewport:{width,height:880},serviceWorkers:'block'});
   await context.addInitScript(({lang,theme})=>{localStorage.setItem('oxs:language',lang);localStorage.setItem('theme',theme);},{lang,theme});
   let resultStatus='received',previewMode='mismatch';const cancellations=[];
   const order=()=>({...sampleOrder,status:resultStatus,payment_status:'paid',items:[{id:1,item_name:'Synthetic dish',name:'Synthetic dish',quantity:1,price_cents:2200,line_total_cents:2200}]});
   await context.route('**/*',async route=>{
    const url=new URL(route.request().url());if(url.origin!==fixture.origin)return route.abort();
    if(url.pathname==='/api/food/orders/104'&&route.request().method()==='GET')return route.fulfill({status:200,json:{order:order()}});
    if(url.pathname==='/api/food/orders/104/cancel-preview'){
      if(previewMode==='outage')return route.fulfill({status:503,json:{error:'Synthetic preview unavailable'}});
      return route.fulfill({status:200,json:{orderId:previewMode==='mismatch'?105:104,status:'received',paymentStatus:'paid',paymentMode:'card',totalCents:2468,currencyCode:'JPY',cancellable:true,requiresRestaurantConsent:previewMode==='consent',prepCancelFeeCents:0,refundCents:1500,bonusRefundCents:968,refundMethod:'card'}});
    }
    if(url.pathname==='/api/food/orders/104/cancel'&&route.request().method()==='POST'){
      cancellations.push({key:route.request().headers()['idempotency-key'],body:route.request().postDataJSON()});
      if(cancellations.length===1)return route.fulfill({status:503,json:{error:'Synthetic ambiguous cancellation response'}});
      resultStatus='cancelled';return route.fulfill({status:200,json:{order:order(),replayed:true,refundCents:1500,refundMethod:'card'}});
    }
    if(url.pathname.includes('/orders')&&route.request().method()!=='GET')return route.abort();
    return route.continue();
   });
   const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   try{
    await page.goto(fixture.origin+'/food/orders/104');const body=page.locator('.order-details-page');await body.getByText('Demo Kitchen',{exact:true}).waitFor({timeout:25000});await dismissCookies(page,lang);
    if(width===320)await page.evaluate(()=>document.documentElement.style.fontSize='20px');
    assert.equal(await body.locator('.ti-mark--logo').getAttribute('src'),tenantLogo);await checkWidth(page,'detail '+width);await screenshot(page,'10-detail-'+lang+'-'+theme+'-'+width);
    const cancel=()=>body.getByRole('button',{name:text(lang,'orders.cancelOrder'),exact:true}).click();
    const dialog=page.getByRole('dialog',{name:text(lang,'orders.cancelOrder'),exact:true});
    await cancel();await dialog.getByRole('alert').waitFor();assert.equal(await dialog.getByRole('button',{name:text(lang,'orders.cancelOrder'),exact:true}).count(),0);
    await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
    previewMode='consent';await cancel();await dialog.getByText(text(lang,'foodAcceptance.cancelConsentRequired'),{exact:true}).waitFor();assert.equal(await dialog.getByRole('button',{name:text(lang,'orders.cancelOrder'),exact:true}).count(),0);
    await checkTargets(dialog.locator('button,a'),'consent '+width);await screenshot(page,'11-detail-consent-'+lang+'-'+theme+'-'+width);
    await page.keyboard.press('Escape');previewMode='valid';await cancel();
    const confirm=dialog.getByRole('button',{name:text(lang,'orders.cancelOrder'),exact:true});await confirm.waitFor();
    const jpy=x=>new Intl.NumberFormat(lang,{style:'currency',currency:'JPY',minimumFractionDigits:0,maximumFractionDigits:0}).format(x);
    const copy=await dialog.textContent();assert.ok(copy.includes(jpy(1500)));assert.ok(copy.includes(jpy(968)));assert.ok(copy.includes(jpy(2468)));
    await checkTargets(dialog.locator('button,a'),'cancel preview '+width);await checkWidth(page,'cancel preview '+width);await screenshot(page,'12-detail-cancel-preview-'+lang+'-'+theme+'-'+width);
    if(lang==='en'&&width===1280){
      await confirm.click();await dialog.getByText('Synthetic ambiguous cancellation response',{exact:true}).waitFor();
      await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
      await cancel();await confirm.waitFor();await confirm.click();await dialog.getByText(text(lang,'orders.cancelSuccess'),{exact:true}).waitFor();assert.equal(cancellations.length,2);assert.ok(cancellations[0].key);assert.deepEqual(cancellations[0],cancellations[1]);await screenshot(page,'13-detail-synthetic-cancel-replay');
    }else assert.equal(cancellations.length,0);
    assert.deepEqual(errors,[]);
   }finally{await context.close();}
  }
  assert.ok(!fixture.state.writes.some(x=>x.includes('/cancel')));
 }finally{await browser.close();await fixture.close();}
});

test('public restaurant alias distinguishes loading, unavailable, empty, not-found, and current store menus',{timeout:120000},async()=>{
 const fixture=await startPwaFixture();fixture.state.user=null;
 const browser=await chromium.launch({channel:'chrome',headless:true,timeout:20000});
 const context=await browser.newContext({viewport:{width:390,height:880},serviceWorkers:'block'});
 let mode='outage',delay=true;const menuRequests=[];
 const stores=[{id:11,name:'Fixture East',status:'active'},{id:12,name:'Fixture West',status:'active'}];
 await context.route('**/*',async r=>{
  const url=new URL(r.request().url());if(url.origin!==fixture.origin)return r.abort();
  if(url.pathname==='/api/food/restaurants/42'){
   const requestMode=mode,store=Number(url.searchParams.get('locationId')||11);
   menuRequests.push({store,mode:requestMode});
   if(delay){delay=false;await new Promise(resolve=>setTimeout(resolve,1300));}
   if(requestMode==='outage')return r.fulfill({status:503,json:{error:'Synthetic menu failure'}});
   if(requestMode==='notfound')return r.fulfill({status:404,json:{error:'Synthetic missing restaurant'}});
   const items=requestMode==='empty'?[]:[{...sampleItems[0],name:store===11?'East fixture dish':'West fixture dish'}];
   return r.fulfill({status:200,json:{restaurant,menu:items.length?[{id:1,name:'Menu',items}]:[],uncategorizedItems:[],locations:stores,location:stores.find(s=>s.id===(requestMode==='wrongStore'?12:store))}});
  }
  if(url.pathname.includes('/orders')&&r.request().method()!=='GET')return r.abort();
  return r.continue();
 });
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 try{
  await page.goto(fixture.origin+'/food/restaurants/42?locationId=11');await page.locator('.rp-root .ox-loading-state').waitFor();
  await screenshot(page,'14-public-menu-loading');await page.locator('.rp-root .rp-not-found[role=alert]').waitFor();await dismissCookies(page,'en');
  assert.equal(await page.locator('.rp-tenant').count(),0);await screenshot(page,'15-public-menu-unavailable');
  mode='empty';await page.locator('.rp-not-found button').click();await page.getByText(text('en','food.restaurant.noMenuItems'),{exact:true}).waitFor();
  assert.equal(await page.locator('.rp-menu-card').count(),0);await screenshot(page,'16-public-menu-empty');
  mode='wrongStore';await page.goto(fixture.origin+'/food/restaurants/42?locationId=11');await page.locator('.rp-root .rp-not-found[role=alert]').waitFor();assert.equal(await page.locator('.rp-menu-card').count(),0);
  mode='ready';await page.locator('.rp-not-found button').click();await page.getByRole('heading',{name:'East fixture dish',exact:true}).waitFor();
  const isStore12Response=(response,status)=>{
   const url=new URL(response.url());return url.pathname==='/api/food/restaurants/42'&&url.searchParams.get('locationId')==='12'&&response.status()===status;
  };
  mode='outage';
  const storeOutage=page.waitForResponse(response=>isStore12Response(response,503));
  await page.locator('#restaurant-store-picker').selectOption('12');
  await page.waitForURL(url=>url.searchParams.get('locationId')==='12');
  await storeOutage;
  const retry=page.locator('.rp-root .rp-not-found[role=alert]').getByRole('button',{name:text('en','common.retry'),exact:true});
  await retry.waitFor();assert.equal(await page.getByRole('heading',{name:'East fixture dish',exact:true}).count(),0);
  assert.deepEqual(menuRequests.filter(request=>request.store===12),[{store:12,mode:'outage'}],'one canonical store fetch on selection');
  mode='ready';
  const storeRetry=page.waitForResponse(response=>isStore12Response(response,200));
  await retry.click();await storeRetry;await page.getByRole('heading',{name:'West fixture dish',exact:true}).waitFor();
  assert.deepEqual(menuRequests.filter(request=>request.store===12),[{store:12,mode:'outage'},{store:12,mode:'ready'}],'one explicit retry for the same store');
  assert.equal(await page.getByRole('heading',{name:'East fixture dish',exact:true}).count(),0);await screenshot(page,'17-public-menu-current-store');
  mode='notfound';await page.goto(fixture.origin+'/food/restaurants/42?locationId=11');await page.getByText(text('en','food.restaurant.notFoundTitle'),{exact:true}).waitFor();assert.equal(await page.locator('.rp-not-found[role=alert]').count(),0);
  assert.deepEqual(errors,[]);
 }finally{await context.close();await browser.close();await fixture.close();}
});

test('public checkout exact zero- and three-decimal currency totals use the tenant and server quote',{timeout:120000},async()=>{
 const fixture=await startPwaFixture();fixture.state.user=null;
 const browser=await chromium.launch({channel:'chrome',headless:true,timeout:20000});
 try{
  for(const currency of ['JPY','KWD']){
   const context=await browser.newContext({viewport:{width:390,height:880},serviceWorkers:'block'});
   const tenant={...restaurant,id:43,name:currency+' Fixture Kitchen',display_name:currency+' Fixture Kitchen',currency_code:currency,currency};
   const quoteRequests=[];
   await context.route('**/*',async r=>{
    const url=new URL(r.request().url());if(url.origin!==fixture.origin)return r.abort();
    if(url.pathname==='/api/food/restaurants/43')return r.fulfill({status:200,json:{restaurant:tenant,menu:[{id:1,name:'Menu',items:[{id:19,name:'Currency fixture dish',price_cents:12345,is_available:true}]}],uncategorizedItems:[],locations:[]}});
    if(url.pathname==='/api/food/restaurants/43/orders/quote'){quoteRequests.push(r.request().postDataJSON());return r.fulfill({status:200,json:{quote:{restaurantId:43,quoteId:'fixture-'+currency,currencyCode:currency,expiresAt:new Date(Date.now()+600000).toISOString(),subtotalCents:12345,taxCents:123,serviceFeeCents:10,deliveryFeeCents:0,discountCents:0,tipCents:0,totalCents:12478}}});}
    if(url.pathname.includes('/orders')&&r.request().method()!=='GET')return r.abort();
    return r.continue();
   });
   const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   try{
    await page.goto(fixture.origin+'/restaurants/r/43');await page.getByRole('heading',{name:'Currency fixture dish',exact:true}).waitFor();await dismissCookies(page,'en');
    const fmt=n=>new Intl.NumberFormat('en',{style:'currency',currency}).format(n/(currency==='JPY'?1:1000));
    assert.ok((await page.locator('.rp-menu-card').textContent()).includes(fmt(12345)));
    await page.locator('.rp-menu-card .rp-add-btn').click();await page.locator('.rp-float-cart button').click();await page.locator('.rp-order-sheet .rp-checkout-btn').click();await page.locator('.rp-order-sheet input.rp-field-input[autocomplete=name]').fill('Synthetic Buyer');await page.locator('.rp-checkout-footer .rp-checkout-btn').click();
    await page.waitForFunction(()=>!document.querySelector('.rp-place-btn')?.disabled);
    const checkout=page.locator('.rp-order-sheet');assert.ok((await checkout.locator('.rp-total-row strong').textContent()).includes(fmt(12478)));assert.ok((await checkout.locator('.rp-place-btn').textContent()).includes(fmt(12478)));
    assert.ok(quoteRequests.length);assert.equal(quoteRequests.at(-1).items[0].menuItemId,19);await checkWidth(page,currency+' checkout');await screenshot(page,'18-checkout-'+currency);assert.deepEqual(errors,[]);
   }finally{await context.close();}
  }
 }finally{await browser.close();await fixture.close();}
});

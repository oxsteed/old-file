'use strict';
// Same mounted Logistics room and capability guard as the foundation exercise.
// All requests stay on the ephemeral loopback listener, including retries.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright-core');
const {mount}=require('./wmsMounted.cjs');

module.exports=async function run({app,staff,home,merchant}){
  const catalog=await mount(app,staff);
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
  const origin='http://127.0.0.1:'+server.address().port;
  let browser,releaseRead;
  try {
    browser=await chromium.launch({channel:'chrome',headless:true});
    const page=await browser.newPage();
    page.setDefaultTimeout(16000);
    const errors=[],attempts=[];
    let failRead=true,drop=false,lostStatus;
    const pending=new Promise(resolve=>{releaseRead=resolve;});
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/*',async route=>{
      const req=route.request();
      if(!req.url().startsWith(origin+'/'))return route.abort();
      if(req.url().endsWith('/outbound/search')&&failRead){
        failRead=false;
        await pending;
        return route.fulfill({status:503,json:{code:'fixture'}});
      }
      if(req.url().endsWith('/commands')){
        attempts.push(req.postDataJSON());
        if(drop){
          drop=false;
          lostStatus=(await route.fetch()).status();
          return route.abort('failed');
        }
      }
      return route.continue();
    });
    const desk=page.locator('.wms');
    const field=name=>desk.locator('[name="'+name+'"]');
    let t;
    const button=key=>desk.getByRole('button',{name:t[key],exact:true});
    const text=key=>desk.getByText(t[key],{exact:true});
    const tab=()=>page.viewportSize().width<641?field('floorPanel').selectOption('outbound'):button('outbound').click();
    const open=async(lang,width)=>{
      t=catalog[lang].logistics.custody;
      await page.setViewportSize({width,height:890});
      await page.goto(origin+'/logistics/warehousing?lang='+lang+(lang==='ar'?'&dark=1':''));
      await page.getByRole('link',{name:t.title,exact:true}).click();
      await page.waitForURL('**/logistics/operations/warehouse-ops');
      await button('open').click();
      await field('assignment').selectOption(home);
      await desk.locator('.wms-panel').waitFor();
      await tab();
    };
    const check=async tag=>{
      const report=await desk.evaluate(el=>{
        const list=[...el.querySelectorAll('button,select,input,textarea,summary')].filter(n=>n.checkVisibility());
        const bad=list.filter(n=>{
          const rect=n.getBoundingClientRect();
          const named=n.matches('input,select,textarea')?n.labels?.length:n.innerText.trim()||n.getAttribute('aria-label');
          return !named||rect.height<44||rect.width<44||rect.left< -1||rect.right>innerWidth+1;
        });
        return {bad:bad.map(n=>[n.outerHTML.slice(0,80),n.offsetWidth,n.offsetHeight]),
          overflow:document.documentElement.scrollWidth-innerWidth,text:el.innerText,dir:document.dir};
      });
      assert.deepEqual(report.bad,[],tag+' '+JSON.stringify(report.bad));
      assert.ok(report.overflow<=1,tag+' overflow '+report.overflow);
      assert.equal(report.dir,tag.includes('rtl')?'rtl':'ltr');
      assert.doesNotMatch(report.text,/logistics\.custody\.|undefined|NaN/);
      if(process.env.WMS_SCREENSHOTS)await desk.screenshot({path:path.join(process.env.WMS_SCREENSHOTS,tag+'.png')});
    };
    const web=desk.locator('.wms-order').filter({hasText:'WEB-1'});
    try{
      await open('en',1366);
      await desk.locator('.wms-outbound .lx-loading[role=status]').waitFor();
      assert.equal(await text('noOrders').count(),0);
      releaseRead();
      const error=desk.locator('.wms-outbound').getByRole('alert');
      await error.waitFor();
      assert.equal(await text('noOrders').count(),0);
      await error.getByRole('button').press('Enter');
      await text('noOrders').waitFor();
      await desk.locator('summary').filter({hasText:t.importOrders}).click();
      await field('csv').fill('order,barcode,units,lot,serial\nWEB-1,0030,2,,');
      await button('importCsv').click();
      await web.waitFor();
      await desk.locator('summary').filter({hasText:t.wave}).click();
      await field('waveCode').fill('WEBW');
      await field('orderList').fill('WEB-1');
      await button('allocate').click();
      await text('out_allocated').waitFor();
      await web.click();
      await field('pickOrder').waitFor();
      await check('outbound-desktop');
      await open('ar',320);
      await web.click();
      await field('pickOrder').waitFor();
      await check('outbound-rtl-pick');
      for(const [key,value] of Object.entries({pickOrder:'WEB-1',pickBin:'Z|A|R|1|STOCK',pickLpn:'UIBOX',
        pickItem:'30',pickAmount:'2',pickLot:'M'}))await field(key).fill(value);
      await field('pickLot').press('Enter');
      await button('confirmPick').click();
      await text('scanError').waitFor();
      assert.equal(attempts.length,3);
      await field('pickItem').fill('0030');
      drop=true;
      await button('confirmPick').click();
      await button('retry').waitFor();
      assert.equal(lostStatus,201);
      assert.equal(await button('confirmPick').isDisabled(),true);
      await button('retry').click();
      await field('scanOrder').waitFor();
      assert.deepEqual(attempts.at(-1),attempts.at(-2));
      assert.equal(attempts.length,5);
      for(const [action,next] of [['confirmPack','out_packed'],['stage','out_staged'],['ship','out_shipped']]){
        await field('scanOrder').fill('WEB-1');
        await field('parcelCode').fill('WEBP');
        if(action!=='confirmPack')await field('lane').fill('Z|A|R|1|OUT');
        if(action==='ship')await check('outbound-rtl-ship');
        await button(action).click();
        await desk.locator('.wms-badge').filter({hasText:t[next]}).waitFor();
      }
      assert.equal(await button('ship').count(),0);
      await field('assignment').selectOption(merchant);
      await tab();
      await text('noOrders').waitFor();
      assert.doesNotMatch(await desk.innerText(),/WEB-1|WEBW|UIBOX/);
      await field('findOrder').fill('WEB-1');
      await button('findOrder').click();
      await text('noMatches').waitFor();
      assert.deepEqual(errors,[]);
    }catch(err){
      console.error('Mounted synthetic desk',errors,(await desk.innerText({timeout:1000}).catch(()=>'' )).slice(-900));
      throw err;
    }
  }finally{
    releaseRead?.();
    await browser?.close();
    await new Promise(resolve=>server.close(resolve));
  }
};

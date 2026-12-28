'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright-core');
const {mount}=require('./wmsMounted.cjs');

module.exports=async function run({app,viewer,site,foreign,window}){
  const catalog=await mount(app,viewer.id,viewer);
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  let browser,unblock;
  try{
    browser=await chromium.launch({channel:'chrome',headless:true});
    const origin='http://127.0.0.1:'+server.address().port;
    const page=await browser.newPage();
    page.setDefaultTimeout(16000);
    const errors=[],attempts=[];
    const wait=new Promise(resolve=>{unblock=resolve;});
    let fail=true,dropped;
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/*',async route=>{
      const req=route.request();
      if(!req.url().startsWith(origin+'/'))return route.abort();
      if(fail&&req.url().endsWith('/search')){
        fail=false;
        await wait;
        return route.fulfill({status:503,json:{code:'synthetic'}});
      }
      if(req.url().endsWith('/windows')){
        attempts.push(req.postDataJSON());
        if(attempts.length===1){
          dropped=(await route.fetch()).status();
          return route.abort('failed');
        }
      }
      return route.continue();
    });
    const area=page.locator('.wms-client');
    const field=name=>area.locator('[name="'+name+'"]');
    const open=async(lang,width)=>{
      await page.setViewportSize({width,height:860});
      await page.goto(origin+'/logistics/warehousing?lang='+lang+(lang==='ar'?'&dark=1':''));
      await page.getByRole('tab',{name:catalog[lang].logistics.wmsClient.title,exact:true}).click();
      await field('clientSite').selectOption(site);
    };
    const layout=async(tag,dir)=>{
      const result=await area.evaluate(el=>{
        const invalid=[...el.querySelectorAll('input,select,button,summary')].filter(n=>n.checkVisibility()).filter(n=>{
          const r=n.getBoundingClientRect();
          return r.height<44||r.width<44||r.left< -1||r.right>innerWidth+1||
            (n.matches('input,select')?!n.labels.length:!n.innerText.trim());
        });
        return {bad:invalid.map(el=>el.outerHTML.slice(0,100)),dir:document.dir,overflow:document.documentElement.scrollWidth-innerWidth};
      });
      assert.equal(result.dir,dir);
      assert.deepEqual(result.bad,[]);
      assert.ok(result.overflow<=1);
      assert.doesNotMatch(await area.innerText(),/logistics\.|undefined|NaN/);
      if(process.env.WMS_SCREENSHOTS)await area.screenshot({path:path.join(process.env.WMS_SCREENSHOTS,tag+'.png')});
    };
    await open('en',1366);
    await area.getByRole('status').waitFor();
    assert.equal(await area.getByRole('article').count(),0);
    unblock();
    await area.getByRole('alert').getByRole('button').press('Enter');
    await area.getByText('0008',{exact:true}).first().waitFor();
    await layout('client-inventory','ltr');
    await field('clientView').selectOption('orders');
    await area.getByText(catalog.en.logistics.wmsClient.empty).waitFor();
    await field('clientView').selectOption('charges');
    await area.getByText(catalog.en.logistics.wmsClient.provisional).waitFor();
    await field('clientSite').selectOption(foreign);
    await area.getByText(catalog.en.logistics.wmsClient.empty).waitFor();
    assert.doesNotMatch(await area.innerText(),/0008|ARRIVAL/);
    assert.equal(await field('clientView').locator('option[value=charges]').count(),0);

    await open('ar',320);
    await field('clientView').selectOption('inbound');
    const article=area.getByRole('article').filter({hasText:'MOBILE'});
    await article.locator('summary').click();
    await field('startsAt').fill(window.startsAt.slice(0,16));
    await field('endsAt').fill(window.endsAt.slice(0,16));
    await layout('client-window-rtl','rtl');
    await article.getByRole('button').click();
    await area.getByRole('button',{name:catalog.ar.logistics.custody.retry,exact:true}).click();
    await area.getByText(catalog.ar.logistics.wmsClient.sent,{exact:true}).waitFor();
    assert.equal(dropped,201);
    assert.equal(attempts.length,2);
    assert.deepEqual(attempts[0],attempts[1]);
    assert.equal(await article.locator('summary').count(),0);
    assert.deepEqual(errors,[]);
  }finally{
    unblock?.();
    await browser?.close();
    await new Promise(resolve=>server.close(resolve));
  }
};

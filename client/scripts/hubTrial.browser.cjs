'use strict';
// Synthetic UI regression. Actual SQL and HTTP transitions run in server/test:hub.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const {randomUUID:id}=require('node:crypto');
const path=require('node:path');

async function bundle() {
  const compiled=await build({absWorkingDir:path.resolve(__dirname,'..'),outdir:'out',bundle:true,
    write:false,jsx:'automatic',define:{'import.meta.env':'{}'},stdin:{resolveDir:path.resolve(__dirname,'..'),loader:'jsx',contents:`
      import {createRoot} from 'react-dom/client';
      import HubTrial from './src/pages/logistics/hub/HubTrial.jsx';
      createRoot(document.getElementById('root')).render(<HubTrial/>);
    `},plugins:[{name:'fixture',setup(b){
      b.onResolve({filter:/api\/axios$|context\/AuthContext$|^react-i18next$/},args=>({path:args.path,namespace:'mock'}));
      b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:args.path==='react-i18next'?
        'export const useTranslation=()=>({i18n:{language:document.documentElement.lang},t:key=>key})':
        args.path.endsWith('AuthContext')?'export const useAuth=()=>({user:{id:"trial",country:"HT"}})':
        'export default {get:path=>window.read(path),post:(path,body)=>window.send(path,body)};'}));
    }}]});
  const js=compiled.outputFiles.find(x=>x.path.endsWith('.js')).text;
  const css=compiled.outputFiles.find(x=>x.path.endsWith('.css')).text;
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?
    {executablePath:process.env.CHROME_PATH}:{channel:'chrome'})});
  return {js,css,browser};
}

test('Hub screens fit mobile, require exact HTG terms, and print a slip without the PIN',async()=>{
  const {js,css,browser}=await bundle();
  try {
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(6000);
    const site=id(),station=id(),offer=id(),order=id(),ticket=id();
    let orders=[],commands=[];
    await page.exposeFunction('read',async url=>({data:{data:url==='/logistics/hub'?
      [{id:site,business_name:'Savon',warehouse:'Cap-Haïtien'}]:
      {shopper:true,balance:'500000',stations:[{id:station,name:'Cap-Haïtien'}],ledger:[],
       listings:[{offer_id:offer,name:'Savon',available:'100',lot:'SOAP1',unit_minor:'500'}],orders}}}));
    await page.exposeFunction('send',async(path,body)=>{
      commands.push({path,body});
      orders=[{id:order,mine:true,state:body.kind==='order'?'reserved':'funded',name:'Savon',
        station:'Cap-Haïtien',units:10,gross_minor:'5000'}];
      return {data:{data:{id:order,ticket:body.kind==='pay'?ticket:undefined}}};
    });
    await page.route('https://hub.test/**',r=>r.fulfill({contentType:'text/html',
      body:'<!doctype html><meta name="viewport" content="width=device-width"><div id="root"></div>'}));
    for(const [locale,width] of [['ht',320],['ar',360],['fr',390],['es',412],['en',1024]]) {
      await page.setViewportSize({width,height:720});
      await page.goto('https://hub.test/'+locale);
      await page.evaluate(lang=>{document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';},locale);
      await page.addStyleTag({content:css});
      await page.addScriptTag({content:js});
      await page.locator('input[name=units]').waitFor();
      await page.locator('input[name=units]').fill('10');
      await page.locator('select[name=station]').selectOption(station);
      assert.ok((await page.locator('.hub-command').textContent()).includes('HTG 50.00'));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),locale);
    }
    await page.locator('.hub-command button').click();
    await page.getByRole('button',{name:'Orders',exact:true}).click();
    const pin=page.locator('input[name=pin]');
    await pin.fill('123');
    assert.equal(await pin.evaluate(el=>el.validity.valid),false);
    await page.getByRole('button',{name:'Pay with test balance'}).click();
    assert.equal(commands.length,1);
    await pin.press("End");
    await pin.pressSequentially("456");
    assert.equal(await pin.evaluate(el=>el.validity.valid),true);
    await page.getByRole('button',{name:'Pay with test balance'}).click();
    await page.locator('.hub-slip').waitFor();
    assert.deepEqual(commands[0].body.input,{units:'10',offerId:offer,acceptedMinor:'5000',stationId:station,assisted:false});
    assert.equal(commands[1].path,'/logistics/hub/'+site+'/commands');
    assert.equal(commands[1].body.input.currency,'HTG');
    assert.equal(commands[1].body.input.acceptedMinor,'5000');
    assert.ok((await page.locator('.hub-slip').textContent()).includes(ticket));
    assert.ok(!(await page.locator('.hub-slip').textContent()).includes('123456'));
    await page.emulateMedia({media:'print'});
    assert.equal(await page.locator('.hub-slip bdi').isVisible(),true);
    assert.equal(await page.locator('.hub-heading').isVisible(),false);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('Hub screens run one sale from rental to collection using the HTTP adapter and PostgreSQL',async t=>{
  process.env.NODE_ENV='test';
  const {fixture,prepareDock,bookCarrier}=require('../../server/staging/hub/fixture.cjs');
  const {session}=require('../../server/staging/hub/browserFixture.cjs');
  const f=await fixture();
  t.after(()=>f.pool.end());
  const {js,css,browser}=await bundle();
  t.after(()=>browser.close());
  const page=await browser.newPage({timezoneId:'UTC',viewport:{width:390,height:830}});
  const errors=[];
  page.setDefaultTimeout(9000);
  page.on('pageerror',e=>errors.push(e.message));
  let api,response,read;
  const call=async(path,body)=>{
    try {
      const r=await api(path,body);
      if(body)response=r.data.data;
      else read=r.data.data;
      return r;
    }catch(e){errors.push(e.message);throw e;}
  };
  await page.exposeFunction('read',call);
  await page.exposeFunction('send',call);
  await page.route('https://hub.test/**',route=>route.fulfill({contentType:'text/html',
    body:'<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><div id="root"></div></html>'}));
  const button=label=>page.getByRole('button',{name:label,exact:true}).first();
  async function enter(role,tab) {
    api=session(f,role);
    await page.goto('https://hub.test/');
    await page.addStyleTag({content:css});
    await page.addScriptTag({content:js});
    await button(tab).click();
    assert.deepEqual(errors,[]);
  }
  async function submit(label,values={},index=0) {
    const form=page.locator('form').filter({has:page.getByRole('button',{name:label,exact:true})}).nth(index);
    const handle=await form.elementHandle();
    for(const [key,value] of Object.entries(values)){
      const control=form.locator('[name="'+key+'"]');
      if(await control.evaluate(el=>el.tagName==='SELECT'))await control.selectOption(value||{index:1});
      else await control.fill(value);
    }
    assert.equal(await form.evaluate(el=>el.checkValidity()),true,label);
    response=null;
    await form.locator('button').click();
    await page.waitForFunction(el=>!el.isConnected||document.querySelector('[role=alert]'),handle);
    assert.deepEqual(errors,[],label);
    assert.ok(response,label);
    await page.locator('.hub-heading + fieldset').waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label);
    return response;
  }
  const local=ms=>new Date(ms).toISOString().slice(0,16);
  const startTime=local(Date.now());
  await enter('owner','Rentals');
  await submit('Hold slot',{start:startTime});
  await submit('Hold slot',{start:startTime},1);
  await enter('operator','Rentals');
  for(let i=0;i<2;i++){
    await submit('Confirm and bill');
    await submit('Start use');
  }
  const {day,start}=await prepareDock(f);
  await button('Receiving').click();
  await submit('Announce delivery',{reference:'SUPPLY',input:f.input,units:'100'});
  await enter('owner','Receiving');
  const window=await submit('Request delivery window',{start:local(start),end:local(start+3600000)});
  await enter('operator','Receiving');
  await submit('Invite carrier',{carrier:f.carrier});
  await bookCarrier(f,day,window.id);
  await enter('operator','Receiving');
  await submit('Record arrival');
  await submit('Receive pallet',{pallet:null,lpn:'PAL1',reference:'DELIVERY',bin:f.bins.IN,input:f.input,units:'100'});
  await submit('Confirm exact receipt');
  await submit('Move into stock',{bin:f.bins.S});
  await enter('owner','Production');
  await submit('Create recipe',{product:f.output,outputUnits:'100',['sku-'+f.input]:'100'});
  await enter('operator','Production');
  await submit('Approve recipe');
  await enter('owner','Production');
  await submit('Plan batch',{workstation:null,[f.input]:null,materials:'20',job:f.job,labor:'10'});
  await enter('operator','Production');
  await submit('Consume materials');
  await submit('Record finished lot',{lot:'SOAP1',bin:f.bins.QA});
  assert.equal(await button('Record inspection').count(),0);
  await enter('qa','Production');
  await submit('Record inspection',{weight:'yes',seal:'yes'});
  await submit('Release approved stock',{bin:f.bins.S});
  await enter('owner','Production');
  await submit('Publish at Station shop',{price:'5'});
  await enter('buyer','Station shop');
  await submit('Request order',{station:f.station,units:'10'});
  await enter('operator','Orders');
  await submit('Reserve stock');
  await enter('buyer','Orders');
  const pin='354687';
  await submit('Pay with test balance',{pin});
  const ticket=await page.locator('.hub-slip bdi').innerText();
  await enter('operator','Orders');
  await submit('Pick',{bin:read.orders[0].path,lpn:read.stock.find(r=>r.sku_id===f.output).lpn,
    barcode:'0009',units:'10',lot:'SOAP1'});
  const packageCode='BOX1',lane='Z|A|R|1|OUT';
  await submit('Pack',{packageCode});
  await submit('Stage',{packageCode,lane});
  await submit('Dispatch',{packageCode,lane});
  await enter('clerk','Orders');
  await submit('Receive at Station',{packageCode,shelf:'A1'});
  await enter('buyer','Station shop');
  await page.getByRole('button',{name:/Ready for pickup.*Cap-Haïtien/}).click();
  await page.getByText('Order history',{exact:true}).click();
  assert.match(await page.locator('ol li').last().innerText(),/Ready for pickup/);
  await enter('clerk','Orders');
  await submit('Verify and hand over',{packageCode,ticket,pin});
  await enter('owner','Statement');
  assert.equal(read.listings[0].available,'90');
  assert.equal(await page.getByText('Transfers reconciled · 5').count(),1);
  assert.match(await page.locator('.hub-trial dl').innerText(),/HTG 47\.50/);
  assert.match(await page.locator('.hub-trial dl').innerText(),/HTG 39\.50/);
  assert.deepEqual(errors,[]);
});

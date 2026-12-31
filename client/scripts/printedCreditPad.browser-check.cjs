'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {chromium}=require('playwright-core');
const {createQueue,createPad,createLocalServer}=require('../../server/scripts/printed-credit-pad-gui.cjs');
test('dedicated graphical pad masks PIN, confirms exact amount, automatically reconciles signed reservation on reconnect',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gui-pad-browser-'));fs.chmodSync(dir,0o700);
 const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519'),terminal='fixture-pad';
 const sale={id:'11111111-1111-4111-8111-111111111111',editionId:'22222222-2222-4222-8222-222222222222',merchant:'Synthetic merchant',amountMinor:1250,currencyCode:'HTG',state:'confirm',reserveAvailable:true,last4:'1234',terminal};
 let state=sale,online=true,approvals=0,captures=0;const calls=[];
 const queue=createQueue(dir);
 const pad=createPad({terminal,queue,verifyKey:publicKey,call:async(action,input)=>{
  calls.push({action,input});
  if(!online)throw Object.assign(Error(),{code:'offline'});
  if(action==='readiness')return {paired:true,currencyCode:'HTG',reservationConfigured:true};
  if(action==='review')return state;
  if(action==='reserve'){
   approvals++;assert.equal(input.pin,'654321');assert.equal(input.amountMinor,1250);
   const p={iss:'oxsteed-credit',purpose:'reserved-checkout-v1',sale:sale.id,ref:sale.editionId,terminal,merchant:sale.merchant,amount:sale.amountMinor,currency:sale.currencyCode,exp:new Date(Date.now()+300000).toISOString()};
   const payload=Buffer.from(JSON.stringify(p)).toString('base64url');
   state={...sale,state:'reserved',ticket:payload+'.'+crypto.sign(null,Buffer.from(payload),privateKey).toString('base64url')};online=false;return state;
  }
  if(action==='capture'){captures++;assert.equal(input.pin,undefined);state={...sale,state:'paid',transactionId:'synthetic-journal',paidAt:new Date().toISOString()};return state;}
  throw Error('Unexpected action');
 }});
 const local=createLocalServer({pad,port:0}),origin=await local.listen();let browser;
 try{
  browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),headless:true});
  const page=await browser.newPage({viewport:{width:320,height:720}});page.setDefaultTimeout(10000);
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  await page.goto(origin);
  await page.getByText('Private device setup',{exact:true}).click();
  await page.getByLabel('Enter test code 102938 (not your PIN)').fill('102938');
  await page.getByRole('button',{name:'Check input'}).click();
  await page.getByText('Test input matched.').waitFor();assert.equal(await page.locator('#test-code').inputValue(),'');
  await page.getByRole('button',{name:'Check connection and private queue'}).click();
  await page.getByText(/Current pairing and merchant verified/).waitFor();
  assert.deepEqual(calls.map(c=>c.action),['readiness']);
  assert.equal(queue.list().length,0);
  await page.getByText('Private device setup',{exact:true}).click();
  await page.getByLabel('Scan or type the sale reference').fill(sale.id);await page.getByRole('button',{name:'Review sale'}).click();
  await page.getByText('Synthetic merchant',{exact:true}).waitFor();
  assert.equal(await page.locator('#amount').textContent(),'HTG 12.50');
  assert.equal(await page.getByRole('button',{name:'Authorize selected payment'}).isDisabled(),true);
  await page.getByRole('radio',{name:'Reserve funds now (automatically collect when connected)'}).check();
  for(const digit of '654321')await page.getByRole('button',{name:digit,exact:true}).click();
  assert.equal(await page.locator('#pin').getAttribute('type'),'password');
  assert.equal(await page.locator('#pin').inputValue(),'••••••');
  assert.equal(await page.getByRole('button',{name:'Authorize selected payment'}).isDisabled(),true);
  await page.getByRole('checkbox',{name:'I confirm the merchant and exact amount above.'}).check();
  await page.getByRole('button',{name:'Authorize selected payment'}).click();
  await page.getByText(/Funds reserved only/).waitFor();
  assert.equal(approvals,1);assert.equal(captures,0);
  assert.equal(await page.getByText('Payment confirmed online.',{exact:true}).count(),0);
  assert.equal(await page.locator('#pin').inputValue(),'');
  const persisted=fs.readFileSync(path.join(dir,sale.id+'.json'),'utf8');assert.ok(!persisted.includes('654321'));
  assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0]);
  online=true;await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await page.getByText('Payment confirmed online.',{exact:true}).waitFor();
  assert.equal(captures,1);assert.equal(queue.list().length,0);
  await page.getByRole('button',{name:'Finish / next customer'}).click();
  await page.getByLabel('Scan or type the sale reference').waitFor();
  assert.equal(await page.locator('#merchant').textContent(),'');assert.equal(await page.locator('#pin').inputValue(),'');assert.equal(await page.locator('#reference').inputValue(),'');
  // The ledger may post a return outside the cashier's printed receipt flow.
  state={...state,state:'partially_refunded',reconciliationRequired:false,totalRefundMinor:300,
   externalRefundMinor:300,merchantNetMinor:950,refundId:null};
  await page.locator('#reference').fill(sale.id);
  await page.getByRole('button',{name:'Review sale'}).click();
  await page.getByText(/Partial refund.*3\.00/).waitFor();
  assert.equal(await page.locator('#actions').isVisible(),false);
  state={...state,state:'refunded',totalRefundMinor:1250,externalRefundMinor:1250,merchantNetMinor:0};
  await page.getByRole('button',{name:'Check status'}).click();
  await page.getByText('Payment refunded.',{exact:true}).waitFor();
  assert.equal(captures,1);assert.equal(approvals,1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
 }finally{await browser?.close();await local.close();fs.rmSync(dir,{recursive:true,force:true});}
});

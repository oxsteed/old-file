const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test('web booking scopes draft to account and provider, restores review but not consent, replays request and ignores older poll', { timeout: 60000 }, async () => {
  const mocks = {
    '../../hooks/useAuth': 'export const useAuth=()=>({user:window.account})',
    'react-i18next': 'export const useTranslation=()=>({t:key=>key,i18n:{language:"en"}})',
    './BookingCalendar': `import React from 'react';
      export default function Calendar({helperId,onSelectSlot}){return <button onClick={()=>onSelectSlot({
        serviceName:'Test service',serviceLocation:'Site for '+helperId,description:'Fixture notes',
        requestedDate:'2099-12-12',requestedStartTime:'10:00',requestedEndTime:'11:00',
        availabilityMode:'scheduled'
      })}>Select slot</button>}`,
    './BookingMoneyBreakdown': 'export default function Amount(){return null;}',
    './BookingRequestCard': 'import React from "react";export default function Card({booking}){return <div id="status">{booking.status}</div>}',
    '../../api/axios': `export default {get: async path=>path.startsWith('/household/') ? {data:{delegations:[]}} : new Promise(resolve=>window.polls.push(resolve))};`,
    '../../api/bookings': `export async function createBookingRequest(body){window.requests.push(body);if(window.fail)throw Error('Fixture lost response');return {id:'booking-1',status:'pending'};};export const fetchBookingPrefillForJob=()=>{};`,
  };
  const bundle = await build({
    stdin:{resolveDir:root, loader:'jsx', contents:`
      import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';
      import BookingFlow from './src/components/booking/BookingFlow';
      function Fixture(){const [,render]=useState(0);window.refresh=(account,provider)=>{window.account={id:account};window.provider=provider;render(v=>v+1)};return <BookingFlow helperId={window.provider} />};
      createRoot(document.getElementById('root')).render(<MemoryRouter><Fixture/></MemoryRouter>);`},
    bundle:true, write:false, outfile:'booking.js', jsx:'automatic', define:{'import.meta.env':'{}'},
    plugins:[{name:'booking-fixture', setup(p){p.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}],
  });
  // localhost is a trustworthy origin for Web Crypto; Playwright serves
  // synthetic fixture resources with no external network or account.
  const browser = await chromium.launch({headless:true,channel:'chrome'});
  try {
    const page=await browser.newPage();page.setDefaultTimeout(7000);
    await page.route('http://localhost:9413/**',route=>{
      if(new URL(route.request().url()).pathname==='/booking.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text});
      return route.fulfill({contentType:'text/html',body:`<html><body><div id="root"></div><script>window.account={id:"A"};window.provider="H1";window.requests=[];window.polls=[];window.fail=true;</script><script src="/booking.js"></script></body></html>`});
    });
    await page.goto('http://localhost:9413');
    const pick=page.getByRole('button',{name:'Select slot'});
    const agree=page.getByLabel('booking.agreeToTerms');
    const recipient=page.getByLabel('booking.recipientName',{exact:true});
    const submit=page.locator('.booking-confirmation button').last();
    await pick.click();
    await page.getByLabel('booking.bookForSomeoneElse',{exact:true}).check();
    await recipient.fill('Fixture recipient');
    await page.getByLabel('booking.siteContactName',{exact:true}).fill('Fixture contact');
    await page.getByLabel('booking.customDeadline',{exact:true}).fill('48');
    await agree.check();
    await submit.click();
    await page.getByText('Fixture lost response').waitFor();
    const first=await page.evaluate(()=>window.requests[0]);
    assert.ok(first.clientRequestId);
    await page.reload();
    await agree.waitFor();
    assert.equal(await agree.isChecked(),false);
    assert.equal(await recipient.inputValue(),'Fixture recipient');
    assert.equal(await page.getByLabel('booking.siteContactName',{exact:true}).inputValue(),'Fixture contact');
    assert.equal(await page.getByLabel('booking.customDeadline',{exact:true}).inputValue(),'48');
    await page.evaluate(()=>window.refresh('B','H1'));
    await pick.waitFor();
    assert.equal(await agree.count(),0,'different customer starts in calendar');
    await page.evaluate(()=>window.refresh('A','H2'));
    await pick.waitFor();
    assert.equal(await agree.count(),0,'different provider starts in calendar');
    await page.evaluate(()=>window.refresh('A','H1'));
    await agree.waitFor();
    assert.equal(await agree.isChecked(),false);
    await agree.check();
    await page.evaluate(()=>window.fail=false);
    await submit.click();
    await page.locator('#status').waitFor();
    const second=await page.evaluate(()=>window.requests[0]);
    assert.equal(second.clientRequestId,first.clientRequestId);
    assert.equal(second.serviceLocation,first.serviceLocation);
    assert.equal(second.recipientName,first.recipientName);
    assert.equal(second.confirmationHours,48);
    await page.evaluate(()=>{document.dispatchEvent(new Event('visibilitychange'));document.dispatchEvent(new Event('visibilitychange'))});
    await page.waitForFunction(()=>window.polls.length>=2);
    await page.evaluate(()=>window.polls.at(-1)({data:{success:true,data:{id:'booking-1',status:'accepted'}}}));
    await page.waitForFunction(()=>document.getElementById('status')?.textContent==='accepted');
    await page.evaluate(()=>window.polls[0]({data:{success:true,data:{id:'booking-1',status:'pending'}}}));
    assert.equal(await page.locator('#status').innerText(),'accepted');
  } finally { await browser.close(); }
});

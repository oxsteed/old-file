const {before,after,test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright-core');
const {build}=require('esbuild');
let browser,files;
before(async()=>{
 files=(await build({
   entryPoints:[path.join(__dirname,'printedCreditMounted.fixture.jsx')],bundle:true,write:false,outdir:'unused',
   jsx:'automatic',loader:{'.js':'jsx'},define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},
   mainFields:['browser','main','module'],logLevel:'silent',
   plugins:[{name:'synthetic transport',setup(b){
     b.onResolve({filter:/^(react-i18next|.*\/(useAuth|axios|oxsteedCredit|PrintedCreditAssisted)(\.jsx?|\.tsx?)?)$/},a=>({path:path.basename(a.path).split('.')[0],namespace:'fixture'}));
     b.onLoad({filter:/.*/,namespace:'fixture'},({path:id})=>({loader:'jsx',contents:{
       'react-i18next':'export const useTranslation=()=>({i18n:{language:window.fixture.lang}});',
       useAuth:'export const useAuth=()=>({user:{id:window.fixture.actor}});',
       axios:'export default new Proxy({}, {get:(_,key)=>window.api[key]});',
       oxsteedCredit:'export async function openOxsteedCreditDispute(){}',
       PrintedCreditAssisted:'export default function PrintedCreditAssisted(){return null;}',
     }[id]}));
   }}],
 })).outputFiles;
 browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),headless:true});
});
after(()=>browser?.close());
async function open(t,params){
 const page=await browser.newPage({viewport:{width:375,height:667}});
 t.after(()=>page.close());page.setDefaultTimeout(12000);
 const url='https://fixture.invalid/qr-payments?'+new URLSearchParams(params);
 await page.route('**/*',r=>r.request().isNavigationRequest()&&r.request().url()===url?r.fulfill({
   contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><style>*{box-sizing:border-box}body{margin:8px}</style>',
 }):r.abort());
 await page.goto(url);
 await page.addStyleTag({content:files.find(f=>f.path.endsWith('.css')).text});
 await page.addScriptTag({content:files.find(f=>f.path.endsWith('.js')).text});
 await page.locator('.pc>button').click();
 const copy=await page.evaluate(()=>fixture.copy);
 return {page,copy};
}
for(const lang of ['en','fr','ht','es','ar']){
 test('mounted '+lang+' mobile scan, private approval, and print card QR',async t=>{
   const {page,copy}=await open(t,{lang,actor:'cashier',initial:'merchant'});
   await page.evaluate(()=>fixture.configureCamera('fallback'));
   if(lang==='ht')await page.evaluate(()=>Object.defineProperty(crypto,'randomUUID',{configurable:true,value:undefined}));
   await page.locator('input[name=price]').fill('150.25');
   await page.getByRole('button',{name:copy.scan,exact:true}).click();
   await page.getByRole('button',{name:copy.match,exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>fixture.streamStops),1);
   assert.equal(await page.locator('input[name=pin]').count(),0);
   const scanned=await page.evaluate(()=>fixture.calls.filter(c=>c.path.endsWith('/scan')));
   assert.equal(scanned.length,1);assert.equal(scanned[0].body.amountMinor,15025);
   assert.equal(scanned[0].body.currencyCode,'HTG');assert.equal(scanned[0].body.token,await page.evaluate(()=>fixture.token));
   const saved=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('credit-print:cashier')));
   assert.deepEqual(Object.keys(saved).sort(),['amountMinor','currencyCode','id','terminal']);
   await page.getByRole('button',{name:copy.match,exact:true}).click();
   await page.getByText(copy.confirm,{exact:true}).waitFor();
   assert.equal(await page.locator('input[name=pin]').count(),0);
   assert.equal(await page.evaluate(()=>fixture.calls.some(c=>c.path.endsWith('/approve'))),false);
   const customer=await open(t,{lang,actor:'holder',initial:'sales'});
   const pin=customer.page.locator('input[name=pin]');await pin.fill('123456');
   assert.equal(await pin.getAttribute('type'),'password');
   await customer.page.getByRole('button',{name:new RegExp('^'+customer.copy.pay.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'))}).click();
   await customer.page.getByText(customer.copy.paid,{exact:true}).waitFor();
   const paid=await customer.page.evaluate(()=>fixture.calls.find(c=>c.path.endsWith('/approve')).body);
   assert.equal(paid.pin,'123456');assert.equal(paid.amountMinor,15025);
   assert.equal(await customer.page.locator('input[name=pin]').count(),0);

   const holder=await open(t,{lang,actor:'holder',initial:'holder',ready:'1'});
   await holder.page.locator('input[name=currentPassword]').fill('synthetic-secret');
   await holder.page.getByRole('button',{name:holder.copy.print,exact:true}).click();
   const sheet=holder.page.locator('.pc-sheet');await sheet.waitFor();
   const print=holder.page.getByRole('button',{name:holder.copy.print,exact:true});
   await holder.page.waitForFunction(()=>!document.querySelector('.pc-sheet')?.parentElement.querySelector('button:disabled'));
   await print.click();
   assert.equal(await holder.page.evaluate(()=>fixture.printed),1);
   const decoded=await sheet.locator('.pc-code canvas').evaluate(async canvas=>{
     const copy=document.createElement('canvas');copy.width=220;copy.height=220;const context=copy.getContext('2d');
     context.imageSmoothingEnabled=false;context.drawImage(canvas,0,0,220,220);
     return fixture.decodeLocalFrame(copy);
   });
   assert.equal(decoded,await holder.page.evaluate(()=>fixture.token));
   await holder.page.emulateMedia({media:'print'});
   const size=await sheet.evaluate(el=>{const r=el.getBoundingClientRect();return {w:r.width,h:r.height};});
   assert.ok(Math.abs(size.w-172*96/25.4)<3&&Math.abs(size.h-108*96/25.4)<4,JSON.stringify(size));
   assert.equal(await holder.page.getByText('12345678',{exact:true}).isVisible(),false);
   assert.equal(await holder.page.locator('.pc-code canvas').isVisible(),true,JSON.stringify(await holder.page.locator('.pc-code canvas').evaluate(el=>{const arr=[];for(let n=el;n&&n!==document.body;n=n.parentElement){const s=getComputedStyle(n),r=n.getBoundingClientRect();arr.push({tag:n.tagName,cls:n.className,display:s.display,visibility:s.visibility,w:r.width,h:r.height,style:n.getAttribute('style'),columns:s.gridTemplateColumns,rows:s.gridTemplateRows,content:s.contentVisibility,position:s.position,contain:s.contain});}return arr;})));
   await holder.page.emulateMedia({media:'screen'});
   assert.equal(await sheet.evaluate(el=>el.getBoundingClientRect().width<=innerWidth),true);
 });
}
test('camera denial and local image fallback decode real QR; malformed codes never submit',async t=>{
 const {page,copy}=await open(t,{lang:'en',actor:'cashier'});
 await page.locator('input[name=price]').fill('20');
 await page.evaluate(()=>fixture.configureCamera('deny'));
 await page.getByRole('button',{name:copy.scan,exact:true}).click();
 await page.getByText(copy.cameraUnavailable,{exact:true}).waitFor();
 await page.locator('input[name=reader]').fill('https://unrelated.example.invalid');
 await page.getByRole('button',{name:copy.reader,exact:true}).click();
 await page.getByText(copy.scanInvalid,{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>fixture.calls.some(c=>c.path.endsWith('/scan'))),false);
 const qr=Buffer.from(await page.evaluate(()=>fixture.qrBytes));
 await page.locator('input[type=file]').setInputFiles({name:'local-qr.png',mimeType:'image/png',buffer:qr});
 await page.getByRole('button',{name:copy.match,exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>fixture.calls.filter(c=>c.path.endsWith('/scan')).length),1);
 assert.equal(await page.locator('input[type=file]').count(),0);
});
test('late private print response after close never resurfaces; issuance retry keeps opaque ID and refreshes first',async t=>{
 const {page,copy}=await open(t,{lang:'en',actor:'holder',initial:'holder',ready:'1'});
 await page.evaluate(()=>fixture.hold=true);
 await page.getByRole('button',{name:copy.print,exact:true}).click();
 await page.waitForFunction(()=>fixture.release);
 await page.locator('.pc>button').click();
 await page.locator('.pc>button').click();
 await page.evaluate(()=>fixture.release());
 await page.waitForFunction(()=>document.querySelector('.pc').getAttribute('aria-busy')==='false');
 assert.equal(await page.locator('.pc-sheet').count(),0);
 assert.equal(await page.getByText('12345678',{exact:true}).count(),0);
 const issue=await open(t,{lang:'en',actor:'holder',initial:'holder'});
 await issue.page.locator('select[name=stationId]').selectOption({label:'Synthetic Station'});
 await issue.page.getByText(issue.copy.verifiedName,{exact:true}).waitFor();
 assert.equal(await issue.page.locator('input[name=firstName]').count(),0);
 const png=Buffer.from(await issue.page.evaluate(()=>Uint8Array.from(atob(fixture.photo.split(',')[1]),x=>x.charCodeAt(0)).reduce((a,b)=>{a.push(b);return a},[])));
 await issue.page.locator('input[name=photo]').setInputFiles({name:'portrait.png',mimeType:'image/png',buffer:png});
 await issue.page.locator('input[name=consent]').check();
 await issue.page.locator('input[name=currentPassword]').fill('synthetic-secret');
 await issue.page.evaluate(()=>{fixture.failRequest=true;});
 await issue.page.getByRole('button',{name:issue.copy.apply,exact:true}).click();
 await issue.page.getByText(issue.copy.issueUnknown,{exact:true}).waitFor();
 await issue.page.waitForFunction(()=>document.querySelector('.pc').getAttribute('aria-busy')==='false');
 assert.equal(await issue.page.locator('input[name=currentPassword]').inputValue(),'');
 const first=await issue.page.evaluate(()=>fixture.calls.findIndex(c=>c.path.endsWith('/request')));
 assert.equal(await issue.page.evaluate(i=>fixture.calls.slice(i+1).some(c=>c.method==='get'),first),true);
 await issue.page.evaluate(()=>{fixture.commitRequest=true;});
 await issue.page.locator('input[name=currentPassword]').fill('synthetic-secret');
 await issue.page.getByRole('button',{name:issue.copy.apply,exact:true}).click();
 await issue.page.getByText(issue.copy.review,{exact:false}).waitFor();
 assert.equal(await issue.page.locator('input[name=photo]').count(),0);
 assert.equal(await issue.page.evaluate(()=>{const r=fixture.calls.filter(c=>c.path.endsWith('/request'));return r.length===2&&r[0].body.id===r[1].body.id;}),true);
 assert.equal(await issue.page.evaluate(()=>[...Object.keys(sessionStorage)].some(k=>k.includes(':issue:'))),false);
});

test('native decoder fast path and cancel before camera permission resolves stop each stream',async t=>{
 const native=await open(t,{lang:'en',actor:'cashier'});
 await native.page.evaluate(()=>fixture.configureCamera('native'));
 await native.page.locator('input[name=price]').fill('12');
 await native.page.getByRole('button',{name:native.copy.scan,exact:true}).click();
 await native.page.getByRole('button',{name:native.copy.match,exact:true}).waitFor();
 assert.equal(await native.page.evaluate(()=>fixture.streamStops),1);
 const cancel=await open(t,{lang:'en',actor:'cashier'});
 await cancel.page.evaluate(()=>fixture.configureCamera('deferred'));
 await cancel.page.locator('input[name=price]').fill('12');
 await cancel.page.getByRole('button',{name:cancel.copy.scan,exact:true}).click();
 await cancel.page.waitForFunction(()=>fixture.releaseCamera);
 await cancel.page.locator('.pc-scanner').getByRole('button',{name:cancel.copy.cancel,exact:true}).click();
 await cancel.page.evaluate(()=>fixture.releaseCamera());
 await cancel.page.waitForFunction(()=>fixture.cameraTrack?.readyState==='ended');
 assert.equal(await cancel.page.evaluate(()=>fixture.streamStops),1);
 assert.equal(await cancel.page.evaluate(()=>fixture.calls.some(c=>c.path.endsWith('/scan'))),false);
});

test('receipt and shift summary distinguish canonical external refunds from platform dispute credit',async t=>{
 const {page,copy}=await open(t,{lang:'fr',actor:'cashier',initial:'sales',scenario:'adjustments'});
 const partial=page.locator('.pc-receipt').filter({hasText:'fixture-partial'});
 const full=page.locator('.pc-receipt').filter({hasText:'fixture-full'});
 const invalid=page.locator('.pc-receipt').filter({hasText:'fixture-invalid'});
 await partial.waitFor();
 assert.ok((await partial.innerText()).includes(copy.partially_refunded));
 assert.ok((await partial.innerText()).includes(copy.externalRefunds));
 assert.ok((await partial.innerText()).includes(copy.platformDisputeCredit));
 assert.ok((await partial.innerText()).includes(copy.merchantNet));
 assert.ok((await partial.innerText()).includes(copy.dispute_resolved_customer));
 assert.ok((await full.innerText()).includes(copy.dispute_resolved_merchant));
 assert.equal(await partial.locator('summary').count(),0);
 assert.equal(await full.locator('summary').count(),0);
 assert.equal(await invalid.locator('summary').count(),0);
 assert.ok((await invalid.getByRole('alert').innerText()).includes(copy.reconciliationWarning));
 assert.equal(await invalid.locator('.pc-adjustments').count(),0);
 await page.locator('summary').filter({hasText:copy.closeout}).click();
 await page.locator('input[name=from]').fill('2026-12-01T08:00');
 await page.locator('input[name=to]').fill('2026-12-02T08:00');
 await page.locator('form').filter({has:page.locator('input[name=from]')}).getByRole('button',{name:copy.closeout}).click();
 await page.getByText(new RegExp(copy.closeoutReconciliation)).waitFor();
 const totals=page.locator('details').filter({has:page.locator('input[name=from]')}).locator('article');
 assert.ok((await totals.innerText()).includes(copy.externalRefunds));
 assert.ok((await totals.innerText()).includes(copy.platformDisputeCredit));
});
test('unknown committed scan retains the original sale draft through status outage and refresh',async t=>{
 const {page,copy}=await open(t,{lang:'en',actor:'cashier',initial:'merchant'});
 await page.locator('input[name=price]').fill('15');
 await page.evaluate(()=>fixture.failScan=true);
 await page.locator('input[name=reader]').fill(await page.evaluate(()=>fixture.token));
 await page.getByRole('button',{name:copy.reader,exact:true}).click();
 await page.getByText(copy.unknown,{exact:true}).waitFor();
 await page.getByText(copy.offline,{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:copy.cancel,exact:true}).isDisabled(),true);
 const first=await page.evaluate(()=>fixture.calls.find(c=>c.path.endsWith('/scan')).body.id);
 await page.evaluate(()=>{fixture.failRead=false;fixture.failScan=false;});
 await page.getByRole('button',{name:copy.refresh,exact:true}).click();
 await page.locator('input[name=reader]').fill(await page.evaluate(()=>fixture.token));
 await page.getByRole('button',{name:copy.reader,exact:true}).click();
 await page.getByRole('button',{name:copy.match,exact:true}).waitFor();
 const scans=await page.evaluate(()=>fixture.calls.filter(c=>c.path.endsWith('/scan')).map(c=>c.body.id));
 assert.deepEqual(scans,[first,first]);
});

test('mounted printer calibration uses a clearly noncredential QR, exact physical scale, and only local reader/image paths',async t=>{
 const {page,copy}=await open(t,{lang:'en',actor:'cashier',initial:'merchant'});
 await page.getByText('Printer and scanner calibration',{exact:true}).click();
 const sheet=page.locator('.pc-calibration-sheet'),canvas=sheet.locator('canvas');
 await canvas.waitFor();assert.equal(await page.locator('input[name=price]').count(),0);await page.getByRole('button',{name:'Print test sheet'}).waitFor();
 await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Print test sheet')?.disabled);
 const testMarker=await canvas.evaluate(el=>fixture.decodeLocalFrame(el));
 assert.match(testMarker,/^OXSTEED-CALIBRATION-NOT-CREDIT-/);assert.equal(testMarker.includes('.'),false);
 await page.getByLabel('Test keyboard-style QR reader').fill('unrelated string');
 await page.getByRole('button',{name:'Check test code'}).click();await page.getByText('Test QR did not match.',{exact:false}).waitFor();
 const png=Buffer.from(await canvas.evaluate(el=>el.toDataURL('image/png').split(',')[1]),'base64');
 await sheet.locator('..').locator('input[type=file]').setInputFiles({name:'test-print.png',mimeType:'image/png',buffer:png});
 await page.getByText('Test QR read correctly.',{exact:false}).waitFor();
 await sheet.evaluate(el=>el.classList.add('pc-print'));await page.emulateMedia({media:'print'});
 const dims=await sheet.evaluate(el=>({qr:el.querySelector('canvas').getBoundingClientRect().width,ruler:el.querySelector('.pc-calibration-ruler').getBoundingClientRect().width}));
 assert.ok(Math.abs(dims.qr-44.72*96/25.4)<2,JSON.stringify(dims));assert.ok(Math.abs(dims.ruler-50*96/25.4)<2,JSON.stringify(dims));
 await page.emulateMedia({media:'screen'});await sheet.evaluate(el=>el.classList.remove('pc-print'));
 await page.getByRole('button',{name:'Print test sheet'}).click();
 assert.equal(await page.evaluate(()=>fixture.printed),1);
 assert.equal(await page.evaluate(()=>fixture.calls.filter(c=>c.path.endsWith('/scan')).length),0);
 await page.getByText('Printer and scanner calibration',{exact:true}).click();await sheet.waitFor({state:'detached'});
 await page.locator('input[name=price]').fill('20');await page.locator('input[name=reader]').fill(testMarker);
 await page.getByRole('button',{name:copy.reader,exact:true}).click();
 await page.getByText(copy.scanInvalid,{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>fixture.calls.filter(c=>c.path.endsWith('/scan')).length),0);
});

// Actual production build routes; all transport is local/synthetic. The V2
// screenshots, not the legacy prototype, define the role and layout checks.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');
const {startPwaFixture}=require('./pwa-fixture-server.cjs');
const artifacts=process.env.OXSTEED_TEST_ARTIFACTS_DIR||path.join(__dirname,'../../..','v2-qa-artifacts');
const A='30000000-0000-4000-8000-000000000003',B='30000000-0000-4000-8000-000000000008';
const REGULAR='30000000-0000-4000-8000-000000000010',SECOND='30000000-0000-4000-8000-000000000011',GUEST='30000000-0000-4000-8000-000000000012';
const regularBase='/api/messages/conversations/',guestBase='/api/messages/guest-inquiries/';
const toolIds=['draft-price-list','quote','parts-list','request-payment','agreement','proof-of-payment','propose-time'];
const customerIds=['search','jump-to-date','starred','media','details','pin','star','proof-of-payment','settings','archive','trust','report','block'];
const selector=id=>'[data-conversation-action="'+id+'"]';
const sheetSelector='.conversation-actions-sheet';
// Valid one-page synthetic receipt, served only by the intercepted local
// fixture; distinguish actual document layout from a broken external URL.
function fixturePdf(){
 const stream='BT /F1 18 Tf 30 140 Td (Synthetic receipt) Tj ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 230 180] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'];
 let pdf='%PDF-1.4\n',offsets=[0];objects.forEach((obj,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';});
 const xref=Buffer.byteLength(pdf);pdf+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';return Buffer.from(pdf);
}
const metrics=[];
let fixture,browser;
before(async()=>{
 fs.mkdirSync(artifacts,{recursive:true});
 fixture=await startPwaFixture({distDirectory:process.env.OXSTEED_DIST_DIRECTORY});
 browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
});
after(async()=>{fs.writeFileSync(path.join(artifacts,'v2-independent-metrics.json'),JSON.stringify(metrics,null,2));await browser?.close();await fixture?.close();});
const row=(id,other,provider,name)=>({id,other_user_id:other,other_user_name:name,helper_id:provider?A:other,customer_id:provider?other:A,last_message_preview:'Could you send me a quote?',last_message_at:'2026-12-31T10:16:00Z',unread_count:0,is_pinned:false,is_starred:false,is_muted:false});
const guestRow={id:'guest-'+GUEST,other_user_name:'Home Check',guest_email:'fixture@example.invalid',guest_message_full:'I need two shelves installed in the hallway.',last_message:'Could you send me a quote?',last_message_at:'2026-12-31T09:16:00Z',unread_count:0};
function seed(role,lang='en'){
 const provider=role!=='customer';
 fixture.state.user={...fixture.state.user,id:A,role:provider?'helper':'customer',default_mode:provider?'helper':'customer',preferred_language:lang,first_name:'Fixture',has_helper_access:provider};
 fixture.state.readResponses={
  '/api/messages/conversations':{conversations:[row(REGULAR,B,provider,provider?'Alex Martin':'Jean Philippe'),row(SECOND,B,provider,'Other fixture chat')],hasMore:false},
  '/api/messages/guest-inquiries':[guestRow],
  '/api/messages/users/blocked':[],
  '/api/messages/notify/presence':{presence:{[B]:{online:true}}},
  '/api/messages/display-prefs':{prefs:{largerText:false,highContrastBubbles:false,reducedMotion:false}},
  '/api/businesses':{businesses:[]},'/api/businesses/managed':{businesses:[]},
  [guestBase+GUEST]:guestRow,
  [guestBase+GUEST+'/messages']:[
   {id:'1',sender_type:'guest',content:'Hi, I’m looking for help with a few things around the house.',message:'Hi, I’m looking for help with a few things around the house.',created_at:'2026-12-31T09:09:00Z'},
   {id:'2',sender_type:'guest',content:'I need two shelves installed in the hallway.',message:'I need two shelves installed in the hallway.',created_at:'2026-12-31T09:13:00Z'},
   {id:'3',sender_type:'guest',content:'Could you send me a quote?',message:'Could you send me a quote?',created_at:'2026-12-31T09:16:00Z'}],
 };
 for(const id of [REGULAR,SECOND]){
  const name=id===SECOND?'Other fixture chat':provider?'Alex Martin':'Jean Philippe';
  fixture.state.readResponses[regularBase+id]=[
   {id:'101',sender_id:B,sender_name:name,content:'Hi! I’ve finished the shelves. Here’s the receipt.',created_at:'2026-12-31T10:24:00Z',attachments:[{filename:'Receipt.pdf',name:'Receipt.pdf',type:'application/pdf',size:126976,url:fixture.origin+'/fixture/receipt.pdf'}]},
   {id:'102',sender_id:A,sender_name:'Fixture',content:'Glad to hear it, thanks!',created_at:'2026-12-31T10:29:00Z'}];
  fixture.state.readResponses[regularBase+id+'/meta']={...row(id,B,provider,name),other_verified:true,status:'active'};
  fixture.state.readResponses[regularBase+id+'/money-context']={job:null,booking:null,hasQuote:false,contact:{name:provider?'Alex Martin':'Jean Philippe',verified:true}};
  fixture.state.readResponses[regularBase+id+'/trust']={};
  fixture.state.readResponses['/api/messages/notify/conversations/'+id+'/reply-stats']={};
 }
 fixture.state.writes=[];
}
async function open(role,width,height,lang='en'){
 seed(role,lang);
 const context=await browser.newContext({viewport:{width,height},hasTouch:width<1000,isMobile:width<1000});
 const chatPrefs=new Map(),display={largerText:false,highContrastBubbles:false,reducedMotion:false};
 const writes=[],translations=[],errors=[],gate={rejectNext:false,holdNext:false,pending:null};
 const prefFor=(kind,id)=>{const k=kind+':'+id;if(!chatPrefs.has(k))chatPrefs.set(k,kind==='translate'?{targetLanguage:'en',translateAll:false,mode:'incoming'}:{level:'all',email_digest:true});return chatPrefs.get(k);};
 await context.addInitScript(language=>{
  localStorage.setItem('oxsteed_cookie_consent',JSON.stringify({essential:true,analytics:false,marketing:false,functional:false,version:'2026-10-13'}));
  localStorage.setItem('oxs:language',language);
 },lang);
 // Synthetic Engine.IO handshake only. This enables the real connected
 // call buttons and presence geometry but never starts a call or requests media.
 await context.routeWebSocket('**/socket.io/**',ws=>{
   ws.send('0'+JSON.stringify({sid:'fixture-engine',upgrades:[],pingInterval:25000,pingTimeout:20000,maxPayload:1000000}));
   ws.onMessage(raw=>{
     const msg=String(raw);
     if(msg.startsWith('40')){
       const ns=msg.slice(2).split(',')[0];
       ws.send('40'+(ns?ns+',':'')+JSON.stringify({sid:'fixture-'+(ns||'root')}));
     }else if(msg==='2')ws.send('3');
   });
 });
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==fixture.origin)return route.abort();
  const method=req.method(),p=url.pathname;
  if(p==='/fixture/receipt.pdf')return route.fulfill({status:200,contentType:'application/pdf',body:fixturePdf()});
  if(p==='/api/translate'&&method==='POST'){
   const body=req.postDataJSON();translations.push(body);
   const translatedText=body.targetLang==='fr'?'Fixture traduction: '+body.text:body.text;
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({translatedText,sourceLanguage:'en'})});
  }
  if(/\/api\/messages\/conversations\/[^/]+\/(mute|pin|star-conversation)$/.test(p)&&method!=='GET'){
   const key=p.endsWith('/mute')?'muted':p.endsWith('/pin')?'pinned':'starred';
   writes.push({method,path:p,body:{}});
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({[key]:method==='POST'})});
  }
  const m=p.match(/^\/api\/messages\/(?:notify\/conversations|conversations|guest-inquiries)\/([^/]+)\/(translate-prefs|notification-prefs|prefs)$/);
  if(m||p==='/api/messages/display-prefs'){
   const kind=!m?'display':m[2]==='translate-prefs'?'translate':'notify';
   const prefs=!m?display:prefFor(kind,m[1]);
   const payload=()=>kind==='notify'?{...prefs,prefs:{...prefs}}:{prefs:{...prefs}};
   if(method==='GET')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(payload())});
   const body=req.postDataJSON();writes.push({method,path:p,body});
   if(gate.rejectNext){gate.rejectNext=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic failure'})});}
   if(gate.holdNext){gate.holdNext=false;await new Promise(resolve=>gate.pending=resolve);}
   Object.assign(prefs,body.prefs||body);
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(payload())}).catch(()=>{});
  }
  return route.continue();
 });
 const page=await context.newPage();
 page.setDefaultTimeout(Number(process.env.V2_QA_ROUTE_TIMEOUT||45000));page.on('pageerror',error=>errors.push(error.message));
 await page.goto(fixture.origin+(role==='guest'?'/messages/guest/'+GUEST:'/messages/'+REGULAR),{waitUntil:'domcontentloaded'});
 const header=page.locator(role==='guest'?'.messages-guest-thread-head':'.messages-thread-head');
 try{await header.waitFor({state:'visible'});await header.getByText(role==='guest'?'Home Check':role==='provider'?'Alex Martin':'Jean Philippe',{exact:true}).waitFor();}catch(err){console.error('fixture route failed',role,page.url(),(await page.locator('body').innerText()).slice(0,2000),errors,fixture.state.requests.slice(-20));await page.screenshot({path:path.join(artifacts,'route-failed-'+role+'.png')});await context.close();throw err;}
 return {context,page,header,writes,translations,chatPrefs,display,gate,errors,role,width,height,lang};
}
async function capture(f,name){await f.page.screenshot({path:path.join(artifacts,'v2-'+f.role+'-'+f.lang+'-'+f.width+'x'+f.height+'-'+name+'.png')});}
async function openSheet(f){
 // The existing localized header trigger always contains the production More label.
 let more=f.header.getByRole('button',{name:/^More(?: actions)?$/i});
 if(f.lang!=='en'){const locale=JSON.parse(fs.readFileSync(path.join(__dirname,'../src/locales/'+f.lang+'.json'),'utf8'));more=f.header.getByRole('button',{name:f.role==='guest'?locale.messages.guestMoreActions:locale.messages.shell.moreActions,exact:true});}
 if(!(await more.count()))more=f.header.getByRole('button',{name:/More/i});
 if(!(await more.count()))more=f.header.locator('summary[aria-label]').first();
 // A transient toast can cover the top-right header and pauses while
 // hovered. Move off it and wait for the actual hit target, never force.
 await f.page.mouse.move(4,Math.max(100,f.height-120));
 await more.waitFor({state:'visible'});
 await f.page.waitForFunction(element=>{const r=element.getBoundingClientRect();return element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));},await more.elementHandle(),{timeout:45000});
 await more.click();
 const sheet=f.page.locator(sheetSelector);await sheet.waitFor({state:'visible'});return sheet;
}
async function closedVisual(f){
 if(f.role==='guest'){
   const bubble=f.page.locator('.messages-guest-card--live .messages-bubble.theirs').first();await bubble.waitFor({state:'visible'});
   if(f.lang==='en')assert.equal(await bubble.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(234, 240, 245)');
   return;
 }
 const p=f.page,hero=p.locator('.msg-thread-hero--no-job.is-collapsed'),tile=p.locator('.msg-media-pdf-tile');
 await hero.waitFor({state:'visible'});await tile.waitFor({state:'visible'});
 const bounds=await hero.boundingBox();
 assert.ok(bounds.height<=64,JSON.stringify(bounds));
 assert.match(await tile.innerText(),/Receipt\.pdf/);
 assert.match(await tile.innerText(),/PDF/i);
 const tileBounds=await tile.boundingBox();assert.ok(tileBounds.height<=96,'compact PDF tile must not wrap excessively: '+JSON.stringify(tileBounds));
 assert.equal(await tile.locator('embed,object,iframe').count(),0,'receipt tile must not auto-open browser PDF plugin');
 if(f.lang==='en'){
  const own=p.locator('.messages-bubble.mine').first(),incoming=p.locator('.messages-bubble.theirs').first();
  const color=async loc=>loc.evaluate(el=>getComputedStyle(el).backgroundColor);
  assert.equal(await color(own),'rgb(255, 237, 226)');assert.equal(await color(incoming),'rgb(234, 240, 245)');
 }
 const hr=await hero.boundingBox(),sr=await p.locator('.messages-thread-scroll').boundingBox();
 assert.ok(sr.y>=hr.y+hr.height-2,'context strip must not occlude history');
 metrics.push({role:f.role,width:f.width,height:f.height,lang:f.lang,phase:'closed',heroHeight:hr.height,scrollHeight:sr.height});
}
async function approvedBoardStructure(f,sheet){
 if(f.lang!=='en')return;
 assert.equal(await sheet.locator('h2').innerText(),'Conversation actions');
 const subtitle=await sheet.locator('.conversation-actions-heading p').innerText();
 assert.match(subtitle,f.role==='guest'?/Guest conversation/:f.role==='provider'?/Provider view/:/Customer view/);
 const titles=await sheet.locator('.conversation-actions-section h3').allTextContents();
 const expected=f.role==='guest'?['Work tools','Conversation','Safety & trust']:f.role==='provider'?['Work tools','Find in chat','Conversation','Safety & trust']:['Find in chat','Conversation','Safety & trust'];
 assert.deepEqual(titles.map(t=>t.trim().toLowerCase()),expected.map(t=>t.toLowerCase()));
 if(f.role!=='customer'){
  const starter=await sheet.locator(selector('draft-price-list')).boundingBox();
  const pair=await sheet.locator(selector('quote')).boundingBox();
  assert.ok(starter.width>pair.width*1.7,JSON.stringify({starter,pair}));
  assert.match(await sheet.locator(selector('draft-price-list')).innerText(),/Add your prices before sending/);
 }
}
async function sheetDimensions(f,sheet){
 const report=await sheet.evaluate(el=>{
   const r=el.getBoundingClientRect(),vv=visualViewport||{offsetTop:0,height:innerHeight,width:innerWidth};
   const visible=a=>{const b=a.getBoundingClientRect();return b.width>0&&b.height>0&&getComputedStyle(a).visibility!=='hidden';};
   const actions=[...el.querySelectorAll('[data-conversation-action]')].filter(visible);
   const clipped=actions.filter(a=>{const b=a.getBoundingClientRect();return b.left<r.left-1||b.right>r.right+1||a.scrollWidth>a.clientWidth+2;}).map(a=>a.dataset.conversationAction);
   return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,viewport:vv.width,viewportBottom:vv.offsetTop+vv.height,actions:actions.map(a=>a.dataset.conversationAction),clipped,pageOverflow:document.documentElement.scrollWidth>innerWidth+1};
 });
 metrics.push({...report,role:f.role,width:f.width,height:f.height,lang:f.lang,phase:'actions'});
 assert.ok(report.left>=-1&&report.right<=report.viewport+1&&report.bottom<=report.viewportBottom+2&&report.top>=-1,JSON.stringify(report));
 assert.equal(report.clipped.length,0,JSON.stringify(report));assert.equal(report.pageOverflow,false);
 assert.equal(new Set(report.actions).size,report.actions.length,'no duplicate action IDs');
 const last=sheet.locator('[data-conversation-action]').last();await last.scrollIntoViewIfNeeded();
 const hit=await last.evaluate(el=>{const r=el.getBoundingClientRect(),at=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {hit:el.contains(at),w:r.width,h:r.height,bottom:r.bottom};});
 assert.equal(hit.hit,true,JSON.stringify(hit));assert.ok(hit.h>=36,JSON.stringify(hit));
 await capture(f,'actions-last');
 const closeButton=sheet.locator('.conversation-actions-close');
 const closeHit=await closeButton.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});
 assert.equal(closeHit,true,'sticky close must remain clickable after reaching last option');
 await closeButton.click();await sheet.waitFor({state:'hidden'});
 return report.actions;
}
async function keyboard(f){
 const p=f.page,composer=p.locator(f.role==='guest'?'.messages-guest-composer:visible':'.msg-mobile-sheet:visible,.messages-composer:visible').last();
 const input=composer.locator('textarea:visible').last();await input.waitFor();
 const text='Synthetic unsent draft';
 await input.fill(text);await input.focus();
 if(f.width<1024){
  await p.evaluate(()=>{const v=visualViewport;Object.defineProperty(v,'height',{configurable:true,value:Math.max(280,v.height-220)});v.dispatchEvent(new Event('resize'));});
  await p.locator('html.mobile-composer-open [data-mobile-composer-active]').waitFor();
  const report=await p.evaluate(()=>{
   const active=document.querySelector('[data-mobile-composer-active]'),a=active?.getBoundingClientRect();
   const input=active?.querySelector('textarea'),t=input?.getBoundingClientRect(),send=active?.querySelector('button[type=submit]'),s=send?.getBoundingClientRect();
   const bottom=visualViewport.offsetTop+visualViewport.height;
   return {gap:bottom-a?.bottom,inputTop:t?.top,inputBottom:t?.bottom,text:input?.value,sendVisible:!!s&&s.bottom<=bottom+2&&send.contains(document.elementFromPoint(s.x+s.width/2,s.y+s.height/2))&&!send.disabled,viewportBottom:bottom};
  });
  metrics.push({...report,role:f.role,width:f.width,height:f.height,lang:f.lang,phase:'keyboard'});
  assert.ok(Math.abs(report.gap)<=2,JSON.stringify(report));assert.equal(report.text,text);assert.ok(report.inputTop>=-1&&report.inputBottom<=report.viewportBottom+2,JSON.stringify(report));assert.equal(report.sendVisible,true,JSON.stringify(report));
  await capture(f,'keyboard');
  await p.evaluate(()=>{delete visualViewport.height;visualViewport.dispatchEvent(new Event('resize'));});
  await p.locator('html.mobile-composer-open').waitFor({state:'detached'});
 }
 assert.equal(await input.inputValue(),text);await input.fill('');await input.blur();
}

const currentComposer=f=>f.page.locator(f.role==='guest'?'.messages-guest-composer:visible':'.msg-mobile-sheet:visible,.messages-composer:visible').last();
async function closedControls(f){
 const c=currentComposer(f),p=f.page;
 await c.locator('textarea:visible').waitFor();
 if(f.role!=='guest'){await f.header.locator('.inbox-call').first().waitFor();assert.equal(await f.header.locator('.inbox-call:visible').count(),2);}
 let labels=await c.locator('button[aria-label]:visible').evaluateAll(btns=>btns.map(b=>b.getAttribute('aria-label')));
 // Desktop retains its existing plus panel rather than displaying every file tool.
 // Mobile must expose the paperclip directly. Verify actual file/video chooser
 // opens from desktop's More button without selecting or uploading anything.
 if(f.width>=1024&&!labels.some(label=>/attach.*file/i.test(label))){
  const more=c.getByRole('button',{name:/^More$/i});await more.click();
  const attach=c.getByRole('button',{name:/attach.*file/i});await attach.waitFor();
  const [chooser]=await Promise.all([p.waitForEvent('filechooser'),attach.click()]);
  const accept=await chooser.element().getAttribute('accept');assert.match(accept,/\.mp4|video\//i,'desktop file chooser accepts video');
  await capture(f,'desktop-file-tools');
  labels=await c.locator('button[aria-label]:visible').evaluateAll(btns=>btns.map(b=>b.getAttribute('aria-label')));
  await more.click();
 }
 // Every required affordance still exists after closing the action drawer.
 for(const pattern of [/photo|image/i,/attach.*file/i,/emoji/i,/voice|record/i,/send/i])
   assert.ok(labels.some(label=>pattern.test(label)),JSON.stringify({labels,missing:String(pattern),role:f.role}));
 const qa=p.getByRole('group',{name:/Quick replies/i}).filter({has:p.getByRole('button')});
 if(!await qa.isVisible()){
  assert.ok(f.height<640,'approved default quick replies missing before keyboard');
  const disclosure=p.getByRole('button',{name:/Quick replies|expand composer/i}).filter({visible:true}).first();
  await disclosure.click();
 }
 const chip=p.getByRole('button',{name:f.role==='guest'?/Ask for details/i:/Thanks/i}).filter({visible:true}).first();
 const before=fixture.state.writes.filter(x=>x.endsWith('/messages')).length;
 await chip.click();const textarea=c.locator('textarea:visible');
 assert.ok((await textarea.inputValue()).trim().length>0,'quick reply populates draft');
 assert.equal(fixture.state.writes.filter(x=>x.endsWith('/messages')).length,before,'quick reply must not send itself');
 await textarea.fill('');await textarea.blur();
}
async function assertRole(f,ids){
 const expected=f.role==='provider'?[...toolIds,...customerIds]:f.role==='customer'?customerIds:['draft-price-list','intake','quote','agreement','proof-of-payment','details','pin','star','settings','trust','report'];
 for(const id of new Set(expected))assert.ok(ids.includes(id),JSON.stringify({role:f.role,missing:id,ids}));
 if(f.role==='customer')for(const id of toolIds.filter(id=>id!=='proof-of-payment'))assert.ok(!ids.includes(id),'customer exposed '+id);
 if(f.role==='guest')for(const id of ['parts-list','request-payment','propose-time','search','jump-to-date','starred','media','archive','block'])assert.ok(!ids.includes(id),'guest exposed '+id);
}
async function openOne(f,id){const sheet=await openSheet(f);await sheet.locator(selector(id)).click();if(id!=='jump-to-date')await sheet.waitFor({state:'hidden'});}
async function checkStarter(f){
 if(f.role==='customer')return;
 const c=currentComposer(f).locator('textarea:visible');await c.fill('Existing unsent draft');
 const before=fixture.state.writes.filter(x=>x.endsWith('/messages')).length;
 await openOne(f,'draft-price-list');
 const text=await c.inputValue();
 assert.match(text,/Existing unsent draft/);assert.ok(text.length>'Existing unsent draft'.length,'starter appended to editable draft');
 assert.equal(fixture.state.writes.filter(x=>x.endsWith('/messages')).length,before);
 await c.fill('');await c.blur();
}
async function inspectSettings(f,{changes=false}={}){
 await openOne(f,'settings');
 const p=f.page,dialog=p.getByRole('dialog',{name:/Message settings/i});
 await dialog.waitFor({state:'visible'});
 const report=await dialog.locator('.msg-a11y-settings').evaluate(el=>{
  const r=el.getBoundingClientRect();return {left:r.left,right:r.right,bottom:r.bottom,height:r.height,viewport:visualViewport?.width||innerWidth,viewportBottom:visualViewport?.height||innerHeight,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth};
 });
 metrics.push({...report,role:f.role,width:f.width,height:f.height,phase:'settings'});
 assert.ok(report.left>=-1&&report.right<=report.viewport+1&&report.bottom<=report.viewportBottom+2,JSON.stringify(report));assert.ok(report.scrollWidth<=report.clientWidth+2);
 assert.equal(await dialog.getByText('This chat',{exact:true}).count(),2);
 assert.equal(await dialog.getByText('All chats',{exact:true}).count(),1);
 await capture(f,'settings');
 const mute=dialog.getByRole('switch',{name:/Mute notifications/i}),digest=dialog.getByRole('switch',{name:/Email digest/i}),large=dialog.getByRole('switch',{name:/Larger text/i});
 await mute.waitFor();await digest.waitFor();await large.waitFor();await mute.waitFor({state:'visible'});await dialog.locator('select:not([disabled])').first().waitFor();assert.equal(await mute.isEnabled(),true);assert.equal(await digest.isEnabled(),true);
 for(const label of [/High.contrast bubbles/i,/Reduce motion/i])await dialog.getByRole('switch',{name:label}).waitFor();
 const desktop=dialog.getByRole('combobox',{name:/Desktop alerts/i}),target=dialog.getByRole('combobox',{name:/Translate to|Translate this conversation to/i});
 await desktop.waitFor();await target.waitFor();
 const incoming=dialog.getByRole('radio',{name:/Incoming only/i}),all=dialog.getByRole('radio',{name:/Entire chat/i}),off=dialog.getByRole('radio',{name:/Off/i});
 await incoming.waitFor();await all.waitFor();await off.waitFor();
 const last=dialog.getByRole('switch',{name:/Reduce motion/i});await last.scrollIntoViewIfNeeded();
 assert.equal(await last.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),true,'settings final control must remain clickable');
 if(changes){
  // Wait on actual local API responses instead of fixed timing assumptions.
  async function write(action,match,status=200){
   const before=f.writes.length;
   const [response]=await Promise.all([p.waitForResponse(res=>{
     const req=res.request();if(req.method()==='GET')return false;
     const pathname=new URL(req.url()).pathname;let body={};try{body=req.postDataJSON()||{};}catch{}
     return match({path:pathname,body});
   }),action()]);
   assert.equal(response.status(),status);assert.ok(f.writes.slice(before).some(match));
  }
  async function until(check,label){const deadline=Date.now()+10000;while(Date.now()<deadline){if(await check())return;await p.waitForTimeout(50);}assert.fail(label);}
  await write(()=>mute.click(),w=>w.path.includes(f.role==='guest'?GUEST:REGULAR));
  await until(async()=>await mute.isEnabled(),'mute save must settle');
  await write(()=>desktop.selectOption('mentions'),w=>w.body.level==='mentions');
  await until(async()=>await desktop.isEnabled()&&(await desktop.inputValue())==='mentions','desktop alerts confirmed');
  await write(()=>digest.click(),w=>w.body.email_digest===false);
  await until(async()=>await digest.isEnabled()&&!(await digest.isChecked()),'digest confirmed');
  await write(()=>target.selectOption('fr'),w=>w.path.endsWith('/translate-prefs')&&w.body.targetLanguage==='fr');
  await until(async()=>await target.isEnabled()&&(await target.inputValue())==='fr','translation target confirmed');
  if(f.role!=='guest'){
    await p.waitForFunction(()=>document.body.textContent.includes('Fixture traduction: Hi!'));
    assert.ok(!f.translations.some(x=>x.targetLang==='fr'&&x.text?.includes('Glad to hear it')),'incoming mode excludes own messages');
  }
  await write(()=>all.click(),w=>w.path.endsWith('/translate-prefs')&&w.body.mode==='all');
  await until(async()=>await all.isEnabled()&&await all.isChecked(),'entire-chat translated mode confirmed');
  if(f.role!=='guest'){await p.waitForFunction(()=>document.body.textContent.includes('Fixture traduction: Glad to hear it'));assert.ok(f.translations.some(x=>x.targetLang==='fr'&&x.text?.includes('Glad to hear it')));}
  f.gate.rejectNext=true;await write(()=>off.click(),w=>w.path.endsWith('/translate-prefs')&&w.body.mode==='off',503);
  await dialog.getByRole('alert').first().waitFor({state:'visible'});assert.equal(await all.isChecked(),true,'failed save must retain confirmed mode');assert.equal(await off.isDisabled(),true,'failed save must require fresh read before another mutation');
  await write(()=>large.click(),w=>w.path==='/api/messages/display-prefs');
  await until(async()=>await large.isEnabled()&&await large.isChecked(),'global display change confirmed');
  await dialog.getByRole('button',{name:/^Close$/i}).click();await dialog.waitFor({state:'hidden'});
  await openOne(f,'settings');await dialog.waitFor();await all.waitFor();assert.equal(await all.isChecked(),true,'saved per-chat mode must reload');
 }
 if(changes&&f.role==='provider'){
  // Switch by the real SPA history path while an earlier per-chat save is
  // deliberately held. The new conversation must not adopt its reply.
  f.gate.holdNext=true;
  await target.selectOption('es');
  const deadline=Date.now()+8000;
  while(!f.gate.pending&&Date.now()<deadline)await p.waitForTimeout(50);
  assert.equal(typeof f.gate.pending,'function','first chat save held in transport');
  await p.evaluate(id=>{history.pushState(history.state,'','/messages/'+id);dispatchEvent(new PopStateEvent('popstate',{state:history.state}));},SECOND);
  await f.header.getByText('Other fixture chat',{exact:true}).waitFor();
  await openOne(f,'settings');
  await dialog.waitFor();
  const secondRadio=dialog.getByRole('radio',{name:/Incoming only/i});
  await secondRadio.waitFor();
  f.gate.pending();f.gate.pending=null;
  await p.waitForTimeout(250);
  assert.equal(await secondRadio.isChecked(),true,'late older scoped response must not replace second chat mode');
  assert.equal(await dialog.getByRole('combobox',{name:/Translate to/i}).inputValue(),'en');
 }
 await dialog.getByRole('button',{name:/^Close$/i}).click();await dialog.waitFor({state:'hidden'});
}
test('V2 regular provider/customer and guest actual routes: role gates, bounded drawer, controls, settings and keyboard',{timeout:720000,skip:Boolean(process.env.V2_BASELINE_SMOKE||process.env.V2_QA_SUBMENUS_ONLY)},async()=>{
 for(const role of (process.env.V2_QA_ROLE?[process.env.V2_QA_ROLE]:['provider','customer','guest'])){
  for(const [width,height,lang] of (process.env.V2_QA_FAST?[[390,844,'en']]:[[320,640,'en'],[390,844,'en'],[430,500,'en'],[390,844,'ar'],[320,640,'fr'],[1280,900,'en']]).filter(([w,h,l])=>!process.env.V2_QA_CASES||process.env.V2_QA_CASES.split(',').includes(`${l}-${w}x${h}`))){
   const f=await open(role,width,height,lang);
   try{
    try{await closedVisual(f);}catch(err){await capture(f,'closed-failed');throw err;}await capture(f,'closed');const sheet=await openSheet(f);await capture(f,'actions');
    if(lang==='ar')assert.equal(await sheet.evaluate(el=>getComputedStyle(el).direction),'rtl','Arabic portal must inherit RTL layout');
    await approvedBoardStructure(f,sheet);const ids=await sheetDimensions(f,sheet);await assertRole(f,ids);
    assert.equal(await f.page.locator('.provider-messenger-toolbar:visible').count(),0,'no duplicate provider toolbar in closed regular conversation');
    if(lang==='en'){
     await closedControls(f);await checkStarter(f);
     await inspectSettings(f,{changes:width===390&&height===844});
     await keyboard(f);
    }
    if(lang!=='en'){
      await openOne(f,'settings');
      const settings=f.page.locator('.msg-a11y-settings');await settings.waitFor();await capture(f,'settings');
      const bounds=await settings.boundingBox();assert.ok(bounds&&bounds.x>=-1&&bounds.x+bounds.width<=width+1&&bounds.y+bounds.height<=height+2,JSON.stringify(bounds));
      await f.page.keyboard.press('Escape');await settings.waitFor({state:'hidden'});
      await keyboard(f);
    }
    assert.deepEqual(f.errors,[],JSON.stringify(f.errors));
   }catch(error){console.error(`actual route failure ${role} ${lang} ${width}x${height}`,error);await capture(f,'failed');throw error;}finally{await f.context.close();}
  }
 }
});

test('synthetic actual-route fixture establishes regular and guest conversation identity',{timeout:180000,skip:!process.env.V2_BASELINE_SMOKE},async()=>{
 for(const role of ['provider','customer','guest']){
  const f=await open(role,390,844);
  try{console.log(role,await f.header.innerText(),await f.header.locator('[aria-label]').evaluateAll(els=>els.map(x=>x.getAttribute('aria-label'))));console.log('composer',await currentComposer(f).count(),await currentComposer(f).locator('button[aria-label]').evaluateAll(els=>els.map(x=>x.getAttribute('aria-label'))));assert.deepEqual(f.errors,[]);}finally{await f.context.close();}
 }
});

test('V2 user workflow openers reach their real submenu surfaces, without executing transactions',{timeout:420000,skip:Boolean(process.env.V2_BASELINE_SMOKE||process.env.V2_QA_FAST||process.env.V2_QA_SKIP_SUBMENUS)},async()=>{
 const definitions={
  quote:'.quote-share-panel:not(.parts-list-panel):visible',
  'parts-list':'.parts-list-panel:visible',
  'request-payment':'.messenger-share-panel:visible',
  agreement:'.messenger-share-panel:visible',
  'proof-of-payment':'.messenger-share-panel:visible',
  'propose-time':'.messenger-availability:visible',
  search:'.msg-thread-search:visible',
  starred:'.msg-side-panel:visible',
  media:'.msg-side-panel:visible',
  trust:'.msg-trust-panel:visible',
  report:'.msg-trust-modal:visible',
  intake:'.client-intake-panel:visible',
 };
 for(const role of (process.env.V2_QA_ROLE?[process.env.V2_QA_ROLE]:['provider','customer','guest'])){
  const f=await open(role,390,844);
  const p=f.page;
  try{
   const ids=role==='provider'?['quote','parts-list','request-payment','agreement','proof-of-payment','propose-time','search','starred','media','trust','report']:role==='customer'?['proof-of-payment','search','starred','media','trust','report']:['intake','quote','agreement','proof-of-payment','trust','report'];
   for(const id of ids){
    console.log(`submenu ${role}: ${id}`);await openOne(f,id);
    const destination=p.locator(role==='guest'&&['trust','report'].includes(id)?'.messages-guest-dialog:visible':definitions[id]);
    await destination.waitFor({state:'visible'});
    await capture(f,'submenu-'+id);
    if(id==='report'&&role==='guest'){
      const submit=destination.locator('button[type=submit]');assert.equal(await submit.isDisabled(),true,'guest reporting must require a reason');
    }
    if(id==='media'&&role!=='guest'){
      const shared=destination.getByRole('button',{name:/Shared files/i});
      await shared.click();const files=p.locator('.msg-media-files-panel:visible');await files.waitFor();await files.getByRole('button',{name:/^Close$/i}).click();await files.waitFor({state:'hidden'});continue;
    }
    const close=destination.getByRole('button',{name:/^Close(?: search| messenger)?$|^Cancel$/i}).first();
    if(await close.count())await close.click();else await p.keyboard.press('Escape');
    await destination.waitFor({state:'hidden'});
   }
   if(role!=='guest'){
     console.log(`submenu ${role}: jump-to-date/details/block`);await openOne(f,'jump-to-date');const date=p.locator(sheetSelector);await date.getByRole('heading',{name:/Jump to date/i}).waitFor();await date.locator('[data-conversation-action]').first().click();await date.waitFor({state:'hidden'});
     await openOne(f,'details');const details=p.locator('.msg-details-pane:visible');await details.waitFor();await details.locator('.msg-details-sheet-close').click();await details.waitFor({state:'hidden'});
     await openOne(f,'block');const confirm=p.getByRole('alertdialog');await confirm.waitFor();await confirm.getByRole('button',{name:/Cancel/i}).click();await confirm.waitFor({state:'hidden'});
     assert.equal(fixture.state.writes.some(x=>x.endsWith('/block')),false,'opening block confirmation cannot block');
   }else{
     await openOne(f,'details');assert.equal(await p.locator('.messages-guest-infobar').getAttribute('aria-expanded'),'true');
   }
   for(const [id,suffix] of [['pin','/pin'],['star','/star-conversation']]){
     console.log(`submenu ${role}: ${id}`);await openOne(f,id);await p.waitForTimeout(100);assert.ok(f.writes.some(w=>w.path.endsWith(suffix)));
     const sheet=await openSheet(f);assert.equal(await sheet.locator(selector(id)).getAttribute('aria-pressed'),'true');await sheet.locator('.conversation-actions-close').click();await sheet.waitFor({state:'hidden'});
   }
   // Only synthetic API reads occurred in opening share/payment/scheduling forms.
   assert.equal(fixture.state.writes.some(x=>/\/(quotes|payment-requests|agreements|booking-requests|proofs)(\/|$)/.test(x)),false);
   if(role!=='guest'){
     // React-hot-toast pauses its timer under a hovered cursor. Move off
     // the top-right toast and verify the real header target becomes hittable.
     await p.mouse.move(4,Math.max(100,f.height-120));
     await p.waitForFunction(()=>{const el=document.querySelector('.messages-thread-head button[aria-haspopup=dialog]');if(!el)return false;const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));},{},{timeout:15000});
     await openOne(f,'archive');await p.waitForURL('**/messages*', {waitUntil:'domcontentloaded'});assert.ok(fixture.state.writes.includes(regularBase+REGULAR+'/archive'));}
  }finally{await f.context.close();}
 }
});

const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright-core');
const {build}=require('esbuild');
const src=path.resolve(__dirname,'../src');
let browser,js,css;
before(async()=>{
  const result=await build({entryPoints:[path.join(__dirname,'guestMessengerRecovery.fixture.jsx')],
    bundle:true,write:false,outdir:'unused',minify:true,jsx:'automatic',
    define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},
    mainFields:['browser','main','module'],loader:{'.js':'jsx'},logLevel:'silent',
    plugins:[{name:'synthetic',setup(b){
      b.onResolve({filter:/^(socket\.io-client|.*\/(AuthContext|useSocket|axios)(\.jsx?)?)$/},args=>({path:path.basename(args.path).split('.')[0],namespace:'fixtures'}));
      b.onLoad({filter:/.*/,namespace:'fixtures'},({path:id})=>({loader:'jsx',resolveDir:src,contents:({
        AuthContext:'export function useAuth(){return {user:window.authUser,hasHelperAccess:false}}',
        useSocket:'export function useSocket(){return {socket:null,connectionState:"offline"}} export function subscribeSocketReconnect(){return ()=>{}}',
        axios:'export default new Proxy({}, {get:(_,key)=>window.api[key]})',
        socket:'export function io(...args){return window.fakeIo(...args)}',
      })[id]}));
    }}]});
  js=result.outputFiles.find(f=>f.path.endsWith('.js')).text;
  css=result.outputFiles.find(f=>f.path.endsWith('.css'))?.text||'';
  browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),headless:true});
});
after(()=>browser?.close());
test('verified guest code recovery and history through mounted dock with synthetic transport',async t=>{
  const p=await browser.newPage({viewport:{width:420,height:780}});
  t.after(()=>p.close());
  p.setDefaultTimeout(10000);
  p.on('pageerror',err=>console.error(err.message));
  await p.route('**/*',r=>r.request().isNavigationRequest()&&r.request().url()==='https://fixture.invalid/guest-profile'
    ?r.fulfill({contentType:'text/html',body:`<!doctype html><html><meta name="viewport" content="width=device-width"><style>${css}</style><div id="root"></div></html>`})
    :r.abort());
  await p.goto('https://fixture.invalid/guest-profile');
  await p.addScriptTag({content:js});
  const gate=p.locator('.messenger-guest-gate');
  await gate.locator('input[autocomplete=name]').fill('Synthetic guest');
  await gate.locator('input[type=email]').fill('synthetic@example.invalid');
  await gate.locator('button[type=submit]').click();
  const otp=gate.locator('input[inputmode=numeric]'),access=gate.locator('input[inputmode=text]');
  await otp.waitFor();
  await otp.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true,cancelable:true})));
  assert.equal(await otp.isVisible(),true);
  await otp.press('Escape');
  await gate.waitFor({state:'hidden'});
  await p.evaluate(()=>window.setDockOpen(true));
  await otp.waitFor();
  assert.equal(await p.evaluate(()=>window.fixture.posts.filter(x=>x.url.endsWith('/verify/start')).length),1);
  // Reload restores the scoped pending challenge but not either secret.
  await p.reload(); await p.addScriptTag({content:js});
  await otp.waitFor();
  assert.equal(await p.evaluate(()=>window.fixture.posts.length),0);
  assert.equal(await otp.inputValue(),'');
  assert.equal(await access.inputValue(),'');
  await otp.fill('123456'); await access.fill('ABCDEF12');
  const resend=gate.locator('button[type=button]').first();
  assert.equal(await resend.isDisabled(),true);
  await p.evaluate(()=>{const now=Date.now;Date.now=()=>now()+61000;window.fixture.resendFail=true;});
  await resend.click();
  await gate.getByRole('alert').waitFor();
  assert.equal(await otp.inputValue(),'123456');
  assert.equal(await access.inputValue(),'ABCDEF12');
  await p.evaluate(()=>window.fixture.resendFail=false);
  await resend.click();
  await gate.getByRole('status').waitFor();
  assert.equal(await otp.inputValue(),'');
  assert.equal(await access.inputValue(),'');
  await otp.fill('123456'); await access.fill('NEWCODE1');
  await gate.locator('button[type=submit]').click();
  await gate.getByRole('alert').waitFor();
  await otp.fill('654321'); await gate.locator('button[type=submit]').click();
  await p.getByText('Previous fixture reply',{exact:true}).waitFor();
  await p.getByRole('link',{name:/synthetic.pdf/}).waitFor();
  assert.equal(await p.evaluate(()=>window.fixture.historyRequests.every(h=>h['X-Guest-Profile-Token']===window.fixture.guestToken&&h['X-Guest-Session-Id']===window.fixture.sessionId)),true);
  await p.evaluate(()=>{window.setDockOpen(false);window.fixture.historyRows.push({id:'new',itemType:'message',authorType:'helper_human',content:'Recovered while closed',timestamp:'2026-01-01T00:00:02Z'});});
  await p.waitForTimeout(100);
  await p.evaluate(()=>window.setDockOpen(true));
  await p.getByText('Recovered while closed',{exact:true}).waitFor();
  assert.equal(await p.getByText('Previous fixture reply',{exact:true}).count(),1);
  await p.evaluate(()=>{const f=window.fixture;const s=f.sockets.at(-1);s.fire('disconnect');f.historyRows.push({id:'missed',itemType:'message',authorType:'helper_human',content:'Caught after reconnect',timestamp:'2026-01-01T00:00:03Z'});});
  await p.waitForTimeout(100);
  await p.evaluate(()=>window.fixture.sockets.at(-1).io.fire('reconnect'));
  await p.getByText('Caught after reconnect',{exact:true}).waitFor();
  await p.evaluate(()=>{const f=window.fixture;f.sockets.at(-1).fire('profile_chat:new_message',{guestSessionId:f.sessionId,message:{id:'live-file',content:'',sender_type:'helper',created_at:'2026-01-01T00:00:04Z',attachments:[{filename:'live.txt',type:'text/plain',url:'https://fixture.invalid/live.txt'}]}});});
  await p.getByRole('link',{name:/live.txt/}).waitFor();
  await p.evaluate(()=>{const f=window.fixture;f.historyFail=500;f.sockets.at(-1).fire('disconnect');});
  await p.locator('[role=alert]').getByRole('button').waitFor();
  assert.equal(await p.getByText('Previous fixture reply',{exact:true}).count(),1);
  await p.evaluate(()=>window.fixture.historyFail=401);
  await p.locator('[role=alert]').getByRole('button').click();
  await gate.locator('input[type=email]').waitFor();
  assert.equal(await p.evaluate(()=>sessionStorage.getItem('oxs:guest-verified:'+window.fixture.helperId+':personal')),null);
  await p.evaluate(()=>window.fixture.historyFail=0);
  await gate.locator('button[type=submit]').click();
  await otp.fill('654321'); await access.fill('NEWCODE1'); await gate.locator('button[type=submit]').click();
  await p.getByText('Previous fixture reply',{exact:true}).waitFor();
  await p.evaluate(()=>window.fixture.sockets.at(-1).fire('guest_chat:revoked'));
  await gate.locator('input[type=email]').waitFor();
  assert.equal(await p.evaluate(()=>sessionStorage.getItem('oxs:guest-verified:'+window.fixture.helperId+':personal')),null);
});


async function bookingFixture(t,auth,business=false) {
  const p=await browser.newPage({viewport:{width:420,height:780}});
  t.after(()=>p.close());
  p.setDefaultTimeout(10000);
  p.on('pageerror',err=>console.error(err.message));
  const url='https://fixture.invalid/guest-profile'+(auth?'?auth=1':'')+(business?'&business=1':'');
  if(!auth)await p.addInitScript(()=>{
    const helperId='00000000-0000-4000-8000-000000000001';
    sessionStorage.setItem('oxs:guest-contact:'+helperId+':personal',JSON.stringify({name:'Synthetic guest',email:'synthetic@example.invalid'}));
    sessionStorage.setItem('oxs:guest-verified:'+helperId+':personal',JSON.stringify({guestToken:'a'.repeat(64),sessionId:'00000000-0000-4000-8000-000000000002',helperId,businessId:null,name:'Synthetic guest',email:'synthetic@example.invalid',expiresAt:Date.now()+3600000}));
  });
  await p.route('**/*',r=>r.request().isNavigationRequest()&&r.request().url()===url
    ?r.fulfill({contentType:'text/html',body:`<!doctype html><html><meta name="viewport" content="width=device-width"><style>${css}</style><div id="root"></div></html>`})
    :r.abort());
  await p.goto(url);await p.addScriptTag({content:js});
  return p;
}

for(const auth of [false,true])test('booking failure stays unconfirmed; confirmed retry stays scoped ('+(auth?'registered':'guest')+')',async t=>{
  const p=await bookingFixture(t,auth);
  if(auth){
    await p.locator('textarea').first().fill('Establish fixture conversation');
    await p.locator('.helper-chat-composer__send').click();
    await p.waitForFunction(()=>window.fixture.posts.some(x=>x.url==='/chat/profile-message'));
    await p.waitForTimeout(100);
  }else await p.getByText('Previous fixture reply',{exact:true}).waitFor();
  await p.locator('.messenger-availability-toggle').click();
  const slots=p.locator('.messenger-availability__slot');
  await slots.first().waitFor();
  const bookingPath=auth?'/bookings':'/chat/sessions/guest/booking-request';
  const posts=()=>p.evaluate(path=>window.fixture.posts.filter(x=>x.url===path).map(x=>x.body),bookingPath);
  await slots.first().click();
  await p.waitForFunction(()=>document.querySelector('.messenger-availability__slot')?.disabled===false);
  assert.equal((await posts()).length,1);
  assert.equal(await p.getByText(/Booking request sent/).count(),0);
  assert.equal(await p.locator('.messenger-availability__slot').count(),2);
  await p.evaluate(()=>window.fixture.bookingMode='ambiguous');
  await slots.first().click();
  await p.waitForFunction(()=>document.querySelector('.messenger-availability__slot')?.disabled===false);
  assert.equal((await posts()).length,2);
  assert.equal((await posts())[0].clientRequestId,(await posts())[1].clientRequestId);
  assert.equal(await p.getByText(/Booking request sent/).count(),0);
  await slots.nth(1).click();
  await p.waitForFunction(()=>document.querySelector('.messenger-availability__slot')?.disabled===false);
  assert.notEqual((await posts())[0].clientRequestId,(await posts())[2].clientRequestId);
  await p.evaluate(()=>{window.fixture.bookingMode='success';window.fixture.bookingDelay=900;});
  await slots.first().evaluate(el=>{el.click();el.click()});
  if(auth){
    await p.locator('textarea').first().fill('Draft during booking');
    assert.equal(await p.locator('.helper-chat-composer__send').isDisabled(),true);
  }
  await p.getByRole('status',{name:'Event: Booking request sent'}).waitFor();
  const sent=await posts();
  assert.equal(sent.length,4);
  assert.equal(sent[0].clientRequestId,sent[3].clientRequestId);
  if(auth){
    assert.equal(sent[3].conversationId,'fixture-conversation');
    await p.getByText('Confirmed registered booking fixture',{exact:true}).waitFor();
    assert.equal(await p.evaluate(()=>window.fixture.posts.filter(x=>x.url==='/chat/profile-message').length),1);
    assert.equal(await p.locator('textarea').first().inputValue(),'Draft during booking');
    await p.locator('.helper-chat-composer__send').click();
    await p.waitForFunction(()=>window.fixture.posts.filter(x=>x.url==='/chat/profile-message').length===2);
    const messages=await p.evaluate(()=>window.fixture.posts.filter(x=>x.url==='/chat/profile-message').map(x=>x.body));
    assert.notEqual(messages[1].clientMessageId,sent[3].clientRequestId);
  }else{
    await p.getByText('Confirmed server booking fixture',{exact:true}).waitFor();
    assert.equal(await p.evaluate(()=>window.fixture.posts.filter(x=>x.url==='/chat/profile-message').length),0);
  }
});


test('business-only profile obtains its first scoped thread before booking, without provider ID or duplicate marker',async t=>{
  const p=await bookingFixture(t,true,true);
  await p.locator('.messenger-availability-toggle').click();
  const slot=p.locator('.messenger-availability__slot').first();
  await slot.waitFor(); await slot.click();
  await p.waitForFunction(()=>document.querySelector('.messenger-availability__slot')?.disabled===false);
  assert.equal(await p.getByText(/Booking request sent/).count(),0);
  const first=await p.evaluate(()=>window.fixture.posts);
  const created=first.find(x=>x.url==='/messages/conversations').body;
  assert.equal(created.helperId,null);
  assert.equal(created.businessId,7);
  const initial=first.find(x=>x.url==='/bookings').body;
  assert.equal(initial.conversationId,'fixture-conversation');
  await p.evaluate(()=>window.fixture.bookingMode='success');
  await slot.click();
  await p.getByRole('status',{name:'Event: Booking request sent'}).waitFor();
  await p.getByText('Confirmed registered booking fixture',{exact:true}).waitFor();
  const posts=await p.evaluate(()=>window.fixture.posts);
  assert.equal(posts.filter(x=>x.url==='/messages/conversations').length,1);
  assert.equal(posts.filter(x=>x.url==='/chat/profile-message').length,0);
  const bookings=posts.filter(x=>x.url==='/bookings');
  assert.equal(bookings[0].body.clientRequestId,bookings[1].body.clientRequestId);
  assert.equal(bookings[1].body.conversationId,'fixture-conversation');
});

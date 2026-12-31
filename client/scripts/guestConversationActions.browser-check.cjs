// Mounted V2 guest card. Real guest components/styles and mobile geometry;
// synthetic authorized API only, no contact/provider action outside fixture.
const test=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http'),path=require('node:path'),fs=require('node:fs');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const fixture=`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import GuestInquiryPanel from './src/components/messaging/GuestInquiryPanel';
import {observeMobileViewport} from './src/utils/mobileViewport';
import './src/pages/MessagesPage.css';
import './src/components/messaging/SharedMessengerShell.css';
import './src/components/messaging/MsgEmbeddedBubbles.css';
import './src/components/messaging/MessagesInbox.css';
import './src/components/messaging/MsgShellV2.css';
import './src/styles/PwaExperience.css';
const a='30000000-0000-4000-8000-000000000004',b='30000000-0000-4000-8000-000000000005';
let visualHeight=window.innerHeight;
const visual=new EventTarget();Object.defineProperties(visual,{height:{get:()=>visualHeight},offsetTop:{value:0},scale:{value:1}});
Object.defineProperty(window,'visualViewport',{value:visual,configurable:true});
window.keyboardHeight=v=>{visualHeight=v;visual.dispatchEvent(new Event('resize'));};
observeMobileViewport();
function Fixture(){
  const [id,setId]=useState(a),[pinned,setPinned]=useState(false),[starred,setStarred]=useState(false);
  window.switchGuest=()=>setId(next=>next===a?b:a);
  return <MemoryRouter><div className="ox-page"><header className="fixture-header">OxSteed</header>
  <main className="ox-main"><div className="messages-page workspace messages-page--inbox has-thread">
  <div className="messages-workspace"><div className="messages-thread-pane">
  <GuestInquiryPanel inquiryId={id} embedded onBack={()=>{}} isPinned={pinned} onTogglePin={()=>setPinned(v=>!v)}
    isStarred={starred} onToggleStar={()=>setStarred(v=>!v)} displayPrefs={{}} onDisplayPrefsChange={()=>{}}/>
  </div></div></div></main></div></MemoryRouter>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
`;
const api=`
async function get(url){
 if(url.endsWith('/translate-prefs'))return {data:{prefs:{targetLanguage:'auto',translateAll:false,mode:'off'}}};
 if(url.endsWith('/messages'))return {data:[{id:'1',sender_type:'guest',message:'Hi, I’m looking for help with a few things around the house.',created_at:'2026-12-31T09:09:00Z'},{id:'2',sender_type:'guest',message:'I need two shelves installed in the hallway.',created_at:'2026-12-31T09:13:00Z'},{id:'3',sender_type:'guest',message:'Could you send me a quote?',created_at:'2026-12-31T09:16:00Z'}]};
 if(url.includes('/guest-inquiries/'))return {data:{other_user_name:url.endsWith('005')?'Second guest':'Home Check',guest_email:'fixture@example.invalid',guest_message_full:'Hallway shelves'}};
 return {data:{}};
}
async function post(url,body){
 if(url.endsWith('/report')){window.reports.push({url,body});return {data:{success:true,reportId:'synthetic-report',idempotent:false}};}
 if(url.endsWith('/messages')){window.sends.push(body);return {data:{id:'2',sender_type:'helper',message:body.message,created_at:'2026-12-31T09:14:00Z'}};}
 return {data:{}};
}
export default {get,post,patch:async()=>({data:{}}),put:async()=>({data:{}}),delete:async()=>({data:{}})};
`;
const mocks={
 'react-i18next':`const locale=${JSON.stringify(require('../src/locales/en.json'))};const i18n={language:'en',dir:()=> 'ltr',exists:()=>true};const t=(key,opts={})=>{const normalized=key.replace(/^common:/,''); const value=normalized.split('.').reduce((at,k)=>at?.[k],locale); const text=typeof value==='string'?value:({'common:messagingV2.attachPhotoVideo':'Attach photo or video','common:messagingV2.messageTo':'Message {{name}}…','common:messagingV2.pinConversation':'Pin conversation','common:messagingV2.unpinConversation':'Unpin conversation','common:messagingV2.reportAlreadyPending':'A report is already pending for this conversation.'}[key]||key);return text.replace(/{{([^}]+)}}/g,(_,k)=>opts[k]||'');};export const useTranslation=()=>({t,i18n});export const Trans=({children})=>children;export const I18nextProvider=({children})=>children;`,
 'react-hot-toast':`export default {error(){},success(){}}; export const toast={error(){},success(){}}; export const Toaster=()=>null;`,
 './axios':api,'../../api/axios':api,'../../../api/axios':api,
 '../../context/AuthContext':`const user={id:'30000000-0000-4000-8000-000000000001',role:'helper',first_name:'Fixture'};export const useAuth=()=>({user});`,
 '../../hooks/useSocket':`export const useSocket=()=>({socket:null});`
};
test('guest V2 action sheet, independent draft replies, reporting and keyboard controls at 320/390/430', {timeout:90000}, async()=>{
 const bundle=await build({stdin:{contents:fixture,resolveDir:root,loader:'jsx'},bundle:true,write:false,outfile:'bundle.js',jsx:'automatic',
  loader:{'.css':'css','.svg':'dataurl','.png':'dataurl','.woff2':'dataurl'},define:{'import.meta.env':'{}'},
  plugins:[{name:'synthetic-guest-fixture',setup(b){b.onResolve({filter:/.*/},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).contents;
 const css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).contents;
 const rootStyle=fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace(/^@(?:import|config) .*?;$/gm,'');
 const server=http.createServer((req,res)=>{
  if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(js);}
  if(req.url==='/bundle.css'){res.setHeader('Content-Type','text/css');return res.end(css);}
  res.setHeader('Content-Type','text/html');res.end('<style>'+rootStyle+'</style><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font-family:sans-serif}.ox-page{display:flex;flex-direction:column}.fixture-header{height:56px;flex:none;padding:12px}</style><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script>window.reports=[];window.sends=[];</script><script src="/bundle.js"></script>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  browser=await chromium.launch(executablePath?{executablePath,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true});
  for(const width of [320,390,430]){
   const page=await browser.newPage({viewport:{width,height:844}});
   page.setDefaultTimeout(10000);await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
   page.on('pageerror',e=>console.log('guest fixture error:',e.message));
   await page.goto(origin);await page.locator('.messages-guest-composer-input').waitFor();
   await page.getByRole('heading',{name:'Home Check',exact:true}).waitFor();
   assert.equal(await page.locator('.messages-guest-composer-input').getAttribute('placeholder'),'Message Home Check…');
   if(process.env.GUEST_V2_SCREENSHOTS)await page.screenshot({path:process.env.GUEST_V2_SCREENSHOTS+'/guest-closed-'+width+'.png'});
   const menu=page.getByRole('button',{name:'More actions',exact:true});
   await menu.click();
   const sheet=page.locator('.conversation-actions-sheet:modal');await sheet.waitFor();
   for(const id of ['draft-price-list','intake','quote','agreement','proof-of-payment','details','pin','star','settings','trust','report'])
     assert.equal(await sheet.locator(`[data-conversation-action="${id}"]`).count(),1);
   if(process.env.GUEST_V2_SCREENSHOTS)await page.screenshot({path:process.env.GUEST_V2_SCREENSHOTS+'/guest-actions-'+width+'.png'});
   const bounds=await sheet.boundingBox();assert(bounds.x>=-1&&bounds.x+bounds.width<=width+1,'sheet fits '+width);
   await sheet.locator('[data-conversation-action="draft-price-list"]').click();
   await sheet.waitFor({state:'hidden'});
   assert.equal(await page.locator('.messages-guest-composer-input').inputValue(),'Here is my price list:');
   assert.equal(await page.evaluate(()=>window.sends.length),0);
   await page.getByRole('button',{name:'Ask for details',exact:true}).click();
   assert.match(await page.locator('.messages-guest-composer-input').inputValue(),/Here is my price list:\nCould you/);
   await page.getByRole('button',{name:'Quick replies',exact:true}).click();
   assert.equal(await page.getByRole('button',{name:'Ask for details',exact:true}).count(),0);
   await page.getByRole('button',{name:'Quick replies',exact:true}).click();
   await page.locator('.messages-guest-composer-input').focus();
   await page.evaluate(()=>window.keyboardHeight(515));
   await page.waitForFunction(()=>document.documentElement.classList.contains('mobile-composer-open'));
   const composer=await page.locator('.messages-guest-composer').boundingBox();
   assert(Math.abs(composer.y+composer.height-515)<=3,`keyboard edge ${width}: ${composer.y+composer.height}`);
   for(const label of ['Attach photo or video',require('../src/locales/en.json').messages.attachFile,require('../src/locales/en.json').msgComposer.emojiPickerTitle,require('../src/locales/en.json').msgComposer.voiceRecord,'Send']){
    const r=await page.getByRole('button',{name:label,exact:true}).boundingBox();
    assert(r&&r.x>=0&&r.x+r.width<=width+1&&r.y+r.height<=518,`composer ${label} fits ${width}`);
    assert(await page.evaluate(({x,y})=>Boolean(document.elementFromPoint(x,y)?.closest('button')),{x:r.x+r.width/2,y:r.y+r.height/2}));
   }
   await page.evaluate(()=>window.keyboardHeight(844));
   await page.locator('.messages-guest-composer-input').blur();
   await menu.click();
   await sheet.locator('[data-conversation-action="report"]').click();
   const dialog=page.locator('.messages-guest-dialog:modal');await dialog.waitFor();
   assert(await dialog.getByRole('button',{name:'Submit report'}).isDisabled());
   await dialog.locator('select').selectOption('spam');
   await dialog.getByRole('button',{name:'Submit report'}).click();await dialog.waitFor({state:'hidden'});
   const reports=await page.evaluate(()=>window.reports);
   assert.equal(reports.length,1);assert.match(reports[0].url,/guest-inquiries\/.+\/report$/);
   assert.equal(reports[0].body.reason,'spam');assert.match(reports[0].body.clientRequestId,/^[a-f0-9-]{36}$/);
   assert.equal(await page.evaluate(()=>window.sends.length),0);
   // Emoji opens without removing the rest of the composer or sending.
   await page.getByRole('button',{name:require('../src/locales/en.json').msgComposer.emojiPickerTitle,exact:true}).click();
   const emojis=page.locator('.messages-guest-emoji-dialog:modal');await emojis.waitFor();
   await emojis.locator('.msg-composer-emoji').first().click();
   await emojis.getByRole('button',{name:'Close',exact:true}).click();
   assert.equal(await page.evaluate(()=>window.sends.length),0);
   await page.getByRole('button',{name:'Send',exact:true}).click();
   await page.waitForFunction(()=>window.sends.length===1);
   assert.match((await page.evaluate(()=>window.sends))[0].message,/Here is my price list/);
   await page.locator('.messages-guest-composer-input').fill('private draft');
   await page.evaluate(()=>window.switchGuest());
   await page.getByRole('heading',{name:'Second guest',exact:true}).waitFor();
   assert.equal(await page.locator('.messages-guest-composer-input').inputValue(),'');
   console.log('Guest V2 mounted width',width,'keyboard delta',Math.abs(composer.y+composer.height-515));
   await page.close();
  }
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});

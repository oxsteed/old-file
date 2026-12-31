// Actual small-screen, desktop, profile and guest inbox composers. Only API
// transport is synthetic; file chooser, upload wrapper, pending attachment,
// send action and receiving attachment renderer are production components.
const test=require('node:test'), assert=require('node:assert/strict');
const http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const entry=`
import React,{useState,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import MobileComposerSheet from './src/components/messaging/MobileComposerSheet';
import ConversationComposer from './src/components/messaging/ConversationComposer';
import ProfileComposer from './src/components/helperProfile/chat/MessageComposer';
import GuestInquiryPanel from './src/components/messaging/GuestInquiryPanel';
import MessageAttachments from './src/components/messaging/MessageAttachments';
import {toStoredAttachment} from './src/utils/messageAttachments';
const id='30000000-0000-4000-8000-000000000004';
function Fixture(){
  const [mode,setMode]=useState('mobile'), [value,setValue]=useState(''),[sent,setSent]=useState([]);
  window.switchComposer=next=>{setMode(next);setSent([]);setValue('');};
  const commit=payload=>{window.sends.push(payload);setSent(payload.attachments||[]);setValue('');};
  const inputRef=useRef(null);
  const common={conversationId:id,value,onChange:event=>setValue(event.target.value),onSend:commit,sending:false,inputRef};
  return <MemoryRouter><main key={mode}>
    {mode==='mobile'?<MobileComposerSheet {...common}/>:mode==='desktop'?<ConversationComposer {...common}/>:mode==='profile'?<ProfileComposer status="live" conversationId={id} onSend={(content,file)=>commit({content,attachments:file?[toStoredAttachment(file)]:[]})}/>:<GuestInquiryPanel inquiryId={id} embedded/>}
    {mode!=='guest'&&<div id="fixture-received"><MessageAttachments attachments={sent}/></div>}
  </main></MemoryRouter>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
`;
const api=`
async function post(url,data){if(url.endsWith('/attachments')){
 const file=data.get('file'); const meta={url:URL.createObjectURL(file),key:'chat-attachments/fixture/'+file.name,name:file.name,mimeType:file.type,size:file.size};
 window.uploads.push({url,name:file.name,type:file.type,size:file.size});return {data:meta};
}
if(url.endsWith('/messages')){
 window.sends.push(data);
 return {data:{id:'27',sender_type:'helper',message:data.message,content:data.message,created_at:new Date().toISOString(),attachments:data.attachments.map(file=>({...file,type:file.mimeType,filename:file.name}))}};
}
return {data:{}};
}
async function get(url){if(url.includes('/guest-inquiries/')&&!url.endsWith('/messages'))return {data:{other_user_name:'Synthetic guest',guest_email:'fixture@example.test',guest_message_full:''}};return {data:[]};}
export default {post,get,patch:async()=>({data:{}}),delete:async()=>({data:{}})};
`;
const mocks={
 'react-i18next':`const i18n={language:'en',dir:()=> 'ltr',exists:()=>true};const t=(key,opts)=>key;export const useTranslation=()=>({t,i18n});export const Trans=({children})=>children;export const I18nextProvider=({children})=>children;`,
 'react-hot-toast':`export default {error:e=>window.errors.push(String(e)),success(){}};export const toast={error:e=>window.errors.push(String(e))};export const Toaster=()=>null;`,
 './axios':api,'../../api/axios':api,'../../../api/axios':api,
 '../../context/AuthContext':`const user={id:'30000000-0000-4000-8000-000000000001',role:'helper',first_name:'Fixture'};export const useAuth=()=>({user});`,
 '../../hooks/useSocket':`export const useSocket=()=>({socket:null});`
};
test('actual mobile and related chat pickers select, upload, send, play and download safe video', {timeout:120000},async()=>{
 const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty','.svg':'dataurl','.png':'dataurl'},define:{'import.meta.env':'{}'},
 plugins:[{name:'synthetic-apis',setup(b){b.onResolve({filter:/.*/},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'jsx',resolveDir:root}));}}]});
 const server=http.createServer((req,res)=>{
  if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents);}
  res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script>window.uploads=[];window.sends=[];window.errors=[];</script><script src="/bundle.js"></script>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  browser=await chromium.launch(executablePath?{executablePath,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});await page.route('**/*',r=>r.request().url().startsWith(origin+'/')||r.request().url().startsWith('blob:'+origin)?r.continue():r.abort());
  page.setDefaultTimeout(12000);page.on('pageerror',e=>console.log('fixture page error',e.message));
  await page.goto(origin);await page.locator('.msg-mobile-sheet').waitFor();
  // Synthetic red 32x32, 0.3 s silent video, generated by:
  // ffmpeg -f lavfi -i color=c=red:s=32x32:d=0.3:r=10 -an -c:v libvpx -b:v 24k -f webm -
  // Kept embedded to avoid any runtime encoder/platform requirement.
  const file={name:'synthetic-video.webm',mimeType:'video/webm',buffer:Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHLTbuMU6uEElTDZ1OsggEY7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmpSrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDMWVK5ryK4BAAAAAAAAP9eBAXPFiLEyH83OACgTnIEAIrWcg3VuZIiBAIaFVl9WUDiDgQEj44OEBfXhAOCQsIEguoEgmoECVbCEVbmBARJUw2fXc3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2MS43LjEwM3NzsmPAi2PFiLEyH83OACgTZ8ihRaOHRU5DT0RFUkSHlExhdmM2MS4xOS4xMDEgbGlidnB4H0O2dfHngQCjvoEAAIAQAwCdASogACAAAEcIhYWIhYSIAgICdaoD+AP6AghZDL0A/v1u8//jmTcwxP+Obf/xYTwOKMj/8VEAo5WBAGQAsQEAARAQABgAGFgv9AAIcACjlYEAyACxAQABEBAAGAAYWC/0AAhwAA==','base64')};
  assert.ok(file.buffer.length>0&&file.buffer.length<10*1024*1024);
  for(const [index,mode] of ['mobile','desktop','profile','guest'].entries()){
   await page.evaluate(mode=>window.switchComposer(mode),mode);
   console.log('Mounted video picker:',mode);
   const attachLabel=mode==='mobile'?'msgMobile.attachFile':'messages.attachFile';
   const button=page.getByRole('button',{name:attachLabel,exact:true});await button.waitFor();
   const chosen=page.waitForEvent('filechooser');await button.click();const chooser=await chosen;
   const accept=(await chooser.element().getAttribute('accept')).split(',');
   for(const ext of ['.mp4','.webm','.mov','.m4v','.3gp','.3g2'])assert.ok(accept.includes(ext),mode+' missing '+ext);
   assert.ok(!accept.includes('video/*'),'must not offer unapproved arbitrary video formats');
   await chooser.setFiles(file);
   await page.waitForFunction(n=>window.uploads.length===n,index+1);
   const send=page.getByRole('button',{name:mode==='guest'?'common.send':'messages.sendMessage',exact:true});
   await send.click();await page.waitForFunction(n=>window.sends.length===n,index+1);
   const video=page.locator('.msg-media-video');await video.waitFor();
   await page.waitForFunction(()=>document.querySelector('.msg-media-video')?.readyState>=2);
   const download=page.getByRole('link',{name:'msgMedia.download',exact:true});
   assert.equal(await download.getAttribute('download'),'synthetic-video.webm');
   assert.equal(await page.evaluate(()=>window.uploads.at(-1).size),file.buffer.length);
   const payload=await page.evaluate(()=>window.sends.at(-1));
   assert.equal(payload.attachments.length,1);
   assert.equal(payload.attachments[0].filename||payload.attachments[0].name,file.name);
  }
  // Picker filters are hints, not authorization: a forced unsupported file
  // is rejected before the synthetic transport, retaining server rules.
  const button=page.getByRole('button',{name:'messages.attachFile',exact:true});
  const chosen=page.waitForEvent('filechooser');await button.click();
  await (await chosen).setFiles({name:'unsafe.avi',mimeType:'video/x-msvideo',buffer:Buffer.from('unsafe')});
  await page.getByRole('alert').filter({hasText:'msgMedia.errors.blockedType'}).waitFor();
  assert.equal(await page.evaluate(()=>window.uploads.length),4);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});

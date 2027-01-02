// Actual business Media room, synthetic transport; no external provider or public post.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
test('business Media creates private draft then publishes, retries exact UUID and scopes delayed reads',{timeout:60000},async()=>{
 const root=path.resolve(__dirname,'..');
 const entry=`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';import Page from './src/components/businessHub/BusinessMediaTab';
 function Fixture(){const[b,setB]=useState(1);window.changeBiz=setB;return <MemoryRouter><Page businessId={b} businessName={'Business '+b}/></MemoryRouter>};createRoot(document.getElementById('root')).render(<Fixture/>);`;
 const catalog=require('../src/locales/en.json');
 const mocks={
 'react-i18next':`const catalog=${JSON.stringify({businessMedia:catalog.businessMedia,businessHub:{tabMediaLabel:catalog.businessHub.tabMediaLabel},media:{compose:catalog.media.compose},common:catalog.common,helperEarningsV2:catalog.helperEarningsV2,profileMedia:catalog.profileMedia})};export const useTranslation=()=>({t:(k,o={})=>k.split('.').reduce((a,b)=>a?.[b],catalog)??o.defaultValue??k});`,
 '../../api/axios':`const send=async(method,url,body,config={})=>{const r=await fetch('/api'+url,{method,signal:config.signal,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();if(!r.ok)throw Object.assign(Error(data.error),{response:{data,status:r.status}});return{data}};export default {get:(u,c)=>send('GET',u,null,c),post:(u,b,c)=>send('POST',u,b,c)};`,
 '../../pages/media/MediaPostCard':'export default function Card({post}){return <article>{post.body}</article>}',
 };
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(p){p.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const writes=[];let loseCreate=true,losePublish=true,published=false;
 const server=http.createServer(async(req,res)=>{
   const json=(body,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
   if(req.url==='/app.js'){res.writeHead(200,{'Content-Type':'application/javascript'});return res.end(bundle.outputFiles.find(f=>f.path.endsWith('.js')).text);}
   if(req.url.includes('workspace-posts')){const b=req.url.includes('/business/1/');return json({posts:published&&b?[{id:'fixture-post',public_visible:true,post:{body:'Test update'}}]:[],has_more:false,next_cursor:null,can_publish:b});}
   if(req.method==='POST'){let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);writes.push({url:req.url,body});
     if(req.url==='/api/media/posts'){if(loseCreate){loseCreate=false;return json({error:'Uncertain draft result'},503);}return json({draft:true,post:{id:'fixture-post'}});}
     if(req.url==='/api/media/posts/fixture-post/publish'){if(losePublish){losePublish=false;published=true;return json({error:'Uncertain publication'},503);}return json({published:true,post:{id:'fixture-post'}});}
   }
   res.writeHead(200,{'Content-Type':'text/html'});res.end('<div id=root></div><script src="/app.js"></script>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})});
 try{const page=await browser.newPage({viewport:{width:320,height:700}});await page.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());await page.goto(origin);
  await page.getByRole('textbox').fill('Test update');await page.getByRole('button',{name:'Post',exact:true}).click();
  await page.getByRole('alert').waitFor();assert.equal(await page.getByRole('textbox').inputValue(),'Test update');assert.equal(await page.getByRole('textbox').isDisabled(),true);
  await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByText('Uncertain publication').waitFor();
  assert.equal(writes[0].body.client_request_id,writes[1].body.client_request_id);assert.equal(writes[2].url,'/api/media/posts/fixture-post/publish');
  await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByText('Test update',{exact:true}).waitFor();assert.equal(writes.length,4);
  await page.evaluate(()=>window.changeBiz(2));await page.getByText('Business 2',{exact:true}).waitFor();assert.equal(await page.getByText('Test update',{exact:true}).count(),0);
  await page.getByText(/Business verification/).waitFor();assert.equal(await page.getByRole('button',{name:'Post',exact:true}).isDisabled(),true);
 }finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
